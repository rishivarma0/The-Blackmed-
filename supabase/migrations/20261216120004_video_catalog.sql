begin;

alter table public.content_items
  add column video_course text,
  add column video_chapter text,
  add column video_order integer,
  add constraint content_items_video_catalog check (
    (video_course is null and video_chapter is null and video_order is null)
    or (
      module = 'video' and video_course is not null and video_chapter is not null and video_order is not null
      and char_length(btrim(video_course)) between 1 and 100
      and char_length(btrim(video_chapter)) between 1 and 100
      and video_order between 1 and 9999
    )
  );

grant insert (video_course, video_chapter, video_order) on public.content_items to authenticated;

create index content_items_video_catalog_idx
  on public.content_items (video_course, video_chapter, video_order, id)
  where module = 'video' and is_published;

commit;
