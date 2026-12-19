create function blackmed_private.enforce_member_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(16384012);
  if (select count(*) from public.profiles) >= 4
     and not exists (select 1 from public.profiles where id=new.id) then
    raise exception 'BlackMed has reached its four-member limit';
  end if;
  return new;
end $$;
create trigger blackmed_member_limit before insert on public.profiles
for each row execute function blackmed_private.enforce_member_limit();
