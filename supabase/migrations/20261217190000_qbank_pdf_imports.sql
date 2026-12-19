begin;

create table public.qbank_pdf_imports (
  id uuid primary key,
  created_by uuid not null default auth.uid() references auth.users(id),
  filename text not null check (char_length(filename) between 1 and 255),
  path text not null check (path = created_by::text || '/' || id::text || '.pdf'),
  sha256 text not null unique check (sha256 ~ '^[a-f0-9]{64}$'),
  page_count integer not null check (page_count between 1 and 500),
  pages jsonb not null default '[]' check (jsonb_typeof(pages)='array' and jsonb_array_length(pages)<=500 and octet_length(pages::text)<=10000000),
  drafts jsonb not null default '[]' check (jsonb_typeof(drafts)='array' and jsonb_array_length(drafts)<=500 and octet_length(drafts::text)<=10000000),
  created_at timestamptz not null default now()
);
alter table public.qbank_pdf_imports enable row level security;
revoke all on public.qbank_pdf_imports from public, anon, authenticated;
grant select, insert on public.qbank_pdf_imports to authenticated;
grant update(pages,drafts) on public.qbank_pdf_imports to authenticated;
create policy pdf_import_admin_read on public.qbank_pdf_imports for select to authenticated using (
  exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin')
);
create policy pdf_import_admin_insert on public.qbank_pdf_imports for insert to authenticated with check (
  created_by=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin')
);
create policy pdf_import_admin_update on public.qbank_pdf_imports for update to authenticated using (
  exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin')
) with check (exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin'));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('blackmed-qbank-sources','blackmed-qbank-sources',false,104857600,array['application/pdf']);
create policy pdf_source_insert_admin on storage.objects for insert to authenticated with check (
  bucket_id='blackmed-qbank-sources' and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}[.]pdf$')
  and exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin')
);
create policy pdf_source_read_admin on storage.objects for select to authenticated using (
  bucket_id='blackmed-qbank-sources' and exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin')
);

-- Expand the existing constraint without changing answers or historical sessions.
alter table public.qbank_questions drop constraint qbank_questions_choices_check;
alter table public.qbank_questions add constraint qbank_questions_choices_check check (
  array_ndims(choices)=1 and array_lower(choices,1)=1 and cardinality(choices) between 3 and 8
  and array_position(choices,null) is null
  and char_length(btrim(choices[1])) between 1 and 500
  and char_length(btrim(choices[2])) between 1 and 500
  and char_length(btrim(choices[3])) between 1 and 500
  and (cardinality(choices)<4 or char_length(btrim(choices[4])) between 1 and 500)
  and (cardinality(choices)<5 or char_length(btrim(choices[5])) between 1 and 500)
  and (cardinality(choices)<6 or char_length(btrim(choices[6])) between 1 and 500)
  and (cardinality(choices)<7 or char_length(btrim(choices[7])) between 1 and 500)
  and (cardinality(choices)<8 or char_length(btrim(choices[8])) between 1 and 500)
);
commit;
