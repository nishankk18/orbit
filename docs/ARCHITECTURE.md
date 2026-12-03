# Orbit architecture

## Overview

```
Browser (Vite + React SPA, PWA)
  ├─ TanStack Query caches  ← PostgREST reads (RLS-filtered)
  ├─ optimistic writes      → update_tasks() RPC / inserts (RLS + column grants)
  ├─ Realtime private channels ← Broadcast from Database (statement-level triggers)
  └─ /api/*  → Cloudflare Worker (invite emails today; AI, billing, webhooks later)
Supabase: Postgres (schema, RLS, triggers, RPCs, pg_cron), Auth, Storage, Realtime
```

## Data model (supabase/migrations)

- **Tenancy**: `workspaces`, `workspace_members(role: owner|admin|member|guest, capacity)`, `invites` (hashed tokens), `access_grants(node_id, user_id, perm 1–4)`.
- **Tree**: one `nodes` table for spaces, folders and lists (and later docs, dashboards, forms). Triggers keep `ancestor_ids` and `private_path` (the private nodes on the path) and enforce shape (folders in spaces/folders, lists not containing items).
- **Work**: `statuses` (scoped to a space, or to a folder/list with `settings.own_statuses`; categories todo/active/done/closed), `list_groups` (Monday-style groups), `tags` (per space), `custom_fields` (scoped to a node or the workspace), `views` (saved, private or shared), `favorites`.
- **Tasks**: one row per task with `custom jsonb` (values keyed by field id), `assignee_ids/watcher_ids/tag_ids uuid[]`, `rank` (base-62 fractional key, `COLLATE "C"`), `version` (incremented on every update), soft delete (`deleted_at`, `delete_batch`), `recurrence jsonb`, denormalised counters (checklist, comments, attachments). Children (`checklists`, `checklist_items`, `comments`, `comment_reactions`, `attachments`, `task_relations`) carry their own `list_id`, kept in step by triggers when a task moves, so policies never join.
- **Activity**: `events` (append-only; statement-level triggers with transition tables write one set-based insert per statement) feeds the activity feed, the audit log and (later) automations/webhooks; `notifications` are fanned out from `events` in the same transaction.

## Permissions (RLS)

`private.node_perms()` computes, once per statement, every node the caller can reach with a permission level: owners/admins 4 everywhere; members 3 on nodes whose private path they have been granted; guests whatever their grants give on the node or an ancestor. Policies are written as `list_id = any ((select private.my_node_ids(1))::uuid[])` so the helper runs once, not per row. Helpers live in the unexposed `private` schema as security definer functions. Client writes are further narrowed by column grants; tasks have no client UPDATE grant at all: `update_tasks(ids, patch)` is the single write path (it validates custom field values against their type and merges `custom` server-side so concurrent edits do not clobber each other).

The permission matrix (owner, members with and without a private grant, guest, outsider) is tested in `supabase/tests/database/permissions.test.sql`.

## Live updates

Statement-level triggers call `realtime.send()` on private channels:

| Topic | Payload |
|---|---|
| `list:<id>` | changed task rows (no description), `tasks_removed` ids, relation changes |
| `task:<id>` | comments, and "part changed" pings for checklists, attachments, reactions, relations, activity |
| `ws:<id>` | `{ table, ids }` for structure tables (clients refetch through RLS, so nothing private leaks) |
| `user:<id>` | new notifications, access changes |

Joining a topic is authorised once by policies on `realtime.messages` (`private.can_use_topic`). Clients may only send presence. Channels are reference-counted and refetch what they cover when they re-subscribe, since broadcast does not replay.

## Client data flow

- Each list's tasks live in their own query cache entry; requests in the same tick are batched into one paged query.
- `updateTasks()` applies the patch to the cache (`applyPatch`, the client mirror of the RPC), registers it as pending, calls the RPC, then merges the returned rows; pending patches are re-applied over any row that arrives meanwhile (realtime echoes, refetches), and rows only replace cached ones with an equal or newer `version`.
- Undo: every bulk or destructive action pushes its inverse (grouped inverse patches, or `restore_batch`).

## View engine (src/engine)

Pure TypeScript, no React: a field registry that treats built-in properties and custom fields alike (value, sort key, group keys, text, numeric), nested AND/OR filters with per-kind operators, a Pratt-parser formula language, rollups over relationship fields, and `buildRowModel()` which filters, sorts, groups (multi-valued fields put a task in several groups) and nests subtasks. Every view renders its output, so a filter means the same thing in List, Board, Table, Calendar, Gantt and Workload.

## Dates and recurrence

All-day dates are stored as UTC midnight and read with UTC parts; timed dates are instants shown in the viewer's profile time zone. Recurrence rules are JSON; `private.next_occurrence()` (SQL) and `nextOccurrence()` (TS) implement the same rules and share test cases. Completing a recurring task spawns the next one in a trigger; "on schedule" rules spawn from a pg_cron job.
