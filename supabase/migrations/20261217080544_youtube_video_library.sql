begin;

alter table public.content_items
  add column video_subject text,
  add column video_system text,
  add column video_topic text,
  add constraint content_items_step1_youtube check (
    (video_subject is null and video_system is null and video_topic is null)
    or (
      module = 'video' and video_subject is not null and video_system is not null and video_topic is not null
      and char_length(btrim(video_subject)) between 1 and 100
      and char_length(btrim(video_system)) between 1 and 100
      and char_length(btrim(video_topic)) between 1 and 100
      and external_ref is not null and external_ref ~ '^https://www[.]youtube[.]com/watch[?]v=[A-Za-z0-9_-]{11}$'
    )
  );

grant insert (video_subject, video_system, video_topic) on public.content_items to authenticated;

commit;
