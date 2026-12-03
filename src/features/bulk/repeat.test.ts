import { describe, expect, it } from 'vitest';

import type { Recurrence } from '../../lib/types';
import { repeatBatches } from './repeat';

const weekly = { freq: 'week', interval: 1, weekdays: [1], mode: 'on_schedule', tz: 'UTC' } as unknown as Recurrence;
const dated = { id: 'a', due_at: '2026-11-20T00:00:00.000Z', due_all_day: true, start_at: null, start_all_day: true };
const undated = { id: 'b', due_at: null, due_all_day: true, start_at: null, start_all_day: true };

describe('repeatBatches', () => {
  it('sets the rule on dated tasks and gives undated ones a first due date', () => {
    const [keep, give] = repeatBatches([dated, undated], weekly, '2026-11-17');
    expect(keep).toEqual({ ids: ['a'], patch: { recurrence: weekly } });
    expect(give!.ids).toEqual(['b']);
    expect(give!.patch.recurrence).toBe(weekly);
    expect(give!.patch.due_at).toBe('2026-11-23T00:00:00.000Z');
  });

  it('removes the rule from every task in one update', () => {
    expect(repeatBatches([dated, undated], null, '2026-11-17')).toEqual([{ ids: ['a', 'b'], patch: { recurrence: null } }]);
  });
});
