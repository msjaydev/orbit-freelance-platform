-- Move legacy settings out of the shared editable JSON document.
insert into public.orbit_workspace_data(workspace_id,data_key,payload,updated_by)
select workspace_id,'platform_settings',coalesce(payload->'settings','{}'::jsonb),updated_by
from public.orbit_workspace_data
where data_key='app_state' and payload ? 'settings'
on conflict(workspace_id,data_key) do nothing;
update public.orbit_workspace_data
set payload=payload-'settings'-'users',updated_at=now()
where data_key='app_state' and (payload ? 'settings' or payload ? 'users');
