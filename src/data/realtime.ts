/**
 * Live updates. Each topic (ws:, user:, list:, task:) is one private Realtime channel shared by
 * every component that needs it (reference counted), with one central handler per topic kind.
 * Broadcast does not replay what a dropped connection missed, so a channel that re-subscribes
 * refetches the data it covers.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { Query } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { supabase } from '../lib/supabase';
import type { TaskRow } from '../lib/types';
import { dropRows, writeRows } from './mutations';
import { queryClient } from './queryClient';
import { taskKeys } from './tasks';

type Entry = { channel: RealtimeChannel | null; refs: number; subscribedBefore: boolean; closed: boolean; closeTimer?: ReturnType<typeof setTimeout> };
const channels = new Map<string, Entry>();

/**
 * Channels still leaving, by full topic. realtime-js hands back an existing channel for a topic
 * until its leave completes, so a channel opened meanwhile would be the one being torn down and
 * never receive anything. A new one waits for the old one to be gone.
 */
const leaving = new Map<string, Promise<unknown>>();

function removeLater(topic: string, channel: RealtimeChannel): void {
  // A leave normally settles within a round trip (or realtime-js's own timeout); never wait on a
  // stuck one for long.
  const done = Promise.race([supabase.removeChannel(channel).catch(() => undefined), new Promise((r) => setTimeout(r, 5_000))]);
  leaving.set(topic, done);
  void done.then(() => {
    if (leaving.get(topic) === done) leaving.delete(topic);
  });
}

/** Opens the channel now, or once a previous channel for the same topic has finished leaving. */
function openWhenFree(topic: string, open: () => void, stillWanted: () => boolean): void {
  const previous = leaving.get(topic);
  if (!previous) return open();
  void previous.then(() => {
    if (stillWanted()) open();
  });
}

const TASK_PARTS: Record<string, string> = {
  checklists: 'checklists',
  checklist_items: 'checklists',
  attachments: 'attachments',
  comment_reactions: 'comments',
  events: 'events',
  task_relations: 'task_relations',
  task_approvals: 'task_approvals',
  time_entries: 'time',
};

/**
 * Refetch what a topic covers that was loaded before `since` (default: everything), because
 * nothing broadcast while this tab was not listening will ever arrive.
 */
export function resync(topic: string, since = Infinity): void {
  const [kind, id] = topic.split(':');
  const loadedBefore = { predicate: (q: Query) => q.state.dataUpdatedAt > 0 && q.state.dataUpdatedAt < since };
  if (kind === 'ws') void queryClient.invalidateQueries({ queryKey: ['ws', id], ...loadedBefore });
  else if (kind === 'list') {
    void queryClient.invalidateQueries({ queryKey: taskKeys.list(id!), ...loadedBefore });
    // Dependencies between tasks are announced on the list too.
    void queryClient.invalidateQueries({ queryKey: ['relations'], ...loadedBefore });
  } else if (kind === 'task') void queryClient.invalidateQueries({ queryKey: ['task', id], ...loadedBefore });
  else if (kind === 'user') void queryClient.invalidateQueries({ queryKey: ['inbox'], ...loadedBefore });
}

/**
 * Invalidate a query key at most once per short window. A burst of broadcasts (a bulk edit, an
 * import, a dozen notifications) becomes one refetch instead of one per message, and an in-flight
 * refetch is never cancelled just to start the same request again.
 */
const pendingInvalidations = new Map<string, { key: readonly unknown[]; timer: ReturnType<typeof setTimeout> }>();
export function invalidateSoon(key: readonly unknown[], wait = 150): void {
  const id = JSON.stringify(key);
  if (pendingInvalidations.has(id)) return;
  const timer = setTimeout(() => {
    pendingInvalidations.delete(id);
    void queryClient.invalidateQueries({ queryKey: key }, { cancelRefetch: false });
  }, wait);
  pendingInvalidations.set(id, { key, timer });
}

function wire(topic: string, channel: RealtimeChannel): void {
  const [kind, id] = topic.split(':') as [string, string];
  if (kind === 'ws') {
    channel.on('broadcast', { event: 'changed' }, ({ payload }) => {
      const table = String(payload?.table ?? '');
      if (table === 'workspaces') invalidateSoon(['workspaces']);
      else if (table === 'access_grants') {
        invalidateSoon(['ws', id, 'grants']);
        invalidateSoon(['ws', id, 'nodes']);
      } else invalidateSoon(['ws', id, table]);
      if (table === 'workspace_members') invalidateSoon(['ws', id, 'profiles']);
      if (table === 'nodes') invalidateSoon(['trash', id]);
    });
  } else if (kind === 'user') {
    channel.on('broadcast', { event: 'notifications' }, () => invalidateSoon(['inbox'], 250));
    // My timer or entries changed (maybe in another tab): the running timer and timesheets.
    channel.on('broadcast', { event: 'time' }, () => invalidateSoon(['time']));
    channel.on('broadcast', { event: 'access' }, () => {
      invalidateSoon(['workspaces'], 250);
      invalidateSoon(['ws'], 250);
      invalidateSoon(['tasks'], 250);
    });
  } else if (kind === 'list') {
    channel.on('broadcast', { event: 'tasks' }, ({ payload }) => {
      const rows = (payload?.rows ?? []) as (TaskRow & { description_changed?: boolean })[];
      writeRows(rows.map(({ description_changed: _ignored, ...r }) => r as TaskRow));
      for (const r of rows) {
        if (r.description_changed) void queryClient.invalidateQueries({ queryKey: taskKeys.detail(r.id), exact: true });
      }
    });
    channel.on('broadcast', { event: 'tasks_removed' }, ({ payload }) => dropRows(id, (payload?.ids ?? []) as string[]));
    channel.on('broadcast', { event: 'part' }, () => invalidateSoon(['relations']));
  } else if (kind === 'task') {
    channel.on('broadcast', { event: 'comments' }, () => invalidateSoon(taskKeys.part(id, 'comments'), 50));
    channel.on('broadcast', { event: 'part' }, ({ payload }) => {
      const part = TASK_PARTS[String(payload?.table ?? '')];
      if (part) invalidateSoon(taskKeys.part(id, part), 50);
    });
  }
}

function acquire(topic: string): () => void {
  let entry = channels.get(topic);
  if (entry) {
    entry.refs += 1;
    if (entry.closeTimer) {
      clearTimeout(entry.closeTimer);
      entry.closeTimer = undefined;
    }
  } else {
    const created: Entry = { channel: null, refs: 1, subscribedBefore: false, closed: false };
    channels.set(topic, created);
    entry = created;
    openWhenFree(
      topic,
      () => {
        const channel = supabase.channel(topic, { config: { private: true } });
        created.channel = channel;
        wire(topic, channel);
        const joining = Date.now();
        channel.subscribe((status) => {
          if (status !== 'SUBSCRIBED') return;
          // A re-join (after the socket dropped) missed whatever was broadcast meanwhile. A first
          // join refetches only data cached from before it: a list visited a while ago, whose
          // channel closed when it was left, has missed everything since.
          resync(topic, created.subscribedBefore ? Infinity : joining);
          created.subscribedBefore = true;
        });
      },
      () => channels.get(topic) === created && !created.closed,
    );
  }
  const held = entry;
  return () => {
    held.refs -= 1;
    if (held.refs > 0 || held.closed) return;
    // Linger briefly so switching views does not churn subscriptions.
    held.closeTimer = setTimeout(() => {
      if (held.refs > 0 || held.closed) return;
      held.closed = true;
      if (channels.get(topic) === held) channels.delete(topic);
      if (held.channel) removeLater(topic, held.channel);
    }, 15_000);
  };
}

export function useChannels(topics: readonly string[]): void {
  const key = useMemo(() => [...new Set(topics)].sort().join('|'), [topics]);
  useEffect(() => {
    if (!key) return;
    const releases = key.split('|').map(acquire);
    return () => releases.forEach((r) => r());
  }, [key]);
}

export function useListChannels(listIds: readonly string[]): void {
  const topics = useMemo(() => listIds.map((id) => `list:${id}`), [listIds]);
  useChannels(topics);
}

/** Drop every channel, presence included (sign-out): nothing here belongs to the next person. */
export function closeAllChannels(): void {
  for (const [topic, entry] of channels) {
    if (entry.closeTimer) clearTimeout(entry.closeTimer);
    entry.closed = true;
    if (entry.channel) removeLater(topic, entry.channel);
  }
  channels.clear();
  for (const [topic, entry] of presence) {
    if (entry.closeTimer) clearTimeout(entry.closeTimer);
    entry.closed = true;
    entry.others = [];
    entry.listeners.forEach((l) => l([]));
    if (entry.channel) removeLater(`presence:${topic}`, entry.channel);
  }
  presence.clear();
}

// ---------------------------------------------------------------------------------------------
// Presence: who else is looking at this list or task
// ---------------------------------------------------------------------------------------------

export type PresenceUser = { user_id: string; name: string; color: string; at: number };

type PresenceEntry = {
  channel: RealtimeChannel | null;
  refs: number;
  others: PresenceUser[];
  listeners: Set<(others: PresenceUser[]) => void>;
  /** Who this tab is tracked as; tracked again when the name or colour changes. */
  me: { id: string; name: string; color: string };
  joined: boolean;
  closed: boolean;
  closeTimer?: ReturnType<typeof setTimeout>;
};

/**
 * One presence channel per topic, shared by every component showing that topic (realtime-js hands
 * back the same channel for the same topic, so one component removing it would end presence for
 * the others). It is always the same person; the latest name and colour are what others see.
 */
const presence = new Map<string, PresenceEntry>();

function track(entry: PresenceEntry): void {
  if (entry.channel && entry.joined) void entry.channel.track({ user_id: entry.me.id, name: entry.me.name, color: entry.me.color, at: Date.now() });
}

function acquirePresence(topic: string, me: { id: string; name: string; color: string }, listener: (others: PresenceUser[]) => void): () => void {
  let entry = presence.get(topic);
  if (!entry) {
    const created: PresenceEntry = { channel: null, refs: 0, others: [], listeners: new Set(), me, joined: false, closed: false };
    presence.set(topic, created);
    entry = created;
    openWhenFree(
      `presence:${topic}`,
      () => {
        const channel = supabase.channel(`presence:${topic}`, { config: { private: true, presence: { key: me.id } } });
        created.channel = channel;
        channel.on('presence', { event: 'sync' }, () => {
          const state = channel.presenceState<PresenceUser>();
          const people = new Map<string, PresenceUser>();
          for (const metas of Object.values(state)) for (const m of metas) if (m.user_id !== created.me.id) people.set(m.user_id, m);
          created.others = [...people.values()];
          created.listeners.forEach((l) => l(created.others));
        });
        channel.subscribe((status) => {
          created.joined = status === 'SUBSCRIBED';
          if (created.joined) track(created);
        });
      },
      () => presence.get(topic) === created && !created.closed,
    );
  } else if (entry.me.name !== me.name || entry.me.color !== me.color) {
    entry.me = me;
    track(entry);
  }
  if (entry.closeTimer) {
    clearTimeout(entry.closeTimer);
    entry.closeTimer = undefined;
  }
  entry.refs += 1;
  entry.listeners.add(listener);
  listener(entry.others);
  const held = entry;
  return () => {
    held.listeners.delete(listener);
    held.refs -= 1;
    if (held.refs > 0 || held.closed) return;
    // A short grace period, so a panel re-rendering over the same task does not flicker people away.
    held.closeTimer = setTimeout(() => {
      if (held.refs > 0 || held.closed) return;
      held.closed = true;
      if (presence.get(topic) === held) presence.delete(topic);
      if (held.channel) removeLater(`presence:${topic}`, held.channel);
    }, 3_000);
  };
}

export function usePresence(topic: string | null, me: { id: string; name: string; color: string } | null): PresenceUser[] {
  const [others, setOthers] = useState<PresenceUser[]>([]);
  const meId = me?.id;
  const meName = me?.name;
  const meColor = me?.color;
  useEffect(() => {
    if (!topic || !meId) return;
    const release = acquirePresence(topic, { id: meId, name: meName ?? '', color: meColor ?? '#888' }, setOthers);
    return () => {
      release();
      setOthers([]);
    };
  }, [topic, meId, meName, meColor]);
  return others;
}
