-- Creating a task bumps workspaces.task_seq. That is bookkeeping, not a change anyone needs to see,
-- but the workspace broadcast fired on it: every open client refetched the workspace and its
-- members on every task created anywhere (thousands of requests during a bulk import).
drop trigger workspaces_broadcast on public.workspaces;
create trigger workspaces_broadcast after update on public.workspaces
  for each row
  when ((to_jsonb(old) - array['task_seq', 'updated_at']) is distinct from (to_jsonb(new) - array['task_seq', 'updated_at']))
  execute function private.broadcast_workspace_row();
