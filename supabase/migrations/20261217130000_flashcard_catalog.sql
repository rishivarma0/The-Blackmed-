begin;

create table public.flashcards (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9_-]{0,63}$' and id not in ('renal','cardiac','stats','resp')),
  subject text not null check (char_length(btrim(subject)) between 1 and 100),
  organ_system text not null check (char_length(btrim(organ_system)) between 1 and 100),
  topic text not null check (char_length(btrim(topic)) between 1 and 100),
  front text not null check (char_length(btrim(front)) between 1 and 4000),
  back text not null check (char_length(btrim(back)) between 1 and 6000),
  front_image jsonb,
  back_image jsonb,
  source text not null check (char_length(btrim(source)) between 1 and 400),
  rights text not null check (rights in ('licensed','original')),
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  check (front_image is null or (jsonb_typeof(front_image) = 'object' and char_length(front_image::text) <= 1000)),
  check (back_image is null or (jsonb_typeof(back_image) = 'object' and char_length(back_image::text) <= 1000))
);
create index flashcards_published_order_idx on public.flashcards (id) where is_published;
alter table public.flashcards enable row level security;
revoke all on public.flashcards from public, anon, authenticated;
grant select, insert, update on public.flashcards to authenticated;
create policy flashcards_read_members on public.flashcards for select to authenticated using (
  exists (select 1 from public.profiles p where p.id = (select auth.uid()) and (is_published or p.role = 'admin'))
);
create policy flashcards_create_admin on public.flashcards for insert to authenticated with check (
  not is_published and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
);
create policy flashcards_update_admin on public.flashcards for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

alter table public.flashcard_reviews add column recall boolean;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('blackmed-flashcard-media','blackmed-flashcard-media',false,4194304,array['image/png','image/jpeg','image/webp']);

create policy flashcard_media_insert_admins on storage.objects for insert to authenticated with check (
  bucket_id = 'blackmed-flashcard-media'
  and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}\.(png|jpeg|webp)$')
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
);
create policy flashcard_media_read_members on storage.objects for select to authenticated using (
  bucket_id = 'blackmed-flashcard-media'
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
    or exists (select 1 from public.flashcards c where c.is_published
      and (c.front_image->>'path' = name or c.back_image->>'path' = name))
  )
);

commit;
