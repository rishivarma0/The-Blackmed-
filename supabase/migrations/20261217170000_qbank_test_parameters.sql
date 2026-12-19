begin;

alter table blackmed_private.exam_sessions
  add column test_name text check (char_length(test_name) <= 100);

create or replace function blackmed_private.qbank(action text, args jsonb) returns jsonb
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
      select id, mode, test_name, created_at, finished_at,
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
    if coalesce(args->>'order', 'random') not in ('random', 'sequential') then
      raise exception 'Choose random or sequential ordering';
    end if;
    if char_length(coalesce(btrim(args->>'name'), '')) > 100 then
      raise exception 'Test name must be 100 characters or fewer';
    end if;

    with candidates as (
      select external_id, min(position) as position
      from jsonb_array_elements_text(args->'ids') with ordinality ids(external_id, position)
      group by external_id
    )
    select jsonb_agg(to_jsonb(x) - 'rank' - 'rights' - 'source' - 'created_at' - 'is_published' order by x.rank)
      into available from (
        select b.*, case when args->>'order' = 'sequential' then c.position else random() end as rank
        from candidates c join public.qbank_questions b on b.external_id = c.external_id
        where b.is_published
        order by rank limit requested
      ) x;
    if coalesce(jsonb_array_length(available), 0) <> requested then raise exception 'Question availability changed. Refresh and try again.'; end if;
    insert into blackmed_private.exam_sessions(user_id, mode, test_name, deadline, questions)
      values(member_id, args->>'mode', nullif(btrim(args->>'name'), ''),
        case when args->>'mode' = 'timed' then now_at + requested * interval '90 seconds' end, available)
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
    'id', s.id, 'mode', s.mode, 'test_name', s.test_name, 'status', s.status, 'deadline', s.deadline,
    'created_at', s.created_at, 'finished_at', s.finished_at, 'server_now', clock_timestamp(), 'cursor', s.cursor, 'responses', s.responses,
    'questions', (select jsonb_agg(case when s.status = 'finished' or (
      s.mode = 'tutor' and coalesce((s.responses->((ord - 1)::text)->>'submitted')::boolean,false)
    ) then item else item - 'correct_index' - 'explanation' - 'explanation_content' - 'source_page' end order by ord)
    from jsonb_array_elements(s.questions) with ordinality qq(item,ord))
  );
end;
$$;

commit;
