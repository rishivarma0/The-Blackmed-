revoke all on public.profiles, public.content_items, public.user_progress from public, anon, authenticated;
grant select on public.profiles, public.content_items, public.user_progress to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant insert (user_id, content_item_id, status, score, last_viewed_at), update (status, score, last_viewed_at) on public.user_progress to authenticated;
create policy blackmed_members_only on public.content_items as restrictive for select to authenticated using (
  exists (select 1 from public.profiles where id = (select auth.uid()))
);
create policy blackmed_members_only on public.user_progress as restrictive for all to authenticated
using (exists (select 1 from public.profiles where id = (select auth.uid())))
with check (exists (select 1 from public.profiles where id = (select auth.uid()))
  and exists (select 1 from public.content_items where id = content_item_id));
