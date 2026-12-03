/**
 * Time tracking: entries on a task, my running timer and timesheets. Timers go through the
 * start_timer/stop_timer RPCs (starting one stops any other); manual entries are plain inserts.
 * Every write refreshes the caches it touched; Realtime tells other tabs and people (task:<id>
 * for the open panel, user:<id> for the timer and timesheet).
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import type { Database } from '../lib/database.types';
import { errorMessage } from '../lib/errors';
import { db, supabase } from '../lib/supabase';
import { queryClient } from './queryClient';
import { taskKeys } from './tasks';

export type TimeEntry = Database['public']['Tables']['time_entries']['Row'];
export type TaskRef = { id: string; title: string; number: number; list_id: string; deleted_at: string | null };
export type SheetEntry = TimeEntry & { task: TaskRef | null };

export const timeKeys = {
  all: ['time'] as const,
  running: (ws: string) => ['time', 'running', ws] as const,
  sheet: (ws: string, from: string, to: string, person: string) => ['time', 'sheet', ws, from, to, person] as const,
  task: (taskId: string) => taskKeys.part(taskId, 'time'),
};

const TASK_EMBED = 'task:tasks(id,title,number,list_id,deleted_at)';
/** shortcut: a timesheet reads at most this many entries; page it if teams log more per range. */
export const SHEET_LIMIT = 5000;

export function useTaskTime(taskId: string) {
  return useQuery({
    queryKey: timeKeys.task(taskId),
    queryFn: async (): Promise<TimeEntry[]> => {
      const { data, error } = await supabase.from('time_entries').select('*').eq('task_id', taskId).order('started_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** My running timer in this workspace (null when none). */
export function useRunningTimer(ws: string, me: string) {
  return useQuery({
    queryKey: timeKeys.running(ws),
    queryFn: async (): Promise<SheetEntry | null> => {
      const { data, error } = await supabase
        .from('time_entries')
        .select(`*,${TASK_EMBED}`)
        .eq('workspace_id', ws)
        .eq('user_id', me)
        .is('ended_at', null)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as SheetEntry | null) ?? null;
    },
  });
}

/** Entries that started in [fromISO, toISO), for one person or everyone ('all'). */
export function useTimesheet(ws: string, fromISO: string, toISO: string, person: string) {
  return useQuery({
    queryKey: timeKeys.sheet(ws, fromISO, toISO, person),
    queryFn: async (): Promise<SheetEntry[]> => {
      let q = supabase.from('time_entries').select(`*,${TASK_EMBED}`).eq('workspace_id', ws).gte('started_at', fromISO).lt('started_at', toISO);
      if (person !== 'all') q = q.eq('user_id', person);
      const { data, error } = await q.order('started_at').limit(SHEET_LIMIT);
      if (error) throw error;
      return (data ?? []) as unknown as SheetEntry[];
    },
  });
}

/** The current time, ticking every second while `active`, for live timers. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function refresh(taskId?: string) {
  void queryClient.invalidateQueries({ queryKey: timeKeys.all });
  if (taskId) void queryClient.invalidateQueries({ queryKey: timeKeys.task(taskId) });
}

export async function startTimer(taskId: string, previousTaskId?: string | null): Promise<boolean> {
  const { error } = await supabase.rpc('start_timer', { p_task: taskId });
  refresh(taskId);
  if (previousTaskId && previousTaskId !== taskId) refresh(previousTaskId);
  if (error) toast.error(errorMessage(error));
  return !error;
}

export async function stopTimer(taskId?: string | null): Promise<boolean> {
  const { error } = await supabase.rpc('stop_timer');
  refresh(taskId ?? undefined);
  if (error) toast.error(errorMessage(error));
  return !error;
}

export type NewEntry = { task_id: string; started_at: string; ended_at: string; billable: boolean; note: string; id?: string };

export async function addEntry(entry: NewEntry): Promise<boolean> {
  const { error } = await db.from('time_entries').insert(entry as never);
  refresh(entry.task_id);
  if (error) toast.error(errorMessage(error));
  return !error;
}

/** Delete an entry. Undo re-creates it, so it is offered only on my own finished entries. */
export async function deleteEntry(entry: TimeEntry, me: string): Promise<void> {
  const { data, error } = await supabase.from('time_entries').delete().eq('id', entry.id).select('id');
  refresh(entry.task_id);
  if (error) return void toast.error(errorMessage(error));
  // RLS turns a forbidden delete into "0 rows", not an error.
  if (!data.length) return void toast.error('You can no longer delete this time entry.');
  if (!entry.ended_at || entry.user_id !== me) return void toast.success('Time entry deleted');
  toast.success('Time entry deleted', {
    action: {
      label: 'Undo',
      onClick: () =>
        void addEntry({ id: entry.id, task_id: entry.task_id, started_at: entry.started_at, ended_at: entry.ended_at!, billable: entry.billable, note: entry.note }),
    },
  });
}
