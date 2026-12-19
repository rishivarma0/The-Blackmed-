begin;

-- Store metadata for authorized private files or external resources.
grant insert (title, description, module, external_ref, is_published, created_by) on public.content_items to authenticated;
create policy content_insert_links_admins on public.content_items for insert to authenticated with check (
  module in ('video', 'notes') and is_published
  and char_length(btrim(title)) between 1 and 150
  and (description is null or char_length(description) <= 500)
  and external_ref is not null and char_length(external_ref) <= 2000 and (
    external_ref ~ '^https://[^/?#]+' or (
      external_ref ~ ('^storage:' || (select auth.uid())::text || '/[0-9a-f-]{36}\.(pdf|mp4)$')
      and ((module = 'notes' and right(external_ref, 4) = '.pdf') or (module = 'video' and right(external_ref, 4) = '.mp4'))
    )
  )
  and created_by = (select auth.uid())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
);

create table public.qbank_questions (
  external_id text primary key check (external_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  topic text not null check (char_length(btrim(topic)) between 1 and 100),
  prompt text not null check (char_length(btrim(prompt)) between 1 and 4000),
  choices text[] not null check (
    array_ndims(choices) = 1 and array_lower(choices, 1) = 1 and cardinality(choices) between 3 and 5
    and array_position(choices, null) is null
    and char_length(btrim(choices[1])) between 1 and 500
    and char_length(btrim(choices[2])) between 1 and 500
    and char_length(btrim(choices[3])) between 1 and 500
    and (cardinality(choices) < 4 or char_length(btrim(choices[4])) between 1 and 500)
    and (cardinality(choices) < 5 or char_length(btrim(choices[5])) between 1 and 500)
  ),
  correct_index smallint not null check (correct_index >= 0 and correct_index < cardinality(choices)),
  explanation text not null check (char_length(btrim(explanation)) between 1 and 6000),
  rights text not null check (rights in ('original', 'licensed')),
  source text not null check (char_length(btrim(source)) between 1 and 400),
  created_at timestamptz not null default now()
);
create index qbank_questions_recent_idx on public.qbank_questions (created_at desc, external_id);

alter table public.qbank_questions enable row level security;
revoke all on table public.qbank_questions from public, anon, authenticated;
grant select on table public.qbank_questions to authenticated;
grant insert (external_id, topic, prompt, choices, correct_index, explanation, rights, source)
  on table public.qbank_questions to authenticated;

create policy qbank_read_members on public.qbank_questions for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid())));
create policy qbank_insert_admins on public.qbank_questions for insert to authenticated
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

create table public.practice_results (
  user_id uuid not null references auth.users(id) on delete cascade,
  deck text not null check (deck in ('starter', 'imported')),
  question_id text not null check (question_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  is_correct boolean not null,
  primary key (user_id, deck, question_id)
);
alter table public.practice_results enable row level security;
revoke all on table public.practice_results from public, anon, authenticated;
grant select, insert on table public.practice_results to authenticated;
grant update (user_id, deck, question_id, is_correct) on table public.practice_results to authenticated;
create policy practice_read_own on public.practice_results for select to authenticated using (
  user_id = (select auth.uid()) and exists (select 1 from public.profiles p where p.id = (select auth.uid()))
);
create policy practice_insert_own on public.practice_results for insert to authenticated with check (
  user_id = (select auth.uid()) and exists (select 1 from public.profiles p where p.id = (select auth.uid()))
);
create policy practice_update_own on public.practice_results for update to authenticated using (
  user_id = (select auth.uid()) and exists (select 1 from public.profiles p where p.id = (select auth.uid()))
) with check (
  user_id = (select auth.uid()) and exists (select 1 from public.profiles p where p.id = (select auth.uid()))
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('blackmed-resources', 'blackmed-resources', false, 6291456, array['application/pdf', 'video/mp4']);

create policy blackmed_assets_insert_admins on storage.objects for insert to authenticated with check (
  bucket_id = 'blackmed-resources'
  and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}\.(pdf|mp4)$')
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
);
create policy blackmed_assets_read_published_members on storage.objects for select to authenticated using (
  bucket_id = 'blackmed-resources'
  and exists (select 1 from public.content_items c where c.external_ref = ('storage:' || storage.objects.name)
    and c.is_published and c.module in ('notes','video'))
);

commit;
