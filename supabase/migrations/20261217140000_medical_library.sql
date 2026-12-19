begin;

create table public.medical_articles (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  subject text not null check (char_length(btrim(subject)) between 1 and 100),
  organ_system text not null check (char_length(btrim(organ_system)) between 1 and 100),
  topic text not null check (char_length(btrim(topic)) between 1 and 100),
  source text not null check (char_length(btrim(source)) between 1 and 400),
  rights text not null check (rights in ('original','licensed')),
  sections jsonb not null check (jsonb_typeof(sections) = 'array' and jsonb_array_length(sections) between 1 and 25
    and length(sections::text) <= 180000),
  question_ids text[] not null default '{}' check (cardinality(question_ids) <= 40),
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.medical_articles enable row level security;
revoke all on public.medical_articles from public, anon, authenticated;
grant select, insert, update on public.medical_articles to authenticated;
create policy articles_read_members on public.medical_articles for select to authenticated using (
  exists (select 1 from public.profiles p where p.id = (select auth.uid()) and (is_published or p.role = 'admin'))
);
create policy articles_create_admin on public.medical_articles for insert to authenticated with check (
  not is_published and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
);
create policy articles_update_admin on public.medical_articles for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

create table public.medical_article_progress (
  user_id uuid not null references public.profiles(id) on delete cascade,
  article_id uuid not null references public.medical_articles(id) on delete cascade,
  bookmarked boolean not null default false,
  completed boolean not null default false,
  last_section integer not null default 0 check (last_section between 0 and 24),
  highlights jsonb not null default '{}' check (jsonb_typeof(highlights) = 'object' and length(highlights::text) <= 20000),
  primary key (user_id,article_id)
);
alter table public.medical_article_progress enable row level security;
revoke all on public.medical_article_progress from public, anon, authenticated;
grant select, insert, update on public.medical_article_progress to authenticated;
create policy article_progress_own on public.medical_article_progress for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.medical_articles a where a.id=article_id and a.is_published
  ));

create table public.personal_study_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  subject text check (char_length(subject) <= 100),
  organ_system text check (char_length(organ_system) <= 100),
  body text not null default '' check (char_length(body) <= 16000),
  article_id uuid references public.medical_articles(id) on delete set null,
  question_id text check (question_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  updated_at timestamptz not null default now()
);
create index personal_study_notes_owner_recent_idx on public.personal_study_notes(user_id,updated_at desc);
alter table public.personal_study_notes enable row level security;
revoke all on public.personal_study_notes from public, anon, authenticated;
grant select, insert, update, delete on public.personal_study_notes to authenticated;
create policy study_notes_own on public.personal_study_notes for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('blackmed-library-media','blackmed-library-media',false,4194304,array['image/png','image/jpeg','image/webp']);
create policy library_media_insert_admins on storage.objects for insert to authenticated with check (
  bucket_id = 'blackmed-library-media'
  and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}\.(png|jpeg|webp)$')
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
);
create policy library_media_read_members on storage.objects for select to authenticated using (
  bucket_id = 'blackmed-library-media' and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
    or exists (select 1 from public.medical_articles a where a.is_published
      and jsonb_path_exists(a.sections, '$[*].image ? (@.path == $target)', jsonb_build_object('target', name)))
  )
);

commit;
