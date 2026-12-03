/**
 * What it means to put a task in a group: adding a task under "In progress" gives it that status,
 * dragging a card from Sam's column to Alex's reassigns it, and so on for every groupable field.
 */
import type { FieldDef } from '../../engine/fields';
import { NONE_KEY } from '../../engine/fields';
import type { NewTask } from '../../data/mutations';
import type { TaskPatch } from '../../data/reconcile';
import { addDays, allDayISO, todayKey } from '../../lib/dates';
import type { TaskRow } from '../../lib/types';

/** Defaults for a task created inside a group. */
export function defaultsForGroup(field: FieldDef | null, key: string, me: string, tz: string): Partial<NewTask> {
  if (!field) return {};
  const set = key !== NONE_KEY;
  switch (field.type) {
    case 'status':
      return set ? { status_id: key } : {};
    case 'priority':
      return set ? { priority: Number(key) } : {};
    case 'assignees':
      return set ? { assignee_ids: [key] } : {};
    case 'tags':
      return set ? { tag_ids: [key] } : {};
    case 'group':
      return set ? { group_id: key } : {};
    case 'list':
      return { list_id: key };
    case 'points':
      return set ? { points: Number(key) } : {};
    case 'due_at':
    case 'start_at': {
      const today = todayKey(tz);
      const day = key === 'today' ? today : key === 'tomorrow' ? addDays(today, 1) : null;
      if (!day) return {};
      return field.type === 'due_at' ? { due_at: allDayISO(day), due_all_day: true } : { start_at: allDayISO(day), start_all_day: true };
    }
  }
  const cf = field.custom;
  if (!cf || !set) return {};
  if (cf.type === 'date') {
    const today = todayKey(tz);
    const day = key === 'today' ? today : key === 'tomorrow' ? addDays(today, 1) : null;
    return day ? { custom: { [cf.id]: { at: allDayISO(day), allDay: true } } } : {};
  }
  if (cf.type === 'dropdown' || cf.type === 'text') return { custom: { [cf.id]: key } };
  if (cf.type === 'labels' || cf.type === 'people') return { custom: { [cf.id]: [key] } };
  if (cf.type === 'checkbox') return { custom: { [cf.id]: key === 'true' ? true : null } };
  if (cf.type === 'rating') return { custom: { [cf.id]: Number(key) } };
  void me;
  return {};
}

/** Can a task be dropped into this group at all? (Date buckets like "Later" are not a date.) */
export function canDropInGroup(field: FieldDef | null, key: string): boolean {
  if (!field) return true;
  if (field.kind === 'date') return ['today', 'tomorrow', NONE_KEY].includes(key);
  // Every task has a status: there is no "No status" to move one into.
  if (field.type === 'status') return key !== NONE_KEY;
  if (field.id === 'created_by' || field.type === 'formula' || field.type === 'rollup') return false;
  return true;
}

/** The patch that moves a task from one group to another. */
export function patchForGroupMove(field: FieldDef | null, from: string, to: string, task: TaskRow, tz: string): TaskPatch | null {
  if (!field || from === to) return null;
  const replace = (arr: string[]) => {
    const without = arr.filter((x) => x !== from);
    return to === NONE_KEY ? without : [...new Set([...without, to])];
  };
  switch (field.type) {
    case 'status':
      return to === NONE_KEY ? null : { status_id: to };
    case 'priority':
      return { priority: to === NONE_KEY ? 0 : Number(to) };
    case 'assignees':
      return to === NONE_KEY ? { assignee_ids: [] } : { assignee_ids: replace(task.assignee_ids) };
    case 'tags':
      return to === NONE_KEY ? { tag_ids: [] } : { tag_ids: replace(task.tag_ids) };
    case 'group':
      return { group_id: to === NONE_KEY ? null : to };
    case 'list':
      return { list_id: to };
    case 'points':
      return { points: to === NONE_KEY ? null : Number(to) };
    case 'due_at':
    case 'start_at': {
      const today = todayKey(tz);
      const day = to === 'today' ? today : to === 'tomorrow' ? addDays(today, 1) : null;
      const iso = day ? allDayISO(day) : null;
      if (to !== NONE_KEY && !day) return null;
      return field.type === 'due_at' ? { due_at: iso, due_all_day: true } : { start_at: iso, start_all_day: true };
    }
  }
  const cf = field.custom;
  if (!cf) return null;
  const current = task.custom[cf.id];
  switch (cf.type) {
    case 'dropdown':
    case 'text':
    case 'email':
    case 'url':
    case 'phone':
      return { custom: { [cf.id]: to === NONE_KEY ? null : to } };
    case 'labels':
    case 'people': {
      const next = to === NONE_KEY ? [] : replace(Array.isArray(current) ? (current as string[]) : []);
      return { custom: { [cf.id]: next.length ? next : null } };
    }
    case 'checkbox':
      return { custom: { [cf.id]: to === 'true' ? true : null } };
    case 'rating':
      return { custom: { [cf.id]: to === NONE_KEY ? null : Number(to) } };
    case 'date': {
      if (to === NONE_KEY) return { custom: { [cf.id]: null } };
      const today = todayKey(tz);
      const day = to === 'today' ? today : to === 'tomorrow' ? addDays(today, 1) : null;
      return day ? { custom: { [cf.id]: { at: allDayISO(day), allDay: true } } } : null;
    }
  }
  return null;
}
