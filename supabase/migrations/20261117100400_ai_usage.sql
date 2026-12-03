-- Orbit AI: a per-workspace daily cap on AI requests (summaries, status reports, breakdowns), so
-- one busy or scripted workspace cannot run up the model bill. AI is included in every plan; the
-- cap is generous for people and low for scripts. The Worker spends one credit per request through
-- use_ai_credit() as the caller, before it calls the model. Counting in Postgres keeps the Worker
-- free of KV and is exact under concurrency (one upsert per request).

create table public.ai_usage (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- The UTC day the requests were made.
  day date not null,
  requests integer not null default 0,
  primary key (workspace_id, day)
);

alter table public.ai_usage enable row level security;

-- Members may see their workspace's usage; only use_ai_credit() writes it.
create policy "ai_usage: members read" on public.ai_usage for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
revoke insert, update, delete on public.ai_usage from anon, authenticated;

/**
 * Spends one AI request for p_workspace today and returns how many are left, or -1 once the day's
 * cap is reached (the counter does not go past it). Returning rather than raising lets the Worker
 * answer 429 without parsing Postgres errors.
 */
create or replace function public.use_ai_credit(p_workspace uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  cap constant integer := 200;
  used integer;
begin
  if auth.uid() is null or private.workspace_role(p_workspace) is null then
    raise exception 'You are not a member of this workspace.' using errcode = '42501';
  end if;
  insert into public.ai_usage as u (workspace_id, day, requests)
  values (p_workspace, (now() at time zone 'utc')::date, 1)
  on conflict (workspace_id, day) do update set requests = u.requests + 1
    where u.requests < cap
  returning requests into used;
  return coalesce(cap - used, -1);
end $$;

revoke execute on function public.use_ai_credit(uuid) from public, anon;
grant execute on function public.use_ai_credit(uuid) to authenticated, service_role;
