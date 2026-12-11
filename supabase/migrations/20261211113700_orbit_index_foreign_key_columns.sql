-- Index foreign-key columns flagged by the Supabase performance linter.
-- These indexes improve delete/update checks and joins as workspace data grows.
create index if not exists orbit_workspace_data_updated_by_idx
  on public.orbit_workspace_data (updated_by);

create index if not exists orbit_workspace_invitations_invited_by_idx
  on public.orbit_workspace_invitations (invited_by);

create index if not exists orbit_workspaces_created_by_idx
  on public.orbit_workspaces (created_by);
