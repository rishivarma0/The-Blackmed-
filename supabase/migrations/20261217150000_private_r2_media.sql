begin;

alter table public.content_items
  add column media_backend text,
  add constraint content_items_r2_pdf check (
    media_backend is null or
    (media_backend = 'r2' and module = 'notes'
      and external_ref is not null and external_ref ~ '^storage:[0-9a-f-]{36}/[0-9a-f-]{36}[.]pdf$')
  );

grant insert (media_backend) on public.content_items to authenticated;

create function public.blackmed_can_read_r2(media_kind text, object_path text) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.profiles profile where profile.id = (select auth.uid()) and (
      profile.role = 'admin' or case media_kind
      when 'blackmed-resources' then exists (
        select 1 from public.content_items item where item.is_published and item.module = 'notes'
          and item.media_backend = 'r2' and item.external_ref = 'storage:' || object_path
      )
      when 'blackmed-qbank-media' then blackmed_private.qbank_can_view_image(object_path)
      when 'blackmed-flashcard-media' then exists (
        select 1 from public.flashcards card where card.is_published
          and (card.front_image @> jsonb_build_object('path', object_path, 'backend', 'r2')
            or card.back_image @> jsonb_build_object('path', object_path, 'backend', 'r2'))
      )
      when 'blackmed-library-media' then exists (
        select 1 from public.medical_articles article where article.is_published
          and jsonb_path_exists(article.sections, '$[*].image ? (@.path == $target && @.backend == "r2")',
            jsonb_build_object('target', object_path))
      )
      else false end
    )
  )
$$;

revoke all on function public.blackmed_can_read_r2(text,text) from public, anon, authenticated;
grant execute on function public.blackmed_can_read_r2(text,text) to authenticated;

commit;
