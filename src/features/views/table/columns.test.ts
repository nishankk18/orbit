import { describe, expect, it } from 'vitest';

import { BUILTIN_FIELDS, customFieldDef, type FieldDef } from '../../../engine/fields';
import type { ColumnSetting } from '../../../lib/types';
import { context, field, task } from '../../../test/fixtures';
import {
  alignsRight,
  calcFor,
  clampWidth,
  columnOffsets,
  defaultCalc,
  defaultColumnSettings,
  formatCalc,
  hideColumn,
  isNumericField,
  moveColumn,
  NAME_ID,
  NAME_MIN_WIDTH,
  NAME_WIDTH,
  nameWidth,
  resolveColumns,
  revealScrollLeft,
  setColumnWidth,
  shiftColumn,
  showColumn,
  summarize,
  widthVar,
} from './columns';

const builtin = (id: string) => BUILTIN_FIELDS.get(id)!;
const budget = customFieldDef(field({ id: 'budget', type: 'currency', name: 'Budget', config: { currency: 'USD' } }));
const done = customFieldDef(field({ id: 'done', type: 'progress', name: 'Done' }));
const notes = customFieldDef(field({ id: 'notes', type: 'text', name: 'Notes' }));
const scope: FieldDef[] = [...BUILTIN_FIELDS.values(), budget, done, notes];
const lookup = (id: string) => scope.find((f) => f.id === id);
const ids = (s: ColumnSetting[]) => s.map((c) => c.field);

describe('default columns', () => {
  it('shows the everyday built-ins, then every custom field in scope', () => {
    expect(ids(defaultColumnSettings(scope))).toEqual(['status', 'assignees', 'due_at', 'priority', 'tags', 'budget', 'done', 'notes']);
  });

  it('skips built-ins the scope does not have', () => {
    expect(ids(defaultColumnSettings([builtin('status'), notes]))).toEqual(['status', 'notes']);
  });
});

describe('resolveColumns', () => {
  it('skips hidden, unknown, duplicate and Name settings, and clamps widths', () => {
    const cols = resolveColumns(
      [{ field: NAME_ID, width: 400 }, { field: 'status', width: 20 }, { field: 'gone' }, { field: 'priority', hidden: true }, { field: 'budget', width: 9000 }, { field: 'status' }],
      lookup,
      () => 150,
    );
    expect(cols.map((c) => [c.field.id, c.width])).toEqual([
      ['status', 80],
      ['budget', 600],
    ]);
  });

  it('falls back to the default width', () => {
    expect(resolveColumns([{ field: 'notes' }], lookup, (f) => (f.id === 'notes' ? 222 : 1))[0]!.width).toBe(222);
  });
});

describe('widths', () => {
  it('clamps', () => {
    expect(clampWidth(10)).toBe(80);
    expect(clampWidth(700)).toBe(600);
    expect(clampWidth(123.6)).toBe(124);
    expect(clampWidth(100, NAME_MIN_WIDTH)).toBe(NAME_MIN_WIDTH);
  });

  it('reads the Name width from its title setting', () => {
    expect(nameWidth([])).toBe(NAME_WIDTH);
    expect(nameWidth([{ field: NAME_ID, width: 420 }])).toBe(420);
    expect(nameWidth([{ field: NAME_ID, width: 20 }])).toBe(NAME_MIN_WIDTH);
  });

  it('sets, resets, and adds a Name setting when there is none', () => {
    const base: ColumnSetting[] = [{ field: 'status', hidden: true }, { field: 'budget', width: 200 }];
    expect(setColumnWidth(base, 'budget', 260)).toEqual([{ field: 'status', hidden: true }, { field: 'budget', width: 260 }]);
    expect(setColumnWidth(base, 'budget', null)).toEqual([{ field: 'status', hidden: true }, { field: 'budget' }]);
    expect(setColumnWidth(base, 'status', 5)).toEqual([{ field: 'status', width: 80, hidden: true }, { field: 'budget', width: 200 }]);
    expect(setColumnWidth(base, NAME_ID, 100)).toEqual([...base, { field: NAME_ID, width: NAME_MIN_WIDTH }]);
    expect(setColumnWidth(base, NAME_ID, null)).toEqual(base);
  });

  it('makes CSS-safe variable names', () => {
    expect(widthVar('due_at')).toBe('--w-due_at');
    expect(widthVar('3f2a-b9:x')).toBe('--w-3f2a-b9_x');
  });
});

describe('show, hide and move', () => {
  const base: ColumnSetting[] = [{ field: 'status' }, { field: 'priority', width: 120, hidden: true }, { field: 'budget' }, { field: 'notes' }];

  it('hides in place, keeping the width', () => {
    expect(hideColumn(base, 'status')[0]).toEqual({ field: 'status', hidden: true });
    expect(hideColumn(base, 'budget')).toHaveLength(4);
  });

  it('shows a field at the end, unhiding it if it was hidden', () => {
    expect(showColumn(base, 'priority')).toEqual([{ field: 'status' }, { field: 'budget' }, { field: 'notes' }, { field: 'priority', width: 120 }]);
    expect(ids(showColumn(base, 'tags'))).toEqual(['status', 'priority', 'budget', 'notes', 'tags']);
  });

  it('moves to either edge of a target', () => {
    expect(ids(moveColumn(base, 'notes', 'status', 'left'))).toEqual(['notes', 'status', 'priority', 'budget']);
    expect(ids(moveColumn(base, 'status', 'budget', 'right'))).toEqual(['priority', 'budget', 'status', 'notes']);
    expect(ids(moveColumn(base, 'status', 'status', 'right'))).toEqual(ids(base));
    expect(ids(moveColumn(base, 'missing', 'status', 'left'))).toEqual(ids(base));
  });

  it('shifts past hidden columns to the neighbouring visible one', () => {
    const visible = ['status', 'budget', 'notes'];
    expect(ids(shiftColumn(base, visible, 'budget', -1))).toEqual(['budget', 'status', 'priority', 'notes']);
    expect(ids(shiftColumn(base, visible, 'status', 1))).toEqual(['priority', 'budget', 'status', 'notes']);
    expect(ids(shiftColumn(base, visible, 'notes', 1))).toEqual(ids(base));
  });
});

describe('horizontal layout', () => {
  it('accumulates offsets', () => {
    expect(columnOffsets([100, 50, 25])).toEqual([0, 100, 150, 175]);
    expect(columnOffsets([])).toEqual([0]);
  });

  it('scrolls a column out from under the sticky Name column, or into view on the right', () => {
    // viewport 800, sticky 300: content x in [scrollLeft+300, scrollLeft+800) is visible.
    expect(revealScrollLeft(400, 500, 0, 800, 300)).toBeNull();
    expect(revealScrollLeft(350, 500, 100, 800, 300)).toBe(50);
    expect(revealScrollLeft(900, 1000, 0, 800, 300)).toBe(200);
    expect(revealScrollLeft(900, 1600, 0, 800, 300)).toBe(600);
    expect(revealScrollLeft(100, 200, 0, 800, 300)).toBe(0);
  });
});

describe('footer calculations', () => {
  const ctx = context();
  it('knows which fields are numeric', () => {
    expect(isNumericField(builtin('estimate'))).toBe(true);
    expect(isNumericField(builtin('points'))).toBe(true);
    expect(isNumericField(builtin('number'))).toBe(false);
    expect(isNumericField(budget)).toBe(true);
    expect(isNumericField(notes)).toBe(false);
  });

  it('right-aligns footers under right-aligned numbers only', () => {
    const count = customFieldDef(field({ id: 'count', type: 'number', name: 'Count' }));
    const double = customFieldDef(field({ id: 'double', type: 'formula', name: 'Double', config: { expression: '{budget} * 2' } }));
    const label = customFieldDef(field({ id: 'label', type: 'formula', name: 'Label', config: { expression: '"x"', format: 'text' } }));
    expect([budget, count, double].map(alignsRight)).toEqual([true, true, true]);
    // The built-in Task ID shares the custom Number type's name.
    expect([builtin('estimate'), builtin('points'), builtin('number'), done, notes, label].map(alignsRight)).toEqual([false, false, false, false, false, false]);
  });

  it('averages percentages and sums amounts by default, and honours a valid preference', () => {
    expect(defaultCalc(budget)).toBe('sum');
    expect(defaultCalc(done)).toBe('avg');
    expect(defaultCalc(notes)).toBe('none');
    expect(calcFor(budget, { budget: 'max' })).toBe('max');
    expect(calcFor(budget, { budget: 'bogus' })).toBe('sum');
    expect(calcFor(notes, { notes: 'sum' })).toBe('none');
  });

  it('formats by field type', () => {
    expect(formatCalc(150, builtin('estimate'), 'sum')).toBe('2h 30m');
    expect(formatCalc(1234.5, budget, 'sum')).toMatch(/1,234\.50/);
    expect(formatCalc(3, budget, 'count')).toBe('3');
    expect(formatCalc(null, budget, 'sum')).toBe('');
    expect(formatCalc(5, budget, 'none')).toBe('');
  });

  it('summarizes rows per column', () => {
    const rows = [task({ estimate_min: 30, custom: { budget: 100, done: 50 } }), task({ estimate_min: 90, custom: { budget: 50, done: 100 } }), task({ custom: {} })];
    expect(summarize(rows, [builtin('estimate'), budget, done, notes], ['sum', 'count', 'avg', 'none'], ctx)).toEqual(['2h', '2', '75%', '']);
    expect(summarize([], [budget], ['sum'], ctx)).toEqual(['']);
  });
});
