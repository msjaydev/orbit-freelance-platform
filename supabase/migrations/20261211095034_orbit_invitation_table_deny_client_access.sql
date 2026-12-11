drop policy if exists "Orbit invitations are server managed" on public.orbit_workspace_invitations;
create policy "Orbit invitations are server managed"
on public.orbit_workspace_invitations for all to anon, authenticated
using (false) with check (false);