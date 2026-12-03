/**
 * The view engine's context for the current workspace and viewer, built from cached structure.
 */
import { useEffect, useMemo, useState } from 'react';

import { emptyContext, type EngineContext } from '../engine/context';
import { browserTimeZone } from '../lib/dates';
import type { TaskRow } from '../lib/types';
import { useMyProfile } from './session';
import { useFields, useGroups, useNodes, useProfiles, useStatuses, useTags, useWs } from './workspace';

/** The current time, ticking every `ms` so "overdue" and "today" stay true without a reload. */
export function useNow(ms = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useViewerTz(): { tz: string; weekStart: number } {
  const profile = useMyProfile();
  return { tz: profile.data?.timezone || browserTimeZone(), weekStart: profile.data?.week_start ?? 1 };
}

const NO_TASKS: readonly TaskRow[] = [];

/**
 * The context stays the same object until something in it changes. Callers often pass a fresh
 * empty array (`related ?? []`); taken at face value that rebuilt the context, the row model and
 * every visible row on each render of the page, however unrelated the render.
 */
export function useEngineContext(tasksIn: readonly TaskRow[] = NO_TASKS, extraIn: readonly TaskRow[] = NO_TASKS): EngineContext {
  const tasks = tasksIn.length ? tasksIn : NO_TASKS;
  const extra = extraIn.length ? extraIn : NO_TASKS;
  const { workspace, me } = useWs();
  const ws = workspace.id;
  const { tz, weekStart } = useViewerTz();
  const now = useNow();
  const statuses = useStatuses(ws).data;
  const profiles = useProfiles(ws).data;
  const tags = useTags(ws).data;
  const groups = useGroups(ws).data;
  const nodes = useNodes(ws).data;
  const fields = useFields(ws).data;

  const base = useMemo(
    () =>
      emptyContext({
        tz,
        weekStart,
        me,
        statuses: new Map((statuses ?? []).map((s) => [s.id, s])),
        members: new Map((profiles ?? []).map((p) => [p.id, p])),
        tags: new Map((tags ?? []).map((t) => [t.id, t])),
        groups: new Map((groups ?? []).map((g) => [g.id, g])),
        nodes: new Map((nodes ?? []).map((n) => [n.id, n])),
        fields: new Map((fields ?? []).map((f) => [f.id, f])),
      }),
    [tz, weekStart, me, statuses, profiles, tags, groups, nodes, fields],
  );

  return useMemo(() => {
    const tasksById = new Map<string, TaskRow>();
    for (const t of extra) tasksById.set(t.id, t);
    for (const t of tasks) tasksById.set(t.id, t);
    return { ...base, now, tasksById };
  }, [base, now, tasks, extra]);
}
