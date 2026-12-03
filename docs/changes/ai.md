# Orbit AI (summaries, status reports, breakdowns)

Included in every plan. Powered by Claude through the Anthropic Messages API, called from the Worker.

## What users get

- **Summarize** (task panel and task page, just above the activity feed): a short AI summary of where the task stands, built from its fields, subtasks, comments and the latest activity. It has copy, summarize again and dismiss buttons. Nothing is saved.
- **Status report…** (the list, folder or space `…` menu in the page header and the sidebar): a dialog with a status report covering the last 7 days (summary, done, in progress, at risk, next up), plus Copy and Regenerate.
- **Break into subtasks…** (task `…` menu, for people who can edit): suggests 3–10 subtasks, all ticked to start with. Some come with a due date ("Due in 3 days") or a one-line note, which becomes the task description. **Add N subtasks** creates the ticked ones through `createTasks`. One Undo toast removes them all.
- **Plan with AI** (lists with no tasks: under the "No tasks yet" box, or as a row above the empty groups when the list is grouped): you describe a goal, review the suggested tasks, and add the ones you tick. Undo works the same way.
- **When AI is not available:** if no API key is set, people see "Orbit AI is not set up on this server yet…" and no retry button. If the daily limit is reached, they see "Your workspace has used all of today's AI requests. They reset at midnight UTC." Other failures show a readable message with **Try again**.

## How it works

- `worker/ai.ts` handles `POST /api/ai/summarize {task_id | node_id}` → `{text}` and `POST /api/ai/breakdown {task_id | goal, list_id}` → `{items: [{title, due_in_days?, notes?}]}`. The caller is authenticated with `authenticate()`. Every read goes through PostgREST **as the caller** (`selectAsUser`), so RLS limits the data the model sees to what that person can already read. A task or node they cannot see returns 404 before any credit is spent.
- Prompt contents:
  - **Task:** fields, description (up to 4,000 characters), subtasks, the last 60 comments and the last 40 events. Names come from `profiles`, status names from `statuses`.
  - **Node:** every list under it (up to 100), up to 150 open tasks, and up to 150 events from the last 7 days.
  - Workspace text is wrapped in `<workspace_data>`, and the system prompt tells the model to treat it as data, not instructions.
- The model is called with `fetch` (no SDK): model `AI_MODEL` (default `claude-sonnet-5-5`), effort `low`, `max_tokens` 4000, a 60-second timeout. With the default model, the request also sends `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`). Breakdown uses structured output (`output_config.format` json_schema). The Worker still validates the result: 1–20 items, titles trimmed to 200 characters, `due_in_days` a whole number from 0 to 365, notes up to 1,000 characters. If nothing usable comes back, it returns 502.
- How errors are returned:
  - No key: 503 `{error: 'AI is not configured', code: 'not_configured'}`.
  - Anthropic 401/403: same as no key.
  - Anthropic 429/529: 429 with the message "busy".
  - Refusal: 422.
  - Daily cap reached: 429 with `Retry-After` set to midnight UTC.
- **Daily cap (no KV):** the Postgres table `ai_usage(workspace_id, day, requests)` and the RPC `use_ai_credit(p_workspace)` (security definer, members only) count requests. One upsert per request, guarded by `where requests < 200`, so the count stays exact under concurrency. The RPC returns how many requests are left, or -1 once the cap is reached. The Worker spends the credit after its access checks and before calling the model. The cap is 200 requests per workspace per UTC day, set in the function.
- SPA: `src/features/ai/`. `api.ts` handles the fetch with the user's token and error mapping. `useAiRequest` sends one request at a time and starts automatically on mount only once, so React StrictMode's double mount does not spend two credits. Also in that folder: `TaskSummary`, `AiDialogs` (a zustand store plus a host mounted in the shell) and `PlanWithAiButton`.

## Files

Created:
- `worker/ai.ts`, `worker/ai.test.ts`
- `src/features/ai/api.ts`, `useAiRequest.ts`, `TaskSummary.tsx`, `AiDialogs.tsx`, `PlanWithAiButton.tsx`
- `supabase/migrations/20261117100400_ai_usage.sql`
- `supabase/tests/database/ai.test.sql`
- `e2e/ai.spec.ts`
- `docs/changes/ai.md`

Edited (small edits):
- `worker/index.ts`: two routes.
- `worker/http.ts`: `ANTHROPIC_API_KEY` and `AI_MODEL` in `Env`, and the `not_configured` error code.
- `wrangler.jsonc`: `AI_MODEL` var and a note about the secret.
- `.dev.vars.example`: `ANTHROPIC_API_KEY` and `AI_MODEL`.
- `src/features/shell/AppShell.tsx`: mounts `<AiDialogsHost />`.
- `src/features/nodes/NodeMenu.tsx`: "Status report…" item.
- `src/features/task/TaskDetail.tsx`: `<TaskSummary>` above Activity, and "Break into subtasks…" in the task menu.
- `src/features/views/list/ListView.tsx`: Plan with AI in the empty state and the grouped-empty row.
- `src/lib/database.types.ts`: regenerated with `npm run db:types`.

## Migration

`20261117100400_ai_usage.sql`: the `ai_usage` table (RLS: members read; no client insert, update or delete) and `public.use_ai_credit(uuid)` (execute for authenticated users only). Applied with `npx supabase migration up --local --include-all`.

## Tests

- `npx vitest run worker/ai.test.ts`: 15 passed. Covered:
  - Task summary as the user: the JWT goes on every read, the credit RPC is called, and the API headers, model and prompt contents are right.
  - Status report: the list scope and the 7-day window.
  - `AI_MODEL` override without fallbacks.
  - 503 when no key is set, before any outbound call.
  - 401 without a session.
  - 404 without spending a credit.
  - 429 at the cap, with `Retry-After`.
  - 400 on bad bodies.
  - Mapping of model errors: 529, 401 and refusal.
  - Breakdown validation and json_schema output for a task, and a goal plus list.
  - 502 on unusable output.
  - Unit tests for `validateItems`.
  - The whole `worker/` suite: 114 passed.
- `npx supabase test db supabase/tests/database/ai.test.sql`: 11 passed. Covered:
  - Owners and guests can spend requests.
  - Outsiders and anonymous callers get 42501.
  - Members can read usage; outsiders cannot.
  - Clients cannot insert, update or delete usage rows.
  - The 201st request returns -1 and is not counted.
- `PW_NO_WEBSERVER=1 npx playwright test e2e/ai.spec.ts --project=desktop`: 5 passed, with `/api/ai/*` mocked by `page.route`. Covered: Summarize plus copy and dismiss; the not-configured message; rate-limit retry; Status report from the list menu; Break into subtasks creating ticked items with due date and notes, then Undo trashing them; Plan with AI on an empty grouped list.
- Checked by hand at 375px in dark mode (screenshots): the summary card and the breakdown dialog.
- `oxlint` is clean on these files. `tsc` is clean for these files. Other errors seen during the run came from other engineers' work in progress (`database.types` / `docs.ts` / `billing`).

## Known limits

- The cap counts requests, not tokens, and a credit is spent even if the model call then fails. 200 per workspace per day is a constant in `use_ai_credit()`; change it with a new migration.
- Answers arrive whole (no streaming); a status report typically takes a few seconds.
- Large spaces are sampled: the 150 most recently changed tasks and 150 events. Custom field changes are left out of the activity lines.
- Suggested items cannot be edited in the dialog before adding: untick them, then edit the created tasks.
- Without the Worker running (plain `npm run dev`), the app shows the "not set up" message.
