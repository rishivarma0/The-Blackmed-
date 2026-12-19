begin;

alter table public.qbank_questions
  add column subject text, add column organ_system text, add column source_page text,
  add column prompt_content jsonb, add column explanation_content jsonb;
revoke select on public.qbank_questions from authenticated;
grant select (external_id, topic, subject, organ_system, prompt, choices, is_published, created_at)
  on public.qbank_questions to authenticated;
grant insert (subject, organ_system, source_page, prompt_content, explanation_content),
  update (subject, organ_system) on public.qbank_questions to authenticated;
alter table public.qbank_questions add constraint qbank_categories_length
  check (char_length(subject) <= 100 and char_length(organ_system) <= 100 and char_length(source_page) <= 100);
alter table public.qbank_questions add constraint qbank_media_shape check (
  (prompt_content is null or jsonb_typeof(prompt_content) = 'object' and length(prompt_content::text) <= 90000)
  and (explanation_content is null or jsonb_typeof(explanation_content) = 'object' and length(explanation_content::text) <= 90000)
);

create table blackmed_private.exam_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  mode text not null check (mode in ('tutor', 'timed')),
  status text not null default 'active' check (status in ('active', 'suspended', 'finished')),
  created_at timestamptz not null default now(),
  deadline timestamptz,
  finished_at timestamptz,
  cursor integer not null default 0,
  questions jsonb not null,
  responses jsonb not null default '{}'
);
create index exam_sessions_member_history_idx on blackmed_private.exam_sessions(user_id, created_at desc);
alter table blackmed_private.exam_sessions enable row level security;

create function blackmed_private.qbank_readiness(member_id uuid, as_of timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  with answers as materialized (
    select e.id, e.mode, e.finished_at, q.item->>'external_id' as question_id,
      (e.responses->((q.ord - 1)::text)->>'choice')::integer as choice,
      (q.item->>'correct_index')::integer as key
    from blackmed_private.exam_sessions e
    cross join lateral jsonb_array_elements(e.questions) with ordinality q(item, ord)
    where e.user_id = member_id and e.status = 'finished'
  ), published as materialized (
    select b.external_id, b.subject, b.organ_system, b.topic
    from public.qbank_questions b where b.is_published
  ), first_answer as (
    select distinct on (a.question_id) a.question_id, a.choice = a.key as correct, a.finished_at
    from answers a join published b on b.external_id = a.question_id
    where a.choice is not null order by a.question_id, a.finished_at, a.id
  ), category as (
    select tags.kind, tags.label, count(*) as total, count(f.question_id) as answered,
      count(*) filter (where f.correct) as correct
    from published b left join first_answer f on f.question_id = b.external_id
    cross join lateral (values ('Subject',b.subject),('Organ system',b.organ_system),('Topic',b.topic)) tags(kind,label)
    where tags.label is not null group by tags.kind,tags.label
  ), completed as (
    select id, mode, finished_at, count(*) as total,
      count(*) filter (where choice = key) as correct, count(choice) as answered
    from answers group by id,mode,finished_at
  ), recent as (
    select * from completed order by finished_at desc,id desc limit 10
  )
  select jsonb_build_object(
    'total', (select count(*) from published),
    'used', (select count(*) from public.practice_results p join published b on p.question_id=b.external_id
      where p.user_id=member_id and p.deck='imported'),
    'first_answered', (select count(*) from first_answer),
    'first_correct', (select count(*) from first_answer where correct),
    'new_this_week', (select count(*) from first_answer where finished_at > as_of - interval '7 days'),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.finished_at desc,r.id desc) from recent r), '[]'::jsonb),
    'recent_correct', coalesce((select sum(correct) from recent), 0),
    'recent_total', coalesce((select sum(total) from recent), 0),
    'timed_correct', coalesce((select sum(correct) from recent where mode='timed'), 0),
    'timed_total', coalesce((select sum(total) from recent where mode='timed'), 0),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) order by c.kind,c.label) from category c), '[]'::jsonb)
  );
$$;
revoke all on function blackmed_private.qbank_readiness(uuid,timestamptz) from public, anon, authenticated;

create function blackmed_private.qbank(action text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := auth.uid();
  member_role text;
  s blackmed_private.exam_sessions%rowtype;
  q jsonb;
  response jsonb;
  available jsonb;
  requested integer;
  idx integer;
  choice integer;
  k text;
  now_at timestamptz := clock_timestamp();
begin
  select role into member_role from public.profiles where id = member_id;
  if member_role is null then raise exception 'BlackMed membership required' using errcode = '42501'; end if;

  if action = 'admin_list' then
    if member_role <> 'admin' then raise exception 'Admin access required' using errcode = '42501'; end if;
    return coalesce((select jsonb_agg(to_jsonb(x)) from (
      select * from public.qbank_questions where is_published = (args->>'published')::boolean
      order by created_at desc, external_id offset greatest(0, (args->>'offset')::integer) limit 26
    ) x), '[]'::jsonb);
  end if;

  if action = 'catalog' then
    return coalesce((with latest as (
      select distinct on (item->>'external_id') item->>'external_id' as question_id,
        case when e.responses->((ord - 1)::text)->>'choice' is null then 'omitted'
          when (e.responses->((ord - 1)::text)->>'choice')::integer = (item->>'correct_index')::integer then 'correct'
          else 'incorrect' end as result,
        coalesce((e.responses->((ord - 1)::text)->>'marked')::boolean, false) as marked
      from blackmed_private.exam_sessions e
      cross join lateral jsonb_array_elements(e.questions) with ordinality q(item, ord)
      where e.user_id = member_id and e.status = 'finished'
      order by item->>'external_id', e.finished_at desc, e.id desc
    )
    select jsonb_agg(jsonb_build_object(
      'id', b.external_id, 'topic', b.topic, 'subject', b.subject, 'system', b.organ_system,
      'status', coalesce(latest.result, case when legacy.is_correct then 'correct'
        when legacy.is_correct = false then 'incorrect' else 'unused' end),
      'marked', coalesce(latest.marked, false)
    ) order by b.external_id) from public.qbank_questions b
    left join public.practice_results legacy
      on legacy.user_id = member_id and legacy.deck = 'imported' and legacy.question_id = b.external_id
    left join latest on latest.question_id = b.external_id
    where b.is_published), '[]'::jsonb);
  end if;

  if action = 'readiness' then
    return blackmed_private.qbank_readiness(member_id, now_at);
  end if;

  if action = 'history' then
    return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select id, mode, created_at, finished_at,
        case when deadline <= now_at then 'finished' else status end as status,
        jsonb_array_length(questions) as question_count
      from blackmed_private.exam_sessions where user_id = member_id order by created_at desc limit 50
    ) x), '[]'::jsonb);
  end if;

  if action = 'start' then
    requested := (args->>'count')::integer;
    if requested is null or requested not between 1 and 40
      or coalesce(args->>'mode', '') not in ('tutor', 'timed')
      or jsonb_typeof(args->'ids') is distinct from 'array'
    then raise exception 'Choose 1–40 questions and a test mode'; end if;
    if jsonb_array_length(args->'ids') > 20000 then raise exception 'Too many question IDs'; end if;
    select jsonb_agg(to_jsonb(x) - 'random_order' - 'rights' - 'source' - 'created_at' - 'is_published' order by x.random_order)
      into available from (
        select b.*, random() as random_order from public.qbank_questions b
        where b.is_published and b.external_id in (select jsonb_array_elements_text(args->'ids'))
        order by random_order limit requested
      ) x;
    if coalesce(jsonb_array_length(available), 0) <> requested then raise exception 'Question availability changed. Refresh and try again.'; end if;
    insert into blackmed_private.exam_sessions(user_id,mode,deadline,questions)
      values(member_id, args->>'mode', case when args->>'mode' = 'timed' then now_at + requested * interval '90 seconds' end, available)
      returning * into s;
  else
    select * into s from blackmed_private.exam_sessions
      where id = (args->>'id')::uuid and user_id = member_id for update;
    if not found then raise exception 'Test not found' using errcode = '42501'; end if;
    now_at := clock_timestamp();
    if s.status <> 'finished' and (action = 'finish' or s.deadline <= now_at) then
      s.status := 'finished';
      s.finished_at := least(now_at, coalesce(s.deadline, now_at));
      insert into public.practice_results(user_id, deck, question_id, is_correct)
        select member_id, 'imported', item->>'external_id',
          (s.responses->((ord - 1)::text)->>'choice')::integer = (item->>'correct_index')::integer
        from jsonb_array_elements(s.questions) with ordinality qq(item,ord)
        where s.responses->((ord - 1)::text)->>'choice' is not null
        on conflict (user_id,deck,question_id) do update set is_correct = excluded.is_correct;
    elsif action = 'open' and s.status = 'suspended' then
      s.status := 'active';
    elsif action = 'suspend' and s.status = 'active' then
      s.status := 'suspended';
    elsif action = 'save' and s.status = 'active' then
      idx := (args->>'index')::integer;
      if idx is null or idx < 0 or idx >= jsonb_array_length(s.questions) then raise exception 'Question out of range'; end if;
      k := idx::text;
      q := s.questions->idx;
      response := coalesce(s.responses->k, '{}'::jsonb);
      if args ? 'choice' and not coalesce((response->>'submitted')::boolean, false) then
        choice := (args->>'choice')::integer;
        if choice is not null and (choice < 0 or choice >= jsonb_array_length(q->'choices')) then
          raise exception 'Answer out of range';
        end if;
        response := response || jsonb_build_object('choice', choice);
      end if;
      if args ? 'marked' then response := response || jsonb_build_object('marked', (args->>'marked')::boolean); end if;
      if args ? 'note' then response := response || jsonb_build_object('note', left(args->>'note', 4000)); end if;
      if args ? 'highlight' then response := response || jsonb_build_object('highlight', left(args->>'highlight', 500)); end if;
      if args ? 'eliminated' and jsonb_typeof(args->'eliminated') = 'array' and jsonb_array_length(args->'eliminated') <= 5 then
        response := response || jsonb_build_object('eliminated', args->'eliminated');
      end if;
      if (args->>'submit')::boolean and s.mode = 'tutor' then
        if response->>'choice' is null then raise exception 'Select an answer first'; end if;
        response := response || '{"submitted":true}'::jsonb;
      end if;
      s.cursor := idx;
      s.responses := jsonb_set(s.responses, array[k], response, true);
    elsif action not in ('open', 'finish', 'save', 'suspend') then
      raise exception 'Unknown QBank action';
    end if;
    update blackmed_private.exam_sessions set status=s.status, finished_at=s.finished_at,
      cursor=s.cursor, responses=s.responses where id=s.id;
  end if;

  return jsonb_build_object(
    'id', s.id, 'mode', s.mode, 'status', s.status, 'deadline', s.deadline,
    'created_at', s.created_at, 'finished_at', s.finished_at, 'server_now', clock_timestamp(), 'cursor', s.cursor, 'responses', s.responses,
    'questions', (select jsonb_agg(case when s.status = 'finished' or (
      s.mode = 'tutor' and coalesce((s.responses->((ord - 1)::text)->>'submitted')::boolean,false)
    ) then item else item - 'correct_index' - 'explanation' - 'explanation_content' - 'source_page' end order by ord)
    from jsonb_array_elements(s.questions) with ordinality qq(item,ord))
  );
end;
$$;

create function public.blackmed_qbank(action text, args jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select blackmed_private.qbank(action, args) $$;
revoke all on function blackmed_private.qbank(text,jsonb), public.blackmed_qbank(text,jsonb) from public, anon, authenticated;
grant execute on function blackmed_private.qbank(text,jsonb), public.blackmed_qbank(text,jsonb) to authenticated;


insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('blackmed-qbank-media','blackmed-qbank-media',false,4194304,array['image/png','image/jpeg','image/webp']);

create function blackmed_private.qbank_can_view_image(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p where p.id = auth.uid() and (
      p.role = 'admin'
      or exists (
        select 1 from blackmed_private.exam_sessions e
        cross join lateral jsonb_array_elements(e.questions) with ordinality q(item, ord)
        where e.user_id = p.id and (
          q.item->'prompt_content'->'image'->>'path' = object_name
          or jsonb_path_exists(q.item, '$.prompt_content.options[*] ? (@.path == $target)',
            jsonb_build_object('target', object_name))
          or (
            q.item->'explanation_content'->'image'->>'path' = object_name and (
              e.status = 'finished' or (e.mode = 'tutor' and e.responses->((ord - 1)::text)->>'submitted' = 'true')
            )
          )
        )
      )
    )
  );
$$;
revoke all on function blackmed_private.qbank_can_view_image(text) from public, anon, authenticated;
grant execute on function blackmed_private.qbank_can_view_image(text) to authenticated;

create policy qbank_media_insert_admins on storage.objects for insert to authenticated with check (
  bucket_id = 'blackmed-qbank-media'
  and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}\.(png|jpeg|webp)$')
  and exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin')
);
create policy qbank_media_read_visible on storage.objects for select to authenticated using (
  bucket_id = 'blackmed-qbank-media' and blackmed_private.qbank_can_view_image(name)
);

commit;
