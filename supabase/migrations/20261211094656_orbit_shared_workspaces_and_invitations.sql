-- Shared Orbit workspaces, trusted invitations, profiles and role-aware state access.
create table if not exists public.orbit_workspace_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists orbit_workspace_profiles_email_idx on public.orbit_workspace_profiles(lower(email));
create table if not exists public.orbit_workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.orbit_workspaces(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin','client','freelancer')),
  invited_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  canceled_at timestamptz
);
create index if not exists orbit_workspace_invitations_email_idx on public.orbit_workspace_invitations(lower(email));
create index if not exists orbit_workspace_invitations_workspace_idx on public.orbit_workspace_invitations(workspace_id,created_at desc);
create unique index if not exists orbit_workspace_one_pending_invite_idx on public.orbit_workspace_invitations(workspace_id,lower(email)) where accepted_at is null and canceled_at is null;
alter table public.orbit_workspace_profiles enable row level security;
alter table public.orbit_workspace_invitations enable row level security;
revoke all on table public.orbit_workspace_profiles, public.orbit_workspace_invitations from anon, public;
grant select, update on public.orbit_workspace_profiles to authenticated;
create or replace function private.shares_orbit_workspace(target_user uuid)
returns boolean language sql stable security definer set search_path=''
as $$ select exists (select 1 from public.orbit_workspace_members mine join public.orbit_workspace_members theirs on theirs.workspace_id=mine.workspace_id where mine.user_id=(select auth.uid()) and theirs.user_id=target_user); $$;
revoke all on function private.shares_orbit_workspace(uuid) from public,anon;
grant execute on function private.shares_orbit_workspace(uuid) to authenticated;
drop policy if exists "Orbit workspace members can view teammate profiles" on public.orbit_workspace_profiles;
create policy "Orbit workspace members can view teammate profiles" on public.orbit_workspace_profiles for select to authenticated using((select private.shares_orbit_workspace(user_id)));
drop policy if exists "Users can update their own Orbit profile" on public.orbit_workspace_profiles;
create policy "Users can update their own Orbit profile" on public.orbit_workspace_profiles for update to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
drop policy if exists "Orbit admins can insert workspace data" on public.orbit_workspace_data;
drop policy if exists "Orbit members can insert workspace data" on public.orbit_workspace_data;
drop policy if exists "Orbit admins can update workspace data" on public.orbit_workspace_data;
drop policy if exists "Orbit members can read workspace data" on public.orbit_workspace_data;
drop policy if exists "Orbit members can insert shared app state" on public.orbit_workspace_data;
drop policy if exists "Orbit members can update shared app state" on public.orbit_workspace_data;
create policy "Orbit members can read workspace data" on public.orbit_workspace_data for select to authenticated using((select private.is_orbit_member(workspace_id)));
create policy "Orbit members can insert shared app state" on public.orbit_workspace_data for insert to authenticated with check(updated_by=(select auth.uid()) and ((data_key='app_state' and (select private.is_orbit_member(workspace_id))) or (data_key='platform_settings' and (select private.is_orbit_admin(workspace_id)))));
create policy "Orbit members can update shared app state" on public.orbit_workspace_data for update to authenticated using((data_key='app_state' and (select private.is_orbit_member(workspace_id))) or (data_key='platform_settings' and (select private.is_orbit_admin(workspace_id)))) with check(updated_by=(select auth.uid()) and ((data_key='app_state' and (select private.is_orbit_member(workspace_id))) or (data_key='platform_settings' and (select private.is_orbit_admin(workspace_id)))));
drop policy if exists "Orbit admins can update workspace names" on public.orbit_workspaces;
create policy "Orbit admins can update workspace names" on public.orbit_workspaces for update to authenticated using((select private.is_orbit_admin(id))) with check((select private.is_orbit_admin(id)));
create or replace function private.bootstrap_orbit_user()
returns trigger language plpgsql security definer set search_path=''
as $$
declare new_workspace_id uuid;
begin
  insert into public.orbit_workspace_profiles(user_id,email,full_name) values(new.id,coalesce(new.email,''),coalesce(new.raw_user_meta_data->>'full_name',''))
  on conflict(user_id) do update set email=excluded.email,full_name=case when excluded.full_name<>'' then excluded.full_name else public.orbit_workspace_profiles.full_name end,updated_at=now();
  if exists(select 1 from public.orbit_workspace_invitations i where lower(i.email)=lower(coalesce(new.email,'')) and i.accepted_at is null and i.canceled_at is null and i.expires_at>now()) then return new; end if;
  insert into public.orbit_workspaces(name,created_by) values('My Orbit workspace',new.id) returning id into new_workspace_id;
  insert into public.orbit_workspace_members(workspace_id,user_id,role) values(new_workspace_id,new.id,'owner') on conflict do nothing;
  return new;
end;
$$;
revoke all on function private.bootstrap_orbit_user() from public,anon,authenticated;
drop trigger if exists on_auth_user_created_orbit on auth.users;
create trigger on_auth_user_created_orbit after insert on auth.users for each row execute function private.bootstrap_orbit_user();
