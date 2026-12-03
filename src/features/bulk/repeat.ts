import type { TaskPatch } from '../../data/reconcile';
import type { DayKey } from '../../lib/dates';
import type { Recurrence, TaskRow } from '../../lib/types';
import { recurrencePatch } from '../task/RecurrenceEditor';

type Dated = Pick<TaskRow, 'id' | 'due_at' | 'due_all_day' | 'start_at' | 'start_all_day'>;

/**
 * The updates that give every selected task the same repeat rule. Undated tasks also get the
 * rule's first day as their due date (a repeat needs a date to repeat from); dated ones keep theirs.
 */
export function repeatBatches(tasks: Dated[], rec: Recurrence | null, today: DayKey): { ids: string[]; patch: TaskPatch }[] {
  const undated = rec ? tasks.filter((t) => !t.due_at && !t.start_at) : [];
  const dated = tasks.filter((t) => !undated.includes(t));
  const batches: { ids: string[]; patch: TaskPatch }[] = [];
  if (dated.length) batches.push({ ids: dated.map((t) => t.id), patch: { recurrence: rec } });
  if (undated.length) batches.push({ ids: undated.map((t) => t.id), patch: recurrencePatch(rec, undated[0]!, today) });
  return batches;
}
