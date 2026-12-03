/**
 * CSV import and export as pure functions: reading spreadsheet cells as task properties (dates in
 * the formats people actually type, priorities, people, statuses, tags, custom field values) and
 * turning tasks back into rows. No React, no network, so every rule here is unit tested.
 */
import type { NewTask } from '../../data/mutations';
import type { EngineContext } from '../../engine/context';
import { BUILTIN_FIELDS, type FieldDef } from '../../engine/fields';
import { allDayISO, daysInMonth, formatMinutes, parseDuration, type DayKey } from '../../lib/dates';
import { compareRank } from '../../lib/rank';
import { PRIORITIES, type CustomField, type FieldType, type RichDoc, type TaskRow } from '../../lib/types';

// ---------------------------------------------------------------------------------------------
// Column mapping
// ---------------------------------------------------------------------------------------------

export type BuiltinTarget = 'title' | 'description' | 'status' | 'assignees' | 'due_at' | 'start_at' | 'priority' | 'tags' | 'estimate' | 'points';
export type ImportTarget = 'ignore' | BuiltinTarget | `field:${string}`;

export const BUILTIN_TARGETS: { id: BuiltinTarget; label: string }[] = [
  { id: 'title', label: 'Task name' },
  { id: 'description', label: 'Description' },
  { id: 'status', label: 'Status' },
  { id: 'assignees', label: 'Assignees' },
  { id: 'due_at', label: 'Due date' },
  { id: 'start_at', label: 'Start date' },
  { id: 'priority', label: 'Priority' },
  { id: 'tags', label: 'Tags' },
  { id: 'estimate', label: 'Time estimate' },
  { id: 'points', label: 'Sprint points' },
];

/** Custom field types a spreadsheet cell can fill. Computed and file fields cannot be imported. */
export const IMPORTABLE_FIELD_TYPES: ReadonlySet<FieldType> = new Set<FieldType>([
  'text',
  'long_text',
  'url',
  'email',
  'phone',
  'location',
  'number',
  'currency',
  'percent',
  'rating',
  'progress',
  'date',
  'dropdown',
  'labels',
  'people',
  'checkbox',
]);

const SYNONYMS: Record<BuiltinTarget, string[]> = {
  title: ['task name', 'task', 'name', 'title', 'task title', 'subject', 'summary', 'item', 'issue'],
  description: ['description', 'task description', 'notes', 'note', 'details', 'body', 'content'],
  status: ['status', 'state', 'stage', 'task status'],
  assignees: ['assignees', 'assignee', 'assigned to', 'assigned', 'owner', 'owners', 'responsible'],
  due_at: ['due date', 'due', 'due on', 'due at', 'deadline', 'end date', 'end'],
  start_at: ['start date', 'start', 'start on', 'start at', 'begin', 'begins'],
  priority: ['priority', 'prio', 'importance'],
  tags: ['tags', 'tag', 'labels', 'label'],
  estimate: ['time estimate', 'estimate', 'estimated time', 'time estimated', 'estimation'],
  points: ['sprint points', 'points', 'story points', 'sp', 'estimate points'],
};

export function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * A first guess at what each column holds, by header name. A custom field's exact name wins over a
 * synonym (a field called "Stage" is not the status); each target is used once, first column first.
 */
export function autoMap(headers: readonly string[], fields: readonly Pick<CustomField, 'id' | 'name' | 'type'>[]): ImportTarget[] {
  const used = new Set<ImportTarget>();
  const importable = fields.filter((f) => IMPORTABLE_FIELD_TYPES.has(f.type));
  const normalized = headers.map(normalizeHeader);
  const out: ImportTarget[] = normalized.map((h) => {
    const field = h ? importable.find((f) => !used.has(`field:${f.id}`) && normalizeHeader(f.name) === h) : undefined;
    if (!field) return 'ignore';
    used.add(`field:${field.id}`);
    return `field:${field.id}` as const;
  });
  return out.map((target, i) => {
    const h = normalized[i]!;
    if (target !== 'ignore' || !h) return target;
    const builtin = (Object.keys(SYNONYMS) as BuiltinTarget[]).find((t) => !used.has(t) && SYNONYMS[t].includes(h));
    if (!builtin) return 'ignore';
    used.add(builtin);
    return builtin;
  });
}

/** Point a column at a target, taking that target away from whichever column had it. */
export function assignTarget(mapping: readonly ImportTarget[], column: number, target: ImportTarget): ImportTarget[] {
  return mapping.map((t, i) => (i === column ? target : target !== 'ignore' && t === target ? 'ignore' : t));
}

/**
 * The mapping after the target list changes: choices that still make sense stay; columns that
 * pointed at a field the new list does not have (or at nothing) are guessed again.
 */
export function remapForFields(mapping: readonly ImportTarget[], headers: readonly string[], fields: readonly Pick<CustomField, 'id' | 'name' | 'type'>[]): ImportTarget[] {
  const auto = autoMap(headers, fields);
  const valid = new Set(fields.filter((f) => IMPORTABLE_FIELD_TYPES.has(f.type)).map((f) => `field:${f.id}`));
  const kept = mapping.map((t) => (t === 'ignore' || (t.startsWith('field:') && !valid.has(t)) ? null : t));
  const used = new Set(kept.filter(Boolean));
  return headers.map((_, i) => {
    const k = kept[i];
    if (k) return k;
    const guess = auto[i] ?? 'ignore';
    if (guess === 'ignore' || used.has(guess)) return 'ignore';
    used.add(guess);
    return guess;
  });
}

// ---------------------------------------------------------------------------------------------
// Cell parsers
// ---------------------------------------------------------------------------------------------

/** Spreadsheet apps run cells starting with these as formulas; exports neutralise them. */
const FORMULA_START = /^[=+\-@\t\r]/;

export function safeCell(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/** Undo safeCell on the way back in, so an exported file imports unchanged. */
export function unsafeCell(text: string): string {
  return /^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text;
}

/**
 * At most `max` characters, counted the way Postgres counts them (code points). Cutting by UTF-16
 * units could split an emoji and send half of it, which fails the whole batch the row is in.
 */
export function clipChars(text: string, max: number): string {
  if (text.length <= max) return text;
  return Array.from(text).slice(0, max).join('');
}

export function splitList(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(/[,;\n]/)) {
    const v = part.trim();
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}

export type DateOrder = 'mdy' | 'dmy';

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11,
  november: 11, dec: 12, december: 12,
};
const WEEKDAY_WORDS = /\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day|nesday|sday|urday)?\b\.?,?/gi;

function fullYear(y: number): number {
  if (y >= 100) return y;
  return y < 70 ? 2000 + y : 1900 + y;
}

function dayKey(y: number, m: number, d: number): DayKey | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m - 1)) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * The calendar day a cell names: ISO ("2026-10-12", with or without a time), numeric dates
 * ("10/12/2026", "12.10.2026", "10-12-26") and written ones ("Oct 12 2026", "12 October 2026",
 * "Mon, Oct 12, 2026"). Numeric dates are month-first unless `order` says otherwise or the
 * first number cannot be a month. A written date without a year takes `year`.
 */
export function parseDateCell(text: string, order: DateOrder = 'mdy', year = new Date().getUTCFullYear()): DayKey | null {
  let t = text.trim();
  if (!t) return null;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/.exec(t);
  if (iso) return dayKey(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  // A trailing time of day does not change the day.
  t = t.replace(/[T\s]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:am|pm)?\s*(?:z|utc|gmt|[+-]\d{2}:?\d{2})?$/i, '').trim();
  const numeric = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(t);
  if (numeric) {
    const a = Number(numeric[1]);
    const b = Number(numeric[3]);
    const y = fullYear(Number(numeric[4]));
    // Dotted dates (12.10.2026) are day-first almost everywhere they are written.
    const dayFirst = a > 12 || (b <= 12 && (order === 'dmy' || numeric[2] === '.'));
    return dayFirst ? dayKey(y, b, a) : dayKey(y, a, b);
  }
  const words = t
    .replace(WEEKDAY_WORDS, ' ')
    .replace(/(\d+)(st|nd|rd|th)\b/gi, '$1')
    .toLowerCase()
    .split(/[\s,/.-]+/)
    .filter(Boolean);
  const monthIndex = words.findIndex((w) => MONTHS[w] !== undefined);
  if (monthIndex < 0) return null;
  const m = MONTHS[words[monthIndex]!]!;
  const numbers = words.filter((w, i) => i !== monthIndex && /^\d+$/.test(w));
  if (numbers.length !== words.length - 1 || !numbers.length || numbers.length > 2) return null;
  let d: number;
  let y = year;
  if (numbers.length === 1) {
    d = Number(numbers[0]);
  } else {
    // "12 Oct 2026", "Oct 12 2026", "2026 Oct 12": the four-digit (or later) number is the year.
    const [first, second] = numbers.map(Number) as [number, number];
    if (numbers[0]!.length === 4 || first > 31) [y, d] = [first, second];
    else [d, y] = [first, fullYear(second)];
  }
  return dayKey(y, m, d);
}

/** Day-first if any numeric date in the column only makes sense that way. */
export function detectDateOrder(values: readonly string[]): DateOrder {
  for (const v of values) {
    const m = /^\s*(\d{1,2})[/-](\d{1,2})[/-]\d{2,4}/.exec(v);
    if (!m) continue;
    if (Number(m[1]) > 12 && Number(m[2]) <= 12) return 'dmy';
    if (Number(m[2]) > 12) return 'mdy';
  }
  return 'mdy';
}

/** 0 for "no priority", 1–4 for urgent → low, null when the cell cannot be read. */
export function parsePriority(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!t || t === 'none' || t === 'nopriority' || t === '0') return 0;
  if (/^p?[1-4]$/.test(t)) return Number(t.replace('p', ''));
  const words: Record<string, number> = {
    urgent: 1, critical: 1, highest: 1, blocker: 1, asap: 1,
    high: 2, important: 2,
    normal: 3, medium: 3, med: 3, moderate: 3, default: 3,
    low: 4, lowest: 4, minor: 4, trivial: 4,
  };
  return words[t] ?? null;
}

/** "1,234.50", "$1,234", "12,5", "45%", "(12)" → numbers; null when it is not one. */
export function parseNumber(text: string): number | null {
  let t = text.trim().replace(/[\s '’]/g, '');
  if (!t) return null;
  const currency = /^[$€£¥₹₩₽]|[$€£¥₹₩₽%]$|^(usd|eur|gbp|inr|cad|aud)|(usd|eur|gbp|inr|cad|aud)$/gi;
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1);
  }
  t = t.replace(currency, '');
  if (/^[-−]/.test(t)) {
    negative = !negative;
    t = t.slice(1).replace(currency, '');
  }
  if (!/^[\d.,]+$/.test(t) || !/\d/.test(t)) return null;
  const lastComma = t.lastIndexOf(',');
  const lastDot = t.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // Whichever separator comes last is the decimal point.
    t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (lastComma >= 0) {
    t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : /^\d+,\d+$/.test(t) ? t.replace(',', '.') : '';
  } else if ((t.match(/\./g) ?? []).length > 1) {
    t = /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : '';
  }
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const TRUE_WORDS = new Set(['yes', 'y', 'true', 't', '1', 'x', '✓', '✔', '☑', 'checked', 'done', 'on', 'complete', 'completed']);

export function parseBoolean(text: string): boolean {
  return TRUE_WORDS.has(text.trim().toLowerCase());
}

/** Minutes from "2h", "1h 30m", "90" (minutes), "1:30", "2 hours", "1.5 hrs", "3 days". */
export function parseEstimate(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const clock = /^(\d+):([0-5]\d)$/.exec(t);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const normalized = t
    .replace(/\b(hours?|hrs?)\b/g, 'h')
    .replace(/\b(minutes?|mins?)\b/g, 'm')
    .replace(/\b(days?)\b/g, 'd')
    .replace(/\band\b|,/g, ' ');
  const minutes = parseDuration(normalized);
  return minutes != null && minutes >= 0 ? minutes : null;
}

export type PersonLike = { id: string; display_name: string; email: string | null };

/** People by email or name ("Sam Lee", "sam@x.com", "Sam Lee <sam@x.com>", or a unique first name). */
export function matchPeople(text: string, people: readonly PersonLike[]): { ids: string[]; unknown: string[] } {
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const raw of splitList(text)) {
    const angle = /<([^>]+)>/.exec(raw);
    const token = (angle ? angle[1]! : raw).trim().toLowerCase();
    const name = (angle ? raw.slice(0, angle.index) : raw).trim().toLowerCase();
    let hit = people.find((p) => p.email?.toLowerCase() === token) ?? people.find((p) => p.display_name.toLowerCase() === name);
    if (!hit && name && !name.includes(' ')) {
      const firsts = people.filter((p) => p.display_name.toLowerCase().split(/\s+/)[0] === name);
      if (firsts.length === 1) hit = firsts[0];
    }
    if (hit) {
      if (!ids.includes(hit.id)) ids.push(hit.id);
    } else unknown.push(raw);
  }
  return { ids, unknown };
}

export function matchStatus(text: string, statuses: readonly { id: string; name: string }[]): string | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  return statuses.find((s) => s.name.trim().toLowerCase() === t)?.id ?? null;
}

/** Plain text as a document: one paragraph per line. */
export function textToDoc(text: string): RichDoc {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return {
    type: 'doc',
    content: lines.map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
  };
}

export type CellResult = { value?: unknown; warning?: string };

/** A cell as the value a custom field stores (the shapes update_tasks validates). */
export function convertFieldValue(field: CustomField, raw: string, ctx: { people: readonly PersonLike[]; order: DateOrder; year?: number }): CellResult {
  const text = raw.trim();
  if (!text) return {};
  const options = field.config.options ?? [];
  const bad = (what: string): CellResult => ({ warning: `“${clip(text)}” is not ${what} (${field.name})` });
  switch (field.type) {
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return { value: clipChars(text, FIELD_TEXT_MAX) };
    case 'long_text':
      return { value: clipChars(raw.replace(/\r\n?/g, '\n').trim(), FIELD_TEXT_MAX) };
    case 'location':
      return { value: { address: clipChars(text, 1000) } };
    case 'number':
    case 'currency':
    case 'percent': {
      const n = parseNumber(text);
      return n == null ? bad('a number') : { value: n };
    }
    case 'rating': {
      const max = field.config.max ?? 5;
      const stars = /^[★⭐*]+$/u.test(text) ? [...text].length : null;
      const n = stars ?? parseNumber(text);
      if (n == null) return bad('a rating');
      const r = Math.round(n);
      return r < 0 || r > max ? bad(`a rating from 0 to ${max}`) : { value: r };
    }
    case 'progress': {
      const n = parseNumber(text);
      return n == null || n < 0 || n > 100 ? bad('a percentage from 0 to 100') : { value: n };
    }
    case 'checkbox':
      return { value: parseBoolean(text) };
    case 'date': {
      const key = parseDateCell(text, ctx.order, ctx.year);
      return key ? { value: { at: allDayISO(key), allDay: true } } : bad('a date');
    }
    case 'dropdown': {
      const option = options.find((o) => o.label.trim().toLowerCase() === text.toLowerCase());
      return option ? { value: option.id } : { warning: `“${clip(text)}” is not an option of ${field.name}` };
    }
    case 'labels': {
      const ids: string[] = [];
      const missing: string[] = [];
      for (const label of splitList(text)) {
        const option = options.find((o) => o.label.trim().toLowerCase() === label.toLowerCase());
        if (option) ids.push(option.id);
        else missing.push(label);
      }
      return {
        value: ids.length ? ids : undefined,
        warning: missing.length ? `${missing.map((m) => `“${clip(m)}”`).join(', ')} ${missing.length === 1 ? 'is not a label' : 'are not labels'} of ${field.name}` : undefined,
      };
    }
    case 'people': {
      const { ids, unknown } = matchPeople(text, ctx.people);
      return {
        value: ids.length ? ids : undefined,
        warning: unknown.length ? `Nobody in the workspace matches ${unknown.map((u) => `“${clip(u)}”`).join(', ')} (${field.name})` : undefined,
      };
    }
    default:
      return {};
  }
}

function clip(text: string, max = 40): string {
  return text.length > max ? `${clipChars(text, max - 1)}…` : text;
}

// ---------------------------------------------------------------------------------------------
// Building the import
// ---------------------------------------------------------------------------------------------

export type ImportContext = {
  statuses: readonly { id: string; name: string }[];
  people: readonly PersonLike[];
  /** Custom fields that apply to the target list. */
  fields: readonly CustomField[];
  dateOrder: DateOrder;
  /** For written dates without a year. */
  year?: number;
};

export type ImportRow = {
  /** The spreadsheet row number (the header is row 1). */
  line: number;
  title: string;
  description?: RichDoc;
  description_text?: string;
  status_id?: string;
  assignee_ids: string[];
  due_at?: string;
  start_at?: string;
  priority?: number;
  tagNames: string[];
  estimate_min?: number;
  points?: number;
  custom: Record<string, unknown>;
};

export type ImportIssue = { line: number; message: string };
export type ImportPlan = { rows: ImportRow[]; skipped: ImportIssue[]; warnings: ImportIssue[] };

export const TITLE_MAX = 500;
const TAG_MAX = 40;
/** What update_tasks() accepts for a text field. */
const FIELD_TEXT_MAX = 10_000;
/** Descriptions feed the search index, which refuses very large documents. */
export const DESCRIPTION_MAX = 100_000;
/** estimate_min is an integer column; anything near its limit is a typo anyway (100,000 hours). */
export const ESTIMATE_MAX_MIN = 6_000_000;

/** Turn data rows (header excluded) into tasks to create, with what was skipped and why. */
export function planImport(data: readonly (readonly string[])[], mapping: readonly ImportTarget[], ctx: ImportContext): ImportPlan {
  const rows: ImportRow[] = [];
  const skipped: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const fieldsById = new Map(ctx.fields.map((f) => [f.id, f]));

  data.forEach((cells, index) => {
    const line = index + 2;
    if (cells.every((c) => !c?.trim())) return;
    const row: ImportRow = { line, title: '', assignee_ids: [], tagNames: [], custom: {} };
    const warn = (message: string) => warnings.push({ line, message });

    mapping.forEach((target, col) => {
      const raw = unsafeCell(cells[col] ?? '');
      const text = raw.trim();
      if (target === 'ignore' || !text) return;
      switch (target) {
        case 'title': {
          const title = text.replace(/\s+/g, ' ');
          row.title = clipChars(title, TITLE_MAX);
          if (row.title !== title) warn(`The task name was longer than ${TITLE_MAX} characters and was shortened`);
          break;
        }
        case 'description': {
          const full = raw.replace(/\r\n?/g, '\n').trim();
          const body = clipChars(full, DESCRIPTION_MAX);
          if (body !== full) warn(`The description was longer than ${DESCRIPTION_MAX.toLocaleString('en-US')} characters and was shortened`);
          row.description = textToDoc(body);
          row.description_text = body;
          break;
        }
        case 'status': {
          const id = matchStatus(text, ctx.statuses);
          if (id) row.status_id = id;
          else warn(`No status called “${clip(text)}” in this list: used the default`);
          break;
        }
        case 'assignees': {
          const { ids, unknown } = matchPeople(text, ctx.people);
          row.assignee_ids = ids;
          if (unknown.length) warn(`Nobody in the workspace matches ${unknown.map((u) => `“${clip(u)}”`).join(', ')}`);
          break;
        }
        case 'due_at':
        case 'start_at': {
          const key = parseDateCell(text, ctx.dateOrder, ctx.year);
          if (key) row[target] = allDayISO(key);
          else warn(`“${clip(text)}” is not a date (${target === 'due_at' ? 'Due date' : 'Start date'})`);
          break;
        }
        case 'priority': {
          const p = parsePriority(text);
          if (p == null) warn(`“${clip(text)}” is not a priority (use Urgent, High, Normal, Low or 1–4)`);
          else if (p) row.priority = p;
          break;
        }
        case 'tags':
          // Trimmed again after clipping: a cut can land just after a space.
          row.tagNames = splitList(text).map((t) => clipChars(t, TAG_MAX).trim());
          break;
        case 'estimate': {
          const min = parseEstimate(text);
          if (min == null) warn(`“${clip(text)}” is not a duration (try 2h or 1h 30m)`);
          else if (min > ESTIMATE_MAX_MIN) warn(`“${clip(text)}” is too long for a time estimate`);
          else row.estimate_min = min;
          break;
        }
        case 'points': {
          const n = parseNumber(text);
          if (n == null || n < 0 || n >= 1_000_000) warn(`“${clip(text)}” is not a number of points`);
          else row.points = Math.round(n * 100) / 100;
          break;
        }
        default: {
          const field = fieldsById.get(target.slice('field:'.length));
          if (!field) return;
          const result = convertFieldValue(field, raw, { people: ctx.people, order: ctx.dateOrder, year: ctx.year });
          if (result.value !== undefined) row.custom[field.id] = result.value;
          if (result.warning) warn(result.warning);
        }
      }
    });

    if (!row.title) {
      skipped.push({ line, message: 'The task name is empty' });
      // Its other problems no longer matter.
      while (warnings.length && warnings[warnings.length - 1]!.line === line) warnings.pop();
      return;
    }
    if (row.start_at && row.due_at && row.start_at > row.due_at) {
      warn('The start date was after the due date, so it was left out');
      delete row.start_at;
    }
    rows.push(row);
  });

  return { rows, skipped, warnings };
}

/**
 * A planned row as createTasks input. Every row carries the description keys, empty or not: a bulk
 * insert fills a key that only some rows have with null rather than the column default, and
 * description_text is not null, so a file where only some rows had a description failed whole.
 */
export function importRowToTask(row: ImportRow, listId: string, rank: string, tagId: (name: string) => string | undefined): NewTask {
  return {
    list_id: listId,
    title: row.title,
    rank,
    description: row.description ?? null,
    description_text: row.description_text ?? '',
    ...(row.status_id ? { status_id: row.status_id } : {}),
    ...(row.due_at ? { due_at: row.due_at, due_all_day: true } : {}),
    ...(row.start_at ? { start_at: row.start_at, start_all_day: true } : {}),
    ...(row.priority ? { priority: row.priority } : {}),
    ...(row.estimate_min != null ? { estimate_min: row.estimate_min } : {}),
    ...(row.points != null ? { points: row.points } : {}),
    assignee_ids: row.assignee_ids,
    tag_ids: row.tagNames.map(tagId).filter((x): x is string => !!x),
    custom: row.custom,
  };
}

/** Tag names used by the rows, split into ones the space has (by id) and ones to create. */
export function resolveTags(rows: readonly Pick<ImportRow, 'tagNames'>[], existing: readonly { id: string; name: string }[]): { known: Map<string, string>; missing: string[] } {
  const known = new Map<string, string>();
  const missing: string[] = [];
  const byName = new Map(existing.map((t) => [t.name.trim().toLowerCase(), t.id]));
  for (const row of rows) {
    for (const name of row.tagNames) {
      const key = name.trim().toLowerCase();
      if (known.has(key) || missing.some((m) => m.toLowerCase() === key)) continue;
      const id = byName.get(key);
      if (id) known.set(key, id);
      else missing.push(name.trim());
    }
  }
  return { known, missing };
}

/** The same issue on many rows reads better once: "rows 2, 5 and 9". */
export function summarizeIssues(issues: readonly ImportIssue[]): { message: string; lines: number[] }[] {
  const byMessage = new Map<string, number[]>();
  for (const i of issues) {
    const lines = byMessage.get(i.message) ?? [];
    lines.push(i.line);
    byMessage.set(i.message, lines);
  }
  return [...byMessage].map(([message, lines]) => ({ message, lines })).sort((a, b) => b.lines.length - a.lines.length || a.lines[0]! - b.lines[0]!);
}

export function describeLines(lines: readonly number[], max = 5): string {
  const shown = lines.slice(0, max);
  const label = lines.length === 1 ? 'Row' : 'Rows';
  if (lines.length <= max) return `${label} ${shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0]}`;
  return `${label} ${shown.join(', ')} and ${lines.length - max} more`;
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

const NUMERIC_TYPES: ReadonlySet<string> = new Set(['number', 'currency', 'percent', 'rating', 'progress']);
const NOT_EXPORTED: ReadonlySet<string> = new Set(['relationship', 'rollup', 'files']);

/** Parents first, each followed by its subtasks, all in list order. */
export function exportOrder(tasks: readonly TaskRow[]): TaskRow[] {
  const ids = new Set(tasks.map((t) => t.id));
  const children = new Map<string | null, TaskRow[]>();
  for (const t of tasks) {
    const parent = t.parent_id && ids.has(t.parent_id) ? t.parent_id : null;
    const list = children.get(parent) ?? [];
    list.push(t);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort(compareRank);
  const out: TaskRow[] = [];
  const walk = (parent: string | null) => {
    for (const t of children.get(parent) ?? []) {
      out.push(t);
      walk(t.id);
    }
  };
  walk(null);
  return out;
}

/**
 * A list's tasks as spreadsheet rows (header first). Values are written the way the importer
 * reads them back: day keys for dates, names for people, raw numbers for numeric fields.
 */
export function buildExport(tasks: readonly TaskRow[], fields: readonly FieldDef[], ctx: EngineContext, prefix: string): string[][] {
  const custom = fields.filter((f) => f.custom && !NOT_EXPORTED.has(f.custom.type));
  const text = (id: string, t: TaskRow) => BUILTIN_FIELDS.get(id)?.text(t, ctx) ?? '';
  const ordered = exportOrder(tasks);
  const numberOf = new Map(tasks.map((t) => [t.id, t.number]));
  const header = ['Task ID', 'Task name', 'Status', 'Assignees', 'Start date', 'Due date', 'Priority', 'Tags', 'Time estimate', 'Sprint points', 'Parent task', 'Date created', ...custom.map((f) => safeCell(f.name))];
  const rows = ordered.map((t) => [
    `${prefix}-${t.number}`,
    safeCell(t.title),
    safeCell(text('status', t)),
    safeCell(text('assignees', t)),
    text('start_at', t),
    text('due_at', t),
    PRIORITIES.find((p) => p.value === t.priority)?.label ?? '',
    safeCell(text('tags', t)),
    t.estimate_min == null ? '' : formatMinutes(t.estimate_min),
    t.points == null ? '' : String(Number(t.points)),
    t.parent_id && numberOf.has(t.parent_id) ? `${prefix}-${numberOf.get(t.parent_id)}` : '',
    t.created_at.slice(0, 10),
    ...custom.map((f) => {
      const value = f.get(t, ctx);
      if (NUMERIC_TYPES.has(f.custom!.type)) return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
      return safeCell(f.text(t, ctx));
    }),
  ]);
  return [header, ...rows];
}

/** A file name for an export: "Roadmap-2026-10-08.csv". */
export function exportFileName(listName: string, today: DayKey): string {
  const base = clipChars(listName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(), 80) || 'tasks';
  return `${base}-${today}.csv`;
}
