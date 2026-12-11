-- Tighten default table grants and prevent cross-workspace member reassignment.
revoke all on table public.orbit_workspaces, public.orbit_workspace_members, public.orbit_workspace_data from anon, public;
grant select on public.orbit_workspaces to authenticated;
grant select, insert, update, delete on public.orbit_workspace_members to authenticated;
grant select, insert, update, delete on public.orbit_workspace_data to authenticated;
drop policy if exists "Orbit admins can update non-admin members" on public.orbit_workspace_members;
create policy "Orbit admins can update non-admin members"
on public.orbit_workspace_members for update to authenticated
using ((select private.is_orbit_admin(workspace_id)) and role in ('client','freelancer'))
with check ((select private.is_orbit_admin(workspace_id)) and role in ('client','freelancer'));
