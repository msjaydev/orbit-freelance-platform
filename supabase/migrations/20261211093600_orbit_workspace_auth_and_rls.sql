-- Orbit workspace authentication, membership and protected state.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;
create table if not exists public.orbit_workspaces (
 id uuid primary key default gen_random_uuid(),
 name text not null default 'My Orbit workspace',
 created_by uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
create table if not exists public.orbit_workspace_members (
 workspace_id uuid not null references public.orbit_workspaces(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null default 'freelancer' check (role in ('owner','admin','client','freelancer')),
 created_at timestamptz not null default now(),
 primary key (workspace_id,user_id)
);
create table if not exists public.orbit_workspace_data (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.orbit_workspaces(id) on delete cascade,
 data_key text not null,
 payload jsonb not null default '{}'::jsonb,
 updated_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default now(),
 unique (workspace_id,data_key)
);
create index if not exists orbit_workspace_members_user_idx on public.orbit_workspace_members(user_id);
create index if not exists orbit_workspace_data_workspace_idx on public.orbit_workspace_data(workspace_id);
create or replace function private.is_orbit_member(target_workspace uuid)
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.orbit_workspace_members m where m.workspace_id=target_workspace and m.user_id=(select auth.uid())); $$;
create or replace function private.is_orbit_admin(target_workspace uuid)
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.orbit_workspace_members m where m.workspace_id=target_workspace and m.user_id=(select auth.uid()) and m.role in ('owner','admin')); $$;
revoke all on function private.is_orbit_member(uuid) from public,anon;
revoke all on function private.is_orbit_admin(uuid) from public,anon;
grant execute on function private.is_orbit_member(uuid) to authenticated;
grant execute on function private.is_orbit_admin(uuid) to authenticated;
create or replace function private.bootstrap_orbit_user()
returns trigger language plpgsql security definer set search_path=''
as $$
declare new_workspace_id uuid;
begin
 insert into public.orbit_workspaces(name,created_by) values('My Orbit workspace',new.id) returning id into new_workspace_id;
 insert into public.orbit_workspace_members(workspace_id,user_id,role) values(new_workspace_id,new.id,'owner') on conflict do nothing;
 return new;
end;
$$;
revoke all on function private.bootstrap_orbit_user() from public,anon,authenticated;
drop trigger if exists on_auth_user_created_orbit on auth.users;
create trigger on_auth_user_created_orbit after insert on auth.users for each row execute function private.bootstrap_orbit_user();
alter table public.orbit_workspaces enable row level security;
alter table public.orbit_workspace_members enable row level security;
alter table public.orbit_workspace_data enable row level security;
drop policy if exists "Orbit members can read their workspaces" on public.orbit_workspaces;
create policy "Orbit members can read their workspaces" on public.orbit_workspaces for select to authenticated using((select private.is_orbit_member(id)));
drop policy if exists "Orbit members can read workspace membership" on public.orbit_workspace_members;
create policy "Orbit members can read workspace membership" on public.orbit_workspace_members for select to authenticated using((select private.is_orbit_member(workspace_id)));
drop policy if exists "Orbit admins can add workspace members" on public.orbit_workspace_members;
create policy "Orbit admins can add workspace members" on public.orbit_workspace_members for insert to authenticated with check((select private.is_orbit_admin(workspace_id)) and role in('client','freelancer'));
drop policy if exists "Orbit admins can update non-admin members" on public.orbit_workspace_members;
create policy "Orbit admins can update non-admin members" on public.orbit_workspace_members for update to authenticated using((select private.is_orbit_admin(workspace_id)) and role in('client','freelancer')) with check((select private.is_orbit_admin(workspace_id)) and role in('client','freelancer'));
drop policy if exists "Orbit admins can remove non-admin members" on public.orbit_workspace_members;
create policy "Orbit admins can remove non-admin members" on public.orbit_workspace_members for delete to authenticated using((select private.is_orbit_admin(workspace_id)) and role in('client','freelancer'));
drop policy if exists "Orbit members can read workspace data" on public.orbit_workspace_data;
create policy "Orbit members can read workspace data" on public.orbit_workspace_data for select to authenticated using((select private.is_orbit_member(workspace_id)));
drop policy if exists "Orbit admins can insert workspace data" on public.orbit_workspace_data;
create policy "Orbit admins can insert workspace data" on public.orbit_workspace_data for insert to authenticated with check((select private.is_orbit_admin(workspace_id)) and updated_by=(select auth.uid()));
drop policy if exists "Orbit admins can update workspace data" on public.orbit_workspace_data;
create policy "Orbit admins can update workspace data" on public.orbit_workspace_data for update to authenticated using((select private.is_orbit_admin(workspace_id))) with check((select private.is_orbit_admin(workspace_id)) and updated_by=(select auth.uid()));
drop policy if exists "Orbit admins can delete workspace data" on public.orbit_workspace_data;
create policy "Orbit admins can delete workspace data" on public.orbit_workspace_data for delete to authenticated using((select private.is_orbit_admin(workspace_id)));
revoke all on table public.orbit_workspaces, public.orbit_workspace_members, public.orbit_workspace_data from anon, public;
grant select on public.orbit_workspaces to authenticated;
grant select,insert,update,delete on public.orbit_workspace_members to authenticated;
grant select,insert,update,delete on public.orbit_workspace_data to authenticated;
