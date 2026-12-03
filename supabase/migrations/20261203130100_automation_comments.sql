-- Automation comments, two fixes:
--
-- 1. comments.automation_id was a foreign key with "on delete set null", so deleting an automation
--    left its comments with no author and no marker, and they rendered as "Deleted user". Keep the
--    column as a plain marker instead: the comment stays signed "Orbit automation" for good.
-- 2. The "commented" event took coalesce(actor_id(), created_by) as its actor, so an automation's
--    comment was attributed to whoever set the automation off (watchers read "Alex commented…" for
--    text Alex never wrote). An automation's comment has no actor and says so in its changes.

alter table public.comments drop constraint comments_automation_id_fkey;

create or replace function private.comments_events_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
  select n.workspace_id,
    case when n.automation_id is null then coalesce(private.actor_id(), n.created_by) end,
    'commented', 'comment', n.id, n.task_id, n.list_id,
    jsonb_build_object(
      'comment_id', n.id,
      'parent_id', n.parent_id,
      'mentions', to_jsonb(n.mentions),
      'assignee_id', n.assignee_id,
      'excerpt', left(n.body_text, 200)
    ) || case when n.automation_id is not null then '{"automation": true}'::jsonb else '{}'::jsonb end,
    private.batch_id()
  from new_rows n;
  return null;
end $$;
