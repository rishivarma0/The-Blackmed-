begin;
alter table public.flashcards
 add column anki_kind text check(anki_kind in ('cloze','basic')),
 add column anki_cloze integer check(anki_cloze between 1 and 10000),
 add column anki_tags text[] not null default '{}' check(cardinality(anki_tags)<=500 and octet_length(anki_tags::text)<=50000),
 add column import_job uuid references public.apkg_uploads(id),
 add column front_content jsonb check(jsonb_typeof(front_content)='array' and octet_length(front_content::text)<=200000),
 add column back_content jsonb check(jsonb_typeof(back_content)='array' and octet_length(back_content::text)<=200000),
 add column media_assets jsonb not null default '{}' check(jsonb_typeof(media_assets)='object' and octet_length(media_assets::text)<=50000),
 add constraint anki_content_required check(anki_kind is null or (front_content is not null and back_content is not null and import_job is not null));
create index flashcards_import_job_idx on public.flashcards(import_job) where import_job is not null;
alter table public.apkg_uploads
 add column conversion_offset integer not null default 0,
 add column conversion_total integer not null default 0,
 add column conversion_errors jsonb not null default '[]',
 add constraint conversion_bounds check(conversion_offset between 0 and conversion_total and conversion_total<=250000),
 add constraint conversion_error_bounds check(jsonb_typeof(conversion_errors)='array' and jsonb_array_length(conversion_errors)<=1000 and octet_length(conversion_errors::text)<=500000);
grant update(conversion_offset,conversion_total,conversion_errors) on public.apkg_uploads to authenticated;

create or replace function public.blackmed_can_read_r2(media_kind text, object_path text) returns boolean
language sql stable security invoker set search_path = '' as $$
 select exists (
  select 1 from public.profiles profile where profile.id=(select auth.uid()) and (
   profile.role='admin' or case media_kind
   when 'blackmed-resources' then exists (
    select 1 from public.content_items item where item.is_published and item.module='notes'
     and item.media_backend='r2' and item.external_ref='storage:' || object_path)
   when 'blackmed-qbank-media' then blackmed_private.qbank_can_view_image(object_path)
   when 'blackmed-flashcard-media' then exists (
    select 1 from public.flashcards card where card.is_published and (
     card.front_image @> jsonb_build_object('path',object_path,'backend','r2')
     or card.back_image @> jsonb_build_object('path',object_path,'backend','r2')
     or jsonb_path_exists(card.media_assets,'$.* ? (@.path == $target && @.backend == "r2")',jsonb_build_object('target',object_path))))
   when 'blackmed-library-media' then exists (
    select 1 from public.medical_articles article where article.is_published
     and jsonb_path_exists(article.sections,'$[*].image ? (@.path == $target && @.backend == "r2")',jsonb_build_object('target',object_path)))
   else false end))
$$;
commit;
