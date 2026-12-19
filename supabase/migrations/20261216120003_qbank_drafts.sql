begin;

alter table public.qbank_questions add column is_published boolean not null default true;
alter table public.qbank_questions alter column is_published set default false;

alter policy qbank_read_members on public.qbank_questions using (
  exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and (is_published or p.role = 'admin'))
);
alter policy qbank_insert_admins on public.qbank_questions with check (
  not is_published and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'
  )
);
grant update (topic, prompt, choices, correct_index, explanation, rights, source, is_published)
  on public.qbank_questions to authenticated;
create policy qbank_update_admins on public.qbank_questions for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

create index qbank_publication_recent_idx
  on public.qbank_questions (is_published, created_at desc, external_id);

commit;
