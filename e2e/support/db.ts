/**
 * Test data through the service role (bypasses RLS). Each test builds its own space and list
 * with a unique name and removes them afterwards, so tests never step on each other or on the
 * seed data the database tests count.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { generateNKeysBetween } from 'fractional-indexing';

import { localSupabase, USERS } from './env';

let admin: SupabaseClient | null = null;

export function db(): SupabaseClient {
  if (!admin) {
    const { url, serviceKey } = localSupabase();
    admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return admin;
}

export async function acmeWorkspace(): Promise<{ id: string; slug: string; prefix: string }> {
  const { data, error } = await db().from('workspaces').select('id, slug, task_prefix').eq('slug', 'acme-inc').single();
  if (error) throw error;
  return { id: data.id, slug: data.slug, prefix: data.task_prefix };
}

export type Scratch = { workspaceId: string; slug: string; prefix: string; spaceId: string; listId: string; statuses: Record<string, string>; cleanup: () => Promise<void> };

/** A fresh space with one list (default statuses: To do, In progress, In review, Done). */
export async function scratchList(label: string, opts: { listName?: string; private?: boolean } = {}): Promise<Scratch> {
  const ws = await acmeWorkspace();
  const tag = `${label} ${Math.random().toString(36).slice(2, 7)}`;
  const { data: space, error: e1 } = await db()
    .from('nodes')
    .insert({ workspace_id: ws.id, kind: 'space', name: `E2E ${tag}`, rank: 'z' + Date.now().toString(36), created_by: USERS.alex.id, is_private: !!opts.private })
    .select('id')
    .single();
  if (e1) throw e1;
  const { data: list, error: e2 } = await db()
    .from('nodes')
    .insert({ workspace_id: ws.id, parent_id: space.id, kind: 'list', name: opts.listName ?? `List ${tag}`, rank: 'a0', created_by: USERS.alex.id })
    .select('id')
    .single();
  if (e2) throw e2;
  const { data: statuses } = await db().from('statuses').select('id, name').eq('scope_id', space.id);
  return {
    workspaceId: ws.id,
    slug: ws.slug,
    prefix: ws.prefix,
    spaceId: space.id,
    listId: list.id,
    statuses: Object.fromEntries((statuses ?? []).map((s) => [s.name, s.id])),
    cleanup: async () => {
      await db().from('nodes').delete().eq('id', space.id);
    },
  };
}

export type SeedTask = {
  title: string;
  status?: string;
  priority?: number;
  assignees?: (keyof typeof USERS)[];
  due?: string | null;
  start?: string | null;
  rank?: string;
  parent?: string;
  estimate?: number;
  custom?: Record<string, unknown>;
};

/** Insert tasks as Alex; returns their ids in order. */
export async function seedTasks(scratch: Scratch, tasks: SeedTask[]): Promise<string[]> {
  const ids: string[] = [];
  // Real base-62 order keys, so tasks added in the UI afterwards land in a sensible place.
  const ranks = generateNKeysBetween(null, null, tasks.length);
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i]!;
    const { data, error } = await db()
      .from('tasks')
      .insert({
        list_id: scratch.listId,
        title: t.title,
        status_id: t.status ? scratch.statuses[t.status] : null,
        priority: t.priority ?? 0,
        assignee_ids: (t.assignees ?? []).map((u) => USERS[u].id),
        due_at: t.due ?? null,
        start_at: t.start ?? null,
        rank: t.rank ?? ranks[i],
        parent_id: t.parent ?? null,
        estimate_min: t.estimate ?? null,
        custom: t.custom ?? {},
        created_by: USERS.alex.id,
      })
      .select('id')
      .single();
    if (error) throw error;
    ids.push(data.id);
  }
  return ids;
}

export async function taskRow(id: string) {
  const { data, error } = await db().from('tasks').select('*').eq('id', id).single();
  if (error) throw error;
  return data;
}

/** The demo users' profile zone (seed.sql). Orbit's "today" is the day there, not on the test runner. */
export const PROFILE_TZ = 'America/New_York';

/** Today in the profile zone plus n days, as a YYYY-MM-DD day key. */
export function dayKey(offset: number, now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: PROFILE_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + offset)).toISOString().slice(0, 10);
}

/** Days from today (in the profile zone) as an all-day date (UTC midnight), the way Orbit stores them. */
export function dayISO(offset: number, now?: Date): string {
  return `${dayKey(offset, now)}T00:00:00.000Z`;
}
