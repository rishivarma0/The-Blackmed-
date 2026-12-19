begin;

create table public.flashcard_reviews (
  user_id uuid not null references public.profiles(id) on delete cascade,
  card_id text not null check (card_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  stage smallint not null check (stage between 0 and 4),
  due_at timestamptz not null check (isfinite(due_at)),
  primary key (user_id, card_id)
);

alter table public.flashcard_reviews enable row level security;
revoke all on public.flashcard_reviews from public, anon, authenticated;
grant select, insert, update on public.flashcard_reviews to authenticated;

create policy flashcard_reviews_own on public.flashcard_reviews
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

commit;
