begin;
alter table public.qbank_pdf_imports add column backend text check (backend is null or backend='r2');
create table public.apkg_uploads (
 id uuid primary key,
 created_by uuid not null default auth.uid() references auth.users(id),
 filename text not null check(char_length(filename) between 1 and 255),
 size bigint not null check(size between 1 and 4294967296),
 fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
 manifest jsonb not null check(jsonb_typeof(manifest)='object' and octet_length(manifest::text)<10000),
 upload_id text check(char_length(upload_id)<=4096),
 status text not null default 'pending' check(status in ('pending','uploaded')),
 created_at timestamptz not null default now(),
 unique(created_by,fingerprint)
);
alter table public.apkg_uploads enable row level security;
revoke all on public.apkg_uploads from public,anon,authenticated;
grant select,insert on public.apkg_uploads to authenticated;
grant update(upload_id,status) on public.apkg_uploads to authenticated;
create policy apkg_admin_read on public.apkg_uploads for select to authenticated using (
 created_by=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin')
);
create policy apkg_admin_insert on public.apkg_uploads for insert to authenticated with check (
 created_by=(select auth.uid()) and status='pending' and upload_id is null
 and exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin')
);
create policy apkg_admin_update on public.apkg_uploads for update to authenticated using (
 created_by=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin')
) with check (created_by=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin'));
commit;
