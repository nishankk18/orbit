import { describe, expect, it } from 'vitest';

import { emptyContext } from '../../../engine/context';
import { buildRowModel, type RowNode } from '../../../engine/pipeline';
import type { TaskRow } from '../../../lib/types';
import {
  computeWorkload,
  countWeekdays,
  dayCapacity,
  DEFAULT_PREFS,
  describeAmount,
  describeCell,
  fillRatio,
  formatAmount,
  formatPercent,
  hasWork,
  loadLevel,
  metricValue,
  formatHours,
  minutesOn,
  minutesOnWeekday,
  parseHours,
  parsePrefs,
  reassignPatch,
  spanDays,
  spanLabel,
  taskDays,
  tasksOnDay,
  UNASSIGNED,
  weekdayOrder,
  weeklyMinutes,
  workloadTasks,
} from './compute';

let seq = 0;
function task(over: Partial<TaskRow> = {}): TaskRow {
  seq++;
  return {
    id: `t${seq}`,
    title: `Task ${seq}`,
    assignee_ids: [],
    start_at: null,
    start_all_day: true,
    due_at: null,
    due_all_day: true,
    estimate_min: null,
    points: null,
    rank: `a${String(seq).padStart(5, '0')}`,
    parent_id: null,
    status_category: 'todo',
    deleted_at: null,
    archived_at: null,
    custom: {},
    ...over,
  } as TaskRow;
}

const day = (key: string) => `${key}T00:00:00.000Z`;

// Monday 5 October 2026 to Sunday 18 October 2026.
const DAYS = spanDays('2026-10-05', 'two_weeks');
const UTC = 'UTC';

describe('days', () => {
  it('counts weekdays in any range', () => {
    expect(countWeekdays('2026-10-05', '2026-10-09')).toBe(5); // Mon–Fri
    expect(countWeekdays('2026-10-05', '2026-10-11')).toBe(5); // Mon–Sun
    expect(countWeekdays('2026-10-10', '2026-10-11')).toBe(0); // Sat–Sun
    expect(countWeekdays('2026-10-09', '2026-10-12')).toBe(2); // Fri–Mon
    expect(countWeekdays('2026-10-08', '2026-10-08')).toBe(1);
    expect(countWeekdays('2026-10-11', '2026-10-05')).toBe(0); // backwards
    expect(countWeekdays('2026-01-01', '2026-12-31')).toBe(261);
  });

  it('builds spans and labels them', () => {
    expect(spanDays('2026-10-05', 'week')).toHaveLength(7);
    expect(spanDays('2026-10-05', 'month')).toHaveLength(28);
    expect(DAYS[0]).toBe('2026-10-05');
    expect(DAYS[13]).toBe('2026-10-18');
    expect(spanLabel(DAYS)).toBe('Oct 5 – 18, 2026');
    expect(spanLabel(spanDays('2026-09-28', 'two_weeks'))).toBe('Sep 28 – Oct 11, 2026');
    expect(spanLabel(spanDays('2026-12-28', 'two_weeks'))).toBe('Dec 28, 2026 – Jan 10, 2027');
  });
});

describe('taskDays', () => {
  it('runs from start to due, or sits on the due date alone', () => {
    expect(taskDays(task({ start_at: day('2026-10-05'), due_at: day('2026-10-09') }), UTC)).toEqual({ start: '2026-10-05', end: '2026-10-09', weekends: false, activeDays: 5 });
    expect(taskDays(task({ due_at: day('2026-10-07') }), UTC)).toEqual({ start: '2026-10-07', end: '2026-10-07', weekends: false, activeDays: 1 });
    expect(taskDays(task({ start_at: day('2026-10-07') }), UTC)).toEqual({ start: '2026-10-07', end: '2026-10-07', weekends: false, activeDays: 1 });
    expect(taskDays(task(), UTC)).toBeNull();
  });

  it('skips weekends unless the task only spans a weekend', () => {
    expect(taskDays(task({ start_at: day('2026-10-09'), due_at: day('2026-10-12') }), UTC)).toMatchObject({ weekends: false, activeDays: 2 });
    expect(taskDays(task({ start_at: day('2026-10-10'), due_at: day('2026-10-11') }), UTC)).toMatchObject({ weekends: true, activeDays: 2 });
    expect(taskDays(task({ due_at: day('2026-10-10') }), UTC)).toMatchObject({ weekends: true, activeDays: 1 });
  });

  it('treats a start after the due date as the due date', () => {
    expect(taskDays(task({ start_at: day('2026-10-09'), due_at: day('2026-10-06') }), UTC)).toEqual({ start: '2026-10-06', end: '2026-10-06', weekends: false, activeDays: 1 });
  });

  it('reads all-day dates by their UTC day in every zone', () => {
    const t = task({ start_at: day('2026-10-06'), due_at: day('2026-10-07') });
    expect(taskDays(t, 'Pacific/Auckland')).toMatchObject({ start: '2026-10-06', end: '2026-10-07' });
    expect(taskDays(t, 'America/Los_Angeles')).toMatchObject({ start: '2026-10-06', end: '2026-10-07' });
  });

  it('reads timed dates in the viewer zone', () => {
    // 02:00 UTC Tuesday is still Monday evening in Los Angeles, and Tuesday afternoon in Tokyo.
    const t = task({ due_at: '2026-10-06T02:00:00.000Z', due_all_day: false });
    expect(taskDays(t, 'America/Los_Angeles')).toMatchObject({ start: '2026-10-05', end: '2026-10-05' });
    expect(taskDays(t, 'Asia/Tokyo')).toMatchObject({ start: '2026-10-06', end: '2026-10-06' });
  });

  it('mixes an all-day start with a timed due date', () => {
    const t = task({ start_at: day('2026-10-05'), start_all_day: true, due_at: '2026-10-07T15:00:00.000Z', due_all_day: false });
    expect(taskDays(t, 'America/New_York')).toMatchObject({ start: '2026-10-05', end: '2026-10-07', activeDays: 3 });
  });

  it('counts calendar days across a daylight-saving change', () => {
    // Berlin falls back on Sunday 25 October 2026: Friday morning to Tuesday afternoon is still Fri, Mon, Tue.
    const t = task({ start_at: '2026-10-23T07:00:00.000Z', start_all_day: false, due_at: '2026-10-27T15:00:00.000Z', due_all_day: false });
    expect(taskDays(t, 'Europe/Berlin')).toEqual({ start: '2026-10-23', end: '2026-10-27', weekends: false, activeDays: 3 });
  });

  it('ends a timed task that finishes at midnight on the day before', () => {
    // Thursday 9pm to Friday 00:00 in New York is Thursday evening only.
    const t = task({ start_at: '2026-10-09T01:00:00.000Z', start_all_day: false, due_at: '2026-10-09T04:00:00.000Z', due_all_day: false });
    expect(taskDays(t, 'America/New_York')).toMatchObject({ start: '2026-10-08', end: '2026-10-08', activeDays: 1 });
    // The same instants seen from London run 2am to 5am Friday.
    expect(taskDays(t, 'Europe/London')).toMatchObject({ start: '2026-10-09', end: '2026-10-09' });
    // A task due at midnight with no start keeps its day.
    expect(taskDays(task({ due_at: '2026-10-09T04:00:00.000Z', due_all_day: false }), 'America/New_York')).toMatchObject({ start: '2026-10-09', end: '2026-10-09' });
  });
});

describe('workloadTasks', () => {
  it('leaves out parents shown only because a subtask matched', () => {
    // A finished parent stays in the list as context for its open subtask, but did not match.
    const parent = task({ assignee_ids: ['jordan'], status_category: 'done', due_at: day('2026-10-06'), estimate_min: 600 });
    const child = task({ assignee_ids: ['sam'], parent_id: parent.id, due_at: day('2026-10-06'), estimate_min: 60 });
    const model = buildRowModel([parent, child], {}, emptyContext());
    expect(model.flat.map((t) => t.id)).toEqual([parent.id, child.id]);
    expect(workloadTasks(model).map((t) => t.id)).toEqual([child.id]);
    const loads = computeWorkload(workloadTasks(model), { days: DAYS, metric: 'estimate', tz: UTC });
    expect(loads.has('jordan')).toBe(false);
    expect(loads.get('sam')!.days[1]).toBe(60);
  });

  it('keeps matched subtasks under matched parents, in view order', () => {
    const parent = task({ assignee_ids: ['sam'] });
    const child = task({ assignee_ids: ['sam'], parent_id: parent.id });
    const other = task();
    const model = buildRowModel([other, child, parent], {}, emptyContext());
    expect(workloadTasks(model).map((t) => t.id)).toEqual([parent.id, child.id, other.id]);
  });

  it('counts a task once when it sits in several groups', () => {
    const t = task({ assignee_ids: ['sam', 'alex'] });
    const node = (x: TaskRow): RowNode => ({ task: x, depth: 0, matched: true, children: [] });
    const groups = [
      { key: 'sam', label: 'Sam', order: '1', rows: [node(t)], count: 1 },
      { key: 'alex', label: 'Alex', order: '2', rows: [node(t)], count: 1 },
    ];
    expect(workloadTasks({ groups })).toEqual([t]);
  });
});

describe('metricValue', () => {
  it('weighs tasks by estimate, points or one each', () => {
    const t = task({ estimate_min: 90, points: 3 });
    expect(metricValue(t, 'estimate')).toBe(90);
    expect(metricValue(t, 'points')).toBe(3);
    expect(metricValue(t, 'count')).toBe(1);
    expect(metricValue(task(), 'estimate')).toBe(0);
    expect(metricValue(task({ points: -2 }), 'points')).toBe(0);
  });
});

describe('computeWorkload', () => {
  it('spreads an estimate evenly over the working days', () => {
    // Monday to Friday, 10 hours: 2 hours a day.
    const t = task({ assignee_ids: ['sam'], start_at: day('2026-10-05'), due_at: day('2026-10-09'), estimate_min: 600 });
    const sam = computeWorkload([t], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!;
    expect(sam.days.slice(0, 7)).toEqual([120, 120, 120, 120, 120, 0, 0]);
    expect(sam.counts.slice(0, 7)).toEqual([1, 1, 1, 1, 1, 0, 0]);
    expect(sam.total).toBe(600);
  });

  it('skips the weekend in the middle of a range', () => {
    // Friday to Tuesday is three working days: Fri, Mon, Tue.
    const t = task({ assignee_ids: ['sam'], start_at: day('2026-10-09'), due_at: day('2026-10-13'), estimate_min: 360 });
    const sam = computeWorkload([t], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!;
    expect(sam.days.slice(4, 9)).toEqual([120, 0, 0, 120, 120]);
    expect(sam.total).toBe(360);
  });

  it('puts weekend-only tasks on the weekend', () => {
    const t = task({ assignee_ids: ['sam'], start_at: day('2026-10-10'), due_at: day('2026-10-11'), estimate_min: 240 });
    const sam = computeWorkload([t], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!;
    expect(sam.days.slice(4, 8)).toEqual([0, 120, 120, 0]);
  });

  it('splits multi-assignee tasks evenly', () => {
    const t = task({ assignee_ids: ['sam', 'alex'], due_at: day('2026-10-06'), estimate_min: 300, points: 3 });
    const hours = computeWorkload([t], { days: DAYS, metric: 'estimate', tz: UTC });
    expect(hours.get('sam')!.days[1]).toBe(150);
    expect(hours.get('alex')!.days[1]).toBe(150);
    const points = computeWorkload([t], { days: DAYS, metric: 'points', tz: UTC });
    expect(points.get('sam')!.days[1]).toBe(1.5);
    const count = computeWorkload([t], { days: DAYS, metric: 'count', tz: UTC });
    expect(count.get('alex')!.days[1]).toBe(0.5);
    // Each person still sees the whole task on their day.
    expect(count.get('alex')!.counts[1]).toBe(1);
  });

  it('ignores duplicate assignee ids', () => {
    const t = task({ assignee_ids: ['sam', 'sam'], due_at: day('2026-10-06'), estimate_min: 120 });
    expect(computeWorkload([t], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!.days[1]).toBe(120);
  });

  it('counts a task on every day it is active', () => {
    const t = task({ assignee_ids: ['sam'], start_at: day('2026-10-08'), due_at: day('2026-10-12') });
    const sam = computeWorkload([t], { days: DAYS, metric: 'count', tz: UTC }).get('sam')!;
    expect(sam.days.slice(3, 8)).toEqual([1, 1, 0, 0, 1]);
  });

  it('spreads points the same way as estimates', () => {
    const t = task({ assignee_ids: ['sam'], start_at: day('2026-10-05'), due_at: day('2026-10-06'), points: 5 });
    const sam = computeWorkload([t], { days: DAYS, metric: 'points', tz: UTC }).get('sam')!;
    expect(sam.days.slice(0, 3)).toEqual([2.5, 2.5, 0]);
  });

  it('collects tasks without assignees under Unassigned', () => {
    const t = task({ due_at: day('2026-10-07'), estimate_min: 60 });
    const loads = computeWorkload([t], { days: DAYS, metric: 'estimate', tz: UTC });
    expect(loads.get(UNASSIGNED)!.days[2]).toBe(60);
  });

  it('lists tasks without dates as unscheduled, with their share', () => {
    const a = task({ assignee_ids: ['sam'], estimate_min: 120 });
    const b = task({ assignee_ids: ['sam', 'alex'], estimate_min: 60 });
    const sam = computeWorkload([a, b], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!;
    expect(sam.unscheduled.map((u) => u.task.id)).toEqual([a.id, b.id]);
    expect(sam.unscheduledTotal).toBe(150);
    expect(sam.total).toBe(0);
    expect(hasWork(sam)).toBe(true);
  });

  it('counts only the part of a long task inside the span', () => {
    // Four working weeks (20 days) of 40 hours: 2 hours a day, and the span sees 10 of those days.
    const t = task({ assignee_ids: ['sam'], start_at: day('2026-09-28'), due_at: day('2026-10-23'), estimate_min: 2400 });
    const sam = computeWorkload([t], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!;
    expect(sam.days[0]).toBe(120);
    expect(sam.days[13]).toBe(0);
    expect(sam.total).toBe(1200);
    expect(sam.allocations[0]).toMatchObject({ first: 0, last: 13 });
  });

  it('leaves out tasks entirely outside the span', () => {
    const before = task({ assignee_ids: ['sam'], due_at: day('2026-10-02'), estimate_min: 60 });
    const after = task({ assignee_ids: ['sam'], due_at: day('2026-10-19'), estimate_min: 60 });
    expect(computeWorkload([before, after], { days: DAYS, metric: 'estimate', tz: UTC }).has('sam')).toBe(false);
  });

  it('leaves out weekday work seen only through a weekend', () => {
    // Thursday to Monday, viewed through a span that only shows the Saturday and Sunday.
    const t = task({ assignee_ids: ['sam'], start_at: day('2026-10-08'), due_at: day('2026-10-12'), estimate_min: 180 });
    const loads = computeWorkload([t], { days: ['2026-10-10', '2026-10-11'], metric: 'estimate', tz: UTC });
    expect(loads.has('sam')).toBe(false);
  });

  it('places timed tasks on the viewer-zone day', () => {
    const t = task({ assignee_ids: ['sam'], due_at: '2026-10-06T02:00:00.000Z', due_all_day: false, estimate_min: 60 });
    const la = computeWorkload([t], { days: DAYS, metric: 'estimate', tz: 'America/Los_Angeles' }).get('sam')!;
    const tokyo = computeWorkload([t], { days: DAYS, metric: 'estimate', tz: 'Asia/Tokyo' }).get('sam')!;
    expect(la.days.slice(0, 2)).toEqual([60, 0]);
    expect(tokyo.days.slice(0, 2)).toEqual([0, 60]);
  });

  it('re-reads a task when the viewer zone changes', () => {
    // The same row object, measured twice: a per-row cache must not keep the first zone's answer.
    const t = task({ assignee_ids: ['sam'], due_at: '2026-10-06T02:00:00.000Z', due_all_day: false, estimate_min: 60 });
    expect(computeWorkload([t], { days: DAYS, metric: 'estimate', tz: 'America/Los_Angeles' }).get('sam')!.days.slice(0, 2)).toEqual([60, 0]);
    expect(computeWorkload([t], { days: DAYS, metric: 'estimate', tz: 'Asia/Tokyo' }).get('sam')!.days.slice(0, 2)).toEqual([0, 60]);
    expect(computeWorkload([t], { days: DAYS, metric: 'estimate', tz: 'America/Los_Angeles' }).get('sam')!.days.slice(0, 2)).toEqual([60, 0]);
  });

  it('sees an edit to a task it has measured before', () => {
    const t = task({ assignee_ids: ['sam'], due_at: day('2026-10-06'), estimate_min: 60 });
    expect(computeWorkload([t], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!.days[1]).toBe(60);
    // Edits replace the row object, as the optimistic cache does.
    const moved = { ...t, due_at: day('2026-10-08') };
    const sam = computeWorkload([moved], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!;
    expect(sam.days[1]).toBe(0);
    expect(sam.days[3]).toBe(60);
  });

  it('measures across a span that starts on a Sunday', () => {
    // A Sunday week start: the weekend is split across both ends of the week.
    const days = spanDays('2026-10-04', 'week');
    const t = task({ assignee_ids: ['sam'], start_at: day('2026-10-02'), due_at: day('2026-10-12'), estimate_min: 420 });
    const sam = computeWorkload([t], { days, metric: 'estimate', tz: UTC }).get('sam')!;
    // Seven working days (Fri 2nd to Mon 12th), an hour each; the span sees Mon 5th to Fri 9th.
    expect(sam.days).toEqual([0, 60, 60, 60, 60, 60, 0]);
    expect(sam.total).toBe(300);
  });

  it('keeps all-day tasks on their calendar day whatever the zone', () => {
    const t = task({ assignee_ids: ['sam'], due_at: day('2026-10-06'), estimate_min: 60 });
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
      expect(computeWorkload([t], { days: DAYS, metric: 'estimate', tz }).get('sam')!.days[1]).toBe(60);
    }
  });

  it('adds up several tasks on the same day', () => {
    const a = task({ assignee_ids: ['sam'], due_at: day('2026-10-06'), estimate_min: 300 });
    const b = task({ assignee_ids: ['sam'], due_at: day('2026-10-06'), estimate_min: 240 });
    const c = task({ assignee_ids: ['sam'], due_at: day('2026-10-06') });
    const sam = computeWorkload([a, b, c], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!;
    expect(sam.days[1]).toBe(540);
    expect(sam.counts[1]).toBe(3);
  });

  it('returns nothing for an empty span', () => {
    expect(computeWorkload([task({ assignee_ids: ['sam'] })], { days: [], metric: 'count', tz: UTC }).size).toBe(0);
  });

  it('stays fast with ten thousand tasks', () => {
    const people = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const many: TaskRow[] = [];
    for (let i = 0; i < 10_000; i++) {
      const d = 1 + (i % 28);
      many.push(
        task({
          assignee_ids: [people[i % 8]!, ...(i % 3 === 0 ? [people[(i + 1) % 8]!] : [])],
          start_at: i % 4 === 0 ? null : day(`2026-10-${String(d).padStart(2, '0')}`),
          due_at: i % 10 === 0 ? null : day(`2026-${d > 20 ? '11' : '10'}-${String(Math.min(28, d + 3)).padStart(2, '0')}`),
          due_all_day: i % 2 === 0,
          estimate_min: 30 + (i % 5) * 60,
        }),
      );
    }
    const days = spanDays('2026-10-05', 'month');
    const t0 = performance.now();
    const loads = computeWorkload(many, { days, metric: 'estimate', tz: 'Europe/Berlin' });
    expect(performance.now() - t0).toBeLessThan(500);
    expect(loads.size).toBe(8);
    // After one edit only the edited row is new: the recompute every keystroke pays stays small.
    many[5000] = { ...many[5000]!, estimate_min: 999 };
    const t1 = performance.now();
    computeWorkload(many, { days, metric: 'estimate', tz: 'Europe/Berlin' });
    expect(performance.now() - t1).toBeLessThan(100);
  });
});

describe('tasksOnDay', () => {
  it('lists the tasks active on a day with their share', () => {
    const a = task({ assignee_ids: ['sam'], start_at: day('2026-10-09'), due_at: day('2026-10-12'), estimate_min: 240 });
    const b = task({ assignee_ids: ['sam'], due_at: day('2026-10-12'), estimate_min: 60 });
    const sam = computeWorkload([a, b], { days: DAYS, metric: 'estimate', tz: UTC }).get('sam')!;
    expect(tasksOnDay(sam, 4, DAYS[4]!)).toEqual([{ task: a, amount: 120 }]);
    expect(tasksOnDay(sam, 5, DAYS[5]!)).toEqual([]);
    expect(tasksOnDay(sam, 7, DAYS[7]!)).toEqual([
      { task: a, amount: 120 },
      { task: b, amount: 60 },
    ]);
    expect(tasksOnDay(undefined, 0, DAYS[0]!)).toEqual([]);
  });

  it('includes weekend-only tasks on the weekend', () => {
    const t = task({ assignee_ids: ['sam'], due_at: day('2026-10-10'), points: 1 });
    const sam = computeWorkload([t], { days: DAYS, metric: 'points', tz: UTC }).get('sam')!;
    expect(tasksOnDay(sam, 5, DAYS[5]!)).toEqual([{ task: t, amount: 1 }]);
  });
});

describe('capacity', () => {
  const capacity = { '1': 480, '2': 480, '3': 240, '4': 480, '5': 360, '6': 0, '7': 0 };

  it('reads minutes per ISO weekday', () => {
    expect(minutesOn(capacity, '2026-10-07')).toBe(240); // Wednesday
    expect(minutesOn(capacity, '2026-10-10')).toBe(0); // Saturday
    expect(minutesOn(null, '2026-10-05')).toBe(480); // the default
    expect(minutesOn(null, '2026-10-11')).toBe(0);
    expect(minutesOn({ '1': 480 }, '2026-10-06')).toBe(0); // a missing day is a day off
    expect(minutesOn({ '1': -5 }, '2026-10-05')).toBe(0);
  });

  it('reads weekdays and weeks', () => {
    expect(minutesOnWeekday(capacity, 5)).toBe(360);
    expect(minutesOnWeekday({ '3': '120' as unknown as number }, 3)).toBe(120);
    expect(weeklyMinutes(capacity)).toBe(2040);
    expect(weeklyMinutes(null)).toBe(2400);
  });

  it('orders weekdays from the viewer week start', () => {
    expect(weekdayOrder(1)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(weekdayOrder(7)).toEqual([7, 1, 2, 3, 4, 5, 6]);
    expect(weekdayOrder(6)).toEqual([6, 7, 1, 2, 3, 4, 5]);
  });

  it('parses typed hours', () => {
    expect(parseHours('8')).toBe(480);
    expect(parseHours(' 7.5 ')).toBe(450);
    expect(parseHours('7,5')).toBe(450);
    expect(parseHours('7h30m')).toBe(450);
    expect(parseHours('7h 30m')).toBe(450);
    expect(parseHours('45m')).toBe(45);
    expect(parseHours('')).toBe(0);
    expect(parseHours('0')).toBe(0);
    expect(parseHours('25')).toBeNull();
    expect(parseHours('-1')).toBeNull();
    expect(parseHours('lots')).toBeNull();
    expect(formatHours(480)).toBe('8');
    expect(formatHours(450)).toBe('7.5');
    expect(formatHours(20)).toBe('0.33');
    expect(formatHours(0)).toBe('0');
  });

  it('reads stored preferences defensively', () => {
    expect(parsePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('nonsense')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs({ points: 5 })).toEqual({ points: 5, count: 3 });
    expect(parsePrefs({ points: -1, count: Number.NaN })).toEqual(DEFAULT_PREFS);
    expect(parsePrefs({ points: 1.5, count: 8 })).toEqual({ points: 1.5, count: 8 });
  });

  it('converts to the metric, keeping days off off', () => {
    expect(dayCapacity('estimate', capacity, '2026-10-09', DEFAULT_PREFS)).toBe(360);
    expect(dayCapacity('points', capacity, '2026-10-09', DEFAULT_PREFS)).toBe(2);
    expect(dayCapacity('count', capacity, '2026-10-09', { points: 2, count: 5 })).toBe(5);
    expect(dayCapacity('points', capacity, '2026-10-10', DEFAULT_PREFS)).toBe(0);
  });

  it('grades utilisation', () => {
    expect(loadLevel(0, 480)).toBe('empty');
    expect(loadLevel(300, 480)).toBe('ok');
    expect(loadLevel(384, 480)).toBe('warn'); // exactly 80%
    expect(loadLevel(480, 480)).toBe('warn'); // exactly full
    expect(loadLevel(160 * 3, 480)).toBe('warn');
    expect(loadLevel(481, 480)).toBe('over');
    expect(loadLevel(60, 0)).toBe('over'); // work on a day off
    // Float noise from splitting must not tip a full day over.
    expect(loadLevel((480 / 7) * 7, 480)).toBe('warn');
  });

  it('sizes bars', () => {
    expect(fillRatio(0, 480)).toBe(0);
    expect(fillRatio(240, 480)).toBe(0.5);
    expect(fillRatio(960, 480)).toBe(1);
    expect(fillRatio(60, 0)).toBe(1);
  });
});

describe('formatting', () => {
  it('formats compact amounts', () => {
    expect(formatAmount(0, 'estimate')).toBe('0h');
    expect(formatAmount(45, 'estimate')).toBe('45m');
    expect(formatAmount(0.4, 'estimate')).toBe('1m');
    expect(formatAmount(360, 'estimate')).toBe('6h');
    expect(formatAmount(390, 'estimate')).toBe('6.5h');
    expect(formatAmount(480 / 3, 'estimate')).toBe('2.7h');
    expect(formatAmount(2.5, 'points')).toBe('2.5');
    expect(formatAmount(1 / 3, 'count')).toBe('0.3');
    expect(formatAmount(3, 'count')).toBe('3');
  });

  it('spells amounts out', () => {
    expect(describeAmount(60, 'estimate')).toBe('1 hour');
    expect(describeAmount(390, 'estimate')).toBe('6.5 hours');
    expect(describeAmount(30, 'estimate')).toBe('30 minutes');
    expect(describeAmount(0, 'estimate')).toBe('0 hours');
    expect(describeAmount(1, 'points')).toBe('1 point');
    expect(describeAmount(2.5, 'points')).toBe('2.5 points');
    expect(describeAmount(1, 'count')).toBe('1 task');
    expect(describeAmount(0.5, 'count')).toBe('0.5 tasks');
  });

  it('describes cells for screen readers', () => {
    const base = { name: 'Sam', date: 'Mon, Oct 5', metric: 'estimate' as const, unassigned: false };
    expect(describeCell({ ...base, load: 360, capacity: 480, count: 2 })).toBe('Sam, Mon, Oct 5: 6 hours of 8 hours (75%), 2 tasks');
    expect(describeCell({ ...base, load: 0, capacity: 480, count: 0 })).toBe('Sam, Mon, Oct 5: no work, 8 hours free');
    expect(describeCell({ ...base, load: 0, capacity: 0, count: 0 })).toBe('Sam, Mon, Oct 5: day off');
    expect(describeCell({ ...base, load: 60, capacity: 0, count: 1 })).toBe('Sam, Mon, Oct 5: 1 hour on a day off, 1 task');
    expect(describeCell({ ...base, name: 'Unassigned', unassigned: true, load: 90, capacity: 0, count: 1 })).toBe('Unassigned, Mon, Oct 5: 1.5 hours, 1 task');
    expect(describeCell({ ...base, metric: 'count', name: 'Unassigned', unassigned: true, load: 2, capacity: 0, count: 2 })).toBe('Unassigned, Mon, Oct 5: 2 tasks');
    // Counting tasks does not repeat the count, unless a shared task makes the share differ.
    expect(describeCell({ ...base, metric: 'count', load: 2, capacity: 3, count: 2 })).toBe('Sam, Mon, Oct 5: 2 tasks of 3 tasks (67%)');
    expect(describeCell({ ...base, metric: 'count', load: 1.5, capacity: 3, count: 2 })).toBe('Sam, Mon, Oct 5: 1.5 tasks of 3 tasks (50%), 2 tasks');
    expect(describeCell({ ...base, metric: 'points', load: 1, capacity: 0, count: 1 })).toBe('Sam, Mon, Oct 5: 1 point on a day off, 1 task');
  });

  it('formats percentages', () => {
    expect(formatPercent(360, 480)).toBe('75%');
    expect(formatPercent(60, 0)).toBe('');
  });
});

describe('reassignPatch', () => {
  it('moves a task from one person to another', () => {
    expect(reassignPatch('sam', 'alex')).toEqual({ assignee_ids_add: ['alex'], assignee_ids_remove: ['sam'] });
  });

  it('assigns unassigned work without removing anyone', () => {
    expect(reassignPatch(UNASSIGNED, 'alex')).toEqual({ assignee_ids_add: ['alex'] });
  });

  it('takes the task off the person when they are unticked', () => {
    expect(reassignPatch('sam', null)).toEqual({ assignee_ids_remove: ['sam'] });
    expect(reassignPatch(UNASSIGNED, null)).toBeNull();
  });

  it('does nothing when the person stays the same', () => {
    expect(reassignPatch('sam', 'sam')).toBeNull();
  });
});
