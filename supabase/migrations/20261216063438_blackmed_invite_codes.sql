create schema blackmed_private;
grant usage on schema blackmed_private to authenticated;
create table blackmed_private.invites (
  code_hash text primary key,
  email text not null,
  expires_at timestamptz not null default now() + interval '48 hours',
  redeemed_at timestamptz
);
create function blackmed_private.issue(target_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare code text := replace(pg_catalog.gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception 'Admin access required';
  end if;
  if target_email is null or length(target_email)>254 or position('@' in target_email)<2 then
    raise exception 'Enter a valid email address';
  end if;
  insert into blackmed_private.invites(code_hash,email)
  values (encode(sha256(convert_to(code,'UTF8')),'hex'), lower(trim(target_email)));
  return code;
end $$;
create function blackmed_private.redeem(invite_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare member_id uuid := auth.uid();
begin
  if member_id is null or length(trim(invite_code)) is distinct from 32 then return false; end if;
  if exists (select 1 from public.profiles where id=member_id) then return true; end if;
  update blackmed_private.invites i set redeemed_at=now()
  where i.code_hash=encode(sha256(convert_to(lower(trim(invite_code)),'UTF8')),'hex')
    and i.redeemed_at is null and i.expires_at>now()
    and exists (select 1 from auth.users u where u.id=member_id
      and u.email_confirmed_at is not null and lower(u.email)=i.email);
  if not found then return false; end if;
  insert into public.profiles(id) values(member_id) on conflict(id) do nothing;
  return true;
end $$;
create function public.issue_blackmed_invite(target_email text) returns text
language sql security invoker set search_path = '' as $$ select blackmed_private.issue(target_email) $$;
create function public.redeem_blackmed_invite(invite_code text) returns boolean
language sql security invoker set search_path = '' as $$ select blackmed_private.redeem(invite_code) $$;
revoke all on function blackmed_private.issue(text), blackmed_private.redeem(text),
 public.issue_blackmed_invite(text), public.redeem_blackmed_invite(text) from public, anon, authenticated;
grant execute on function blackmed_private.issue(text), blackmed_private.redeem(text),
 public.issue_blackmed_invite(text), public.redeem_blackmed_invite(text) to authenticated;
