begin;

alter table public.content_items add column notes_collection text
  check (notes_collection is null or (module = 'notes' and notes_collection = 'boards-and-beyond'));

grant insert (notes_collection), update (title) on public.content_items to authenticated;

create policy content_rename_notes_admins on public.content_items
  for update to authenticated
  using (module = 'notes' and exists (
    select 1 from public.profiles where id = (select auth.uid()) and role = 'admin'
  ))
  with check (
    module = 'notes' and char_length(btrim(title)) between 1 and 150
    and exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin')
  );

commit;
