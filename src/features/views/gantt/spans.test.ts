import { describe, expect, it } from 'vitest';

import { applyDrag, createPatch, durationText, shiftISO, spanPatch, spanText, taskProgress, taskSpan, undoLabel, type Span } from './spans';

const NY = 'America/New_York';
const allDay = (day: string) => `${day}T00:00:00.000Z`;
const dates = (start: string | null, due: string | null, startAllDay = true, dueAllDay = true) => ({ start_at: start, start_all_day: startAllDay, due_at: due, due_all_day: dueAllDay });

describe('taskSpan', () => {
  it('draws start → due as a range', () => {
    expect(taskSpan(dates(allDay('2026-10-05'), allDay('2026-10-09')), NY)).toEqual({ start: '2026-10-05', end: '2026-10-09', kind: 'range', startAt: undefined, endAt: undefined });
  });

  it('a due date alone is a milestone, a start alone a one-day bar, neither is nothing', () => {
    expect(taskSpan(dates(null, allDay('2026-10-09')), NY)).toMatchObject({ start: '2026-10-09', end: '2026-10-09', kind: 'milestone' });
    expect(taskSpan(dates(allDay('2026-10-05'), null), NY)).toMatchObject({ start: '2026-10-05', end: '2026-10-05', kind: 'start' });
    expect(taskSpan(dates(null, null), NY)).toBeNull();
  });

  it('reads timed dates in the viewer zone and keeps their instants', () => {
    // 02:00Z on the 9th is still the 8th in New York.
    const span = taskSpan(dates('2026-10-06T14:00:00.000Z', '2026-10-09T02:00:00.000Z', false, false), NY)!;
    expect(span).toMatchObject({ start: '2026-10-06', end: '2026-10-08', startAt: Date.parse('2026-10-06T14:00:00.000Z'), endAt: Date.parse('2026-10-09T02:00:00.000Z') });
  });

  it('orders a due date that falls before the start', () => {
    expect(taskSpan(dates(allDay('2026-10-09'), allDay('2026-10-05')), NY)).toMatchObject({ start: '2026-10-05', end: '2026-10-09', kind: 'range' });
  });
});

describe('applyDrag', () => {
  const range: Span = { start: '2026-10-05', end: '2026-10-09', kind: 'range' };

  it('moves both ends', () => {
    expect(applyDrag(range, 'move', 3)).toMatchObject({ start: '2026-10-08', end: '2026-10-12' });
    expect(applyDrag(range, 'move', 0)).toBe(range);
  });

  it('resizes one end without crossing the other', () => {
    expect(applyDrag(range, 'start', -2)).toMatchObject({ start: '2026-10-03', end: '2026-10-09' });
    expect(applyDrag(range, 'start', 10)).toMatchObject({ start: '2026-10-09', end: '2026-10-09' });
    expect(applyDrag(range, 'end', 2)).toMatchObject({ start: '2026-10-05', end: '2026-10-11' });
    expect(applyDrag(range, 'end', -10)).toMatchObject({ start: '2026-10-05', end: '2026-10-05' });
  });

  it('only moves a milestone', () => {
    const m: Span = { start: '2026-10-09', end: '2026-10-09', kind: 'milestone' };
    expect(applyDrag(m, 'end', 2)).toMatchObject({ start: '2026-10-11', end: '2026-10-11', kind: 'milestone' });
  });

  it('stretches a start-only bar into a range', () => {
    const s: Span = { start: '2026-10-05', end: '2026-10-05', kind: 'start' };
    expect(applyDrag(s, 'end', 3)).toMatchObject({ start: '2026-10-05', end: '2026-10-08', kind: 'range' });
    expect(applyDrag(s, 'start', -1)).toMatchObject({ start: '2026-10-04', end: '2026-10-05', kind: 'range' });
    expect(applyDrag(s, 'end', -3)).toMatchObject({ start: '2026-10-05', end: '2026-10-05', kind: 'start' });
  });

  it('shifts timed instants with their days', () => {
    const timed: Span = { ...range, startAt: 0, endAt: 1000 };
    expect(applyDrag(timed, 'end', 1)).toMatchObject({ startAt: 0, endAt: 1000 + 86_400_000 });
  });
});

describe('shiftISO', () => {
  it('keeps all-day dates at UTC midnight', () => {
    expect(shiftISO(allDay('2026-12-31'), true, 1, NY)).toBe(allDay('2027-01-01'));
  });

  it('keeps the wall-clock time of timed dates across a DST change', () => {
    // 9am in New York, before and after clocks spring forward on March 8.
    expect(shiftISO('2026-03-06T14:00:00.000Z', false, 3, NY)).toBe('2026-03-09T13:00:00.000Z');
  });

  it('does nothing for zero days', () => {
    expect(shiftISO('2026-03-06T14:00:07.000Z', false, 0, NY)).toBe('2026-03-06T14:00:07.000Z');
  });
});

describe('spanPatch', () => {
  it('writes only the dates that moved', () => {
    const task = dates(allDay('2026-10-05'), allDay('2026-10-09'));
    const from = taskSpan(task, NY)!;
    expect(spanPatch(task, from, applyDrag(from, 'move', 2), NY)).toEqual({ start_at: allDay('2026-10-07'), due_at: allDay('2026-10-11') });
    expect(spanPatch(task, from, applyDrag(from, 'end', 1), NY)).toEqual({ due_at: allDay('2026-10-10') });
    expect(spanPatch(task, from, applyDrag(from, 'start', -1), NY)).toEqual({ start_at: allDay('2026-10-04') });
    expect(spanPatch(task, from, from, NY)).toEqual({});
  });

  it('moves a milestone’s due date and keeps its time', () => {
    const task = dates(null, '2026-10-09T19:30:00.000Z', true, false);
    const from = taskSpan(task, NY)!;
    expect(spanPatch(task, from, applyDrag(from, 'move', -1), NY)).toEqual({ due_at: '2026-10-08T19:30:00.000Z' });
  });

  it('gives a stretched start-only task a due date of the same kind', () => {
    const task = dates('2026-10-05T13:00:00.000Z', null, false, true);
    const from = taskSpan(task, NY)!;
    expect(spanPatch(task, from, applyDrag(from, 'end', 2), NY)).toEqual({ due_at: '2026-10-07T13:00:00.000Z', due_all_day: false });
    expect(spanPatch(task, from, applyDrag(from, 'start', -1), NY)).toEqual({ start_at: '2026-10-04T13:00:00.000Z', due_at: '2026-10-05T13:00:00.000Z', due_all_day: false });
    expect(spanPatch(task, from, applyDrag(from, 'move', 1), NY)).toEqual({ start_at: '2026-10-06T13:00:00.000Z' });
  });

  it('repairs swapped dates when they are edited', () => {
    const task = dates(allDay('2026-10-09'), allDay('2026-10-05'));
    const from = taskSpan(task, NY)!;
    expect(spanPatch(task, from, applyDrag(from, 'move', 1), NY)).toEqual({ start_at: allDay('2026-10-06'), start_all_day: true, due_at: allDay('2026-10-10'), due_all_day: true });
  });
});

describe('labels and progress', () => {
  it('creates all-day ranges in either drag direction', () => {
    expect(createPatch('2026-10-09', '2026-10-05')).toEqual({ start_at: allDay('2026-10-05'), start_all_day: true, due_at: allDay('2026-10-09'), due_all_day: true });
  });

  it('describes spans', () => {
    expect(spanText({ start: '2026-10-05', end: '2026-10-09', kind: 'range' }, 2026)).toBe('Oct 5 – Oct 9');
    expect(spanText({ start: '2026-12-30', end: '2027-01-02', kind: 'range' }, 2026)).toBe('Dec 30 – Jan 2, 2027');
    expect(spanText({ start: '2026-10-09', end: '2026-10-09', kind: 'milestone' }, 2026)).toBe('Due Oct 9');
    expect(spanText({ start: '2026-10-05', end: '2026-10-05', kind: 'start' }, 2026)).toBe('Starts Oct 5');
    expect(durationText({ start: '2026-10-05', end: '2026-10-09', kind: 'range' })).toBe('5d');
    expect(durationText(null)).toBe('');
    expect(undoLabel({ start: '2026-10-05', end: '2026-10-05', kind: 'start' }, 'end')).toBe('Due date set');
  });

  it('measures progress by subtasks, then checklists, then status', () => {
    const t = { checklist_done: 1, checklist_total: 4, status_category: 'active' as const };
    expect(taskProgress(t, { done: 3, total: 4 })).toBe(0.75);
    expect(taskProgress(t, { done: 0, total: 0 })).toBe(0.25);
    expect(taskProgress({ checklist_done: 0, checklist_total: 0, status_category: 'done' })).toBe(1);
    expect(taskProgress({ checklist_done: 0, checklist_total: 0, status_category: 'todo' })).toBe(0);
  });
});
