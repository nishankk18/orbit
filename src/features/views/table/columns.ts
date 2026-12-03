/**
 * Column bookkeeping for the Table view: which fields show, in what order and how wide, the footer
 * calculations, and the horizontal layout maths. Pure, so resizing, reordering and hiding can be
 * tested without a DOM.
 */
import type { EngineContext } from '../../../engine/context';
import { formatNumber, type FieldDef } from '../../../engine/fields';
import { aggregate } from '../../../engine/pipeline';
import { formatMinutes } from '../../../lib/dates';
import type { ColumnSetting, TaskRow } from '../../../lib/types';

/** The Name column is stored as a `title` setting, so its width persists like any other. */
export const NAME_ID = 'title';
export const MIN_WIDTH = 80;
export const MAX_WIDTH = 600;
export const NAME_MIN_WIDTH = 160;
export const NAME_WIDTH = 300;
export const MOBILE_NAME_WIDTH = 180;
/** Past this many columns, only the ones in view are rendered. */
export const VIRTUALIZE_COLUMNS_AFTER = 24;

const DEFAULT_BUILTINS = ['status', 'assignees', 'due_at', 'priority', 'tags'];

export type Column = { field: FieldDef; width: number };

export function clampWidth(width: number, min = MIN_WIDTH): number {
  return Math.round(Math.min(MAX_WIDTH, Math.max(min, width)));
}

/** A CSS custom property per column, so a live resize repaints without re-rendering any rows. */
export function widthVar(fieldId: string): string {
  return `--w-${fieldId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/** What a table shows before anyone configures it: the everyday built-ins, then every custom field in scope. */
export function defaultColumnSettings(fields: readonly FieldDef[]): ColumnSetting[] {
  const ids = new Set(fields.map((f) => f.id));
  return [...DEFAULT_BUILTINS.filter((id) => ids.has(id)), ...fields.filter((f) => !f.builtin).map((f) => f.id)].map((field) => ({ field }));
}

/** Visible columns in order. Unknown fields (deleted, or out of scope) and duplicates are skipped. */
export function resolveColumns(settings: readonly ColumnSetting[], lookup: (id: string) => FieldDef | null | undefined, defaultWidth: (f: FieldDef) => number): Column[] {
  const seen = new Set<string>();
  const out: Column[] = [];
  for (const s of settings) {
    if (s.hidden || s.field === NAME_ID || seen.has(s.field)) continue;
    seen.add(s.field);
    const field = lookup(s.field);
    if (!field) continue;
    out.push({ field, width: clampWidth(s.width ?? defaultWidth(field)) });
  }
  return out;
}

export function nameWidth(settings: readonly ColumnSetting[]): number {
  const width = settings.find((s) => s.field === NAME_ID)?.width;
  return width ? clampWidth(width, NAME_MIN_WIDTH) : NAME_WIDTH;
}

function setting(field: string, width: number | undefined, hidden: boolean | undefined): ColumnSetting {
  return { field, ...(width ? { width } : {}), ...(hidden ? { hidden: true } : {}) };
}

/** Set (or with `null`, reset) a column's width. */
export function setColumnWidth(settings: readonly ColumnSetting[], id: string, width: number | null): ColumnSetting[] {
  const min = id === NAME_ID ? NAME_MIN_WIDTH : MIN_WIDTH;
  const next = width === null ? undefined : clampWidth(width, min);
  let found = false;
  const out = settings.map((s) => {
    if (s.field !== id) return s;
    found = true;
    return setting(s.field, next, s.hidden);
  });
  if (!found && next) out.push({ field: id, width: next });
  return out;
}

export function hideColumn(settings: readonly ColumnSetting[], id: string): ColumnSetting[] {
  return settings.map((s) => (s.field === id ? setting(s.field, s.width, true) : s));
}

/** Show a field as the last column (it was added from the trailing "+", so that is where it should appear). */
export function showColumn(settings: readonly ColumnSetting[], id: string): ColumnSetting[] {
  const existing = settings.find((s) => s.field === id);
  return [...settings.filter((s) => s.field !== id), setting(id, existing?.width, false)];
}

/** Drop `id` on the left or right edge of `targetId`. */
export function moveColumn(settings: readonly ColumnSetting[], id: string, targetId: string, edge: 'left' | 'right'): ColumnSetting[] {
  if (id === targetId) return [...settings];
  const moving = settings.find((s) => s.field === id);
  const rest = settings.filter((s) => s.field !== id);
  const at = rest.findIndex((s) => s.field === targetId);
  if (!moving || at < 0) return [...settings];
  rest.splice(edge === 'left' ? at : at + 1, 0, moving);
  return rest;
}

/** Keyboard reordering: swap places with the neighbouring visible column. */
export function shiftColumn(settings: readonly ColumnSetting[], visibleIds: readonly string[], id: string, delta: -1 | 1): ColumnSetting[] {
  const i = visibleIds.indexOf(id);
  const target = i < 0 ? undefined : visibleIds[i + delta];
  if (!target) return [...settings];
  return moveColumn(settings, id, target, delta < 0 ? 'left' : 'right');
}

// ---------------------------------------------------------------------------------------------
// Horizontal layout
// ---------------------------------------------------------------------------------------------

/** Running offsets: `offsets[i]` is where column i starts, `offsets[n]` the total width. */
export function columnOffsets(widths: readonly number[]): number[] {
  const out = [0];
  for (const w of widths) out.push(out[out.length - 1]! + w);
  return out;
}

/**
 * The scrollLeft that brings [start, end) into view past the sticky Name column, or null when it
 * is already visible. A column wider than the free space is aligned to its start.
 */
export function revealScrollLeft(start: number, end: number, scrollLeft: number, viewport: number, sticky: number): number | null {
  const free = viewport - sticky;
  if (start < scrollLeft + sticky) return Math.max(0, start - sticky);
  if (end > scrollLeft + viewport) return end - start >= free ? Math.max(0, start - sticky) : end - viewport;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Footer calculations
// ---------------------------------------------------------------------------------------------

export type Calc = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'none';

export const CALCS: { id: Calc; label: string; short: string }[] = [
  { id: 'sum', label: 'Sum', short: 'Sum' },
  { id: 'avg', label: 'Average', short: 'Avg' },
  { id: 'min', label: 'Minimum', short: 'Min' },
  { id: 'max', label: 'Maximum', short: 'Max' },
  { id: 'count', label: 'Count (filled)', short: 'Count' },
  { id: 'none', label: 'None', short: '' },
];

const isCalc = (v: unknown): v is Calc => typeof v === 'string' && CALCS.some((c) => c.id === v);

export function isNumericField(field: FieldDef): boolean {
  return field.kind === 'number' && !!field.numeric;
}

/** Cells that right-align their number (amounts, percentages, numeric formulas), so their footer lines up with them. */
export function alignsRight(field: FieldDef): boolean {
  if (!field.custom) return false;
  if (field.type === 'formula' || field.type === 'rollup') return field.kind === 'number';
  return field.type === 'number' || field.type === 'currency' || field.type === 'percent';
}

export function defaultCalc(field: FieldDef): Calc {
  if (!isNumericField(field)) return 'none';
  // Summing percentages or star ratings is meaningless; their natural total is the mean.
  return field.type === 'percent' || field.type === 'progress' || field.type === 'rating' ? 'avg' : 'sum';
}

export function calcFor(field: FieldDef, prefs: Readonly<Record<string, string>>): Calc {
  if (!isNumericField(field)) return 'none';
  const pref = prefs[field.id];
  return isCalc(pref) ? pref : defaultCalc(field);
}

export function formatCalc(value: number | null, field: FieldDef, calc: Calc): string {
  if (value === null || calc === 'none' || !Number.isFinite(value)) return '';
  if (calc === 'count') return value.toLocaleString();
  if (field.type === 'estimate' || field.type === 'time_tracked') return formatMinutes(Math.round(value));
  if (field.custom) return formatNumber(value, field.custom);
  return (Math.round(value * 100) / 100).toLocaleString();
}

/** Formatted footer values, one per column ('' where there is nothing to show). */
export function summarize(tasks: readonly TaskRow[], fields: readonly FieldDef[], calcs: readonly Calc[], ctx: EngineContext): string[] {
  return fields.map((f, i) => {
    const calc = calcs[i] ?? 'none';
    return calc === 'none' ? '' : formatCalc(aggregate(tasks, f, ctx, calc), f, calc);
  });
}
