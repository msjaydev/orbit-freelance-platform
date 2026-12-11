-- Backfill profiles for existing Auth users and keep profile email system-managed.
insert into public.orbit_workspace_profiles(user_id,email,full_name)
select u.id,coalesce(u.email,''),coalesce(u.raw_user_meta_data->>'full_name','')
from auth.users u
on conflict(user_id) do update
set email=excluded.email,
    full_name=case when excluded.full_name<>'' then excluded.full_name else public.orbit_workspace_profiles.full_name end,
    updated_at=now();
revoke update on table public.orbit_workspace_profiles from authenticated;
grant update(full_name) on table public.orbit_workspace_profiles to authenticated;
