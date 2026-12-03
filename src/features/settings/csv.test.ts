import { describe, expect, it } from 'vitest';

import { customFieldDef } from '../../engine/fields';
import { emptyContext } from '../../engine/context';
import { field, task } from '../../test/fixtures';
import {
  assignTarget,
  autoMap,
  buildExport,
  clipChars,
  convertFieldValue,
  DESCRIPTION_MAX,
  ESTIMATE_MAX_MIN,
  describeLines,
  detectDateOrder,
  exportFileName,
  exportOrder,
  importRowToTask,
  matchPeople,
  matchStatus,
  normalizeHeader,
  parseBoolean,
  parseDateCell,
  parseEstimate,
  parseNumber,
  parsePriority,
  planImport,
  remapForFields,
  resolveTags,
  safeCell,
  splitList,
  summarizeIssues,
  textToDoc,
  unsafeCell,
  type ImportContext,
} from './csv';

const people = [
  { id: 'u-sam', display_name: 'Sam Lee', email: 'sam@orbit.test' },
  { id: 'u-alex', display_name: 'Alex Morgan', email: 'alex@orbit.test' },
  { id: 'u-jo', display_name: 'Jordan Park', email: 'jordan@orbit.test' },
  { id: 'u-jo2', display_name: 'Jordan Smith', email: 'jsmith@orbit.test' },
];

const dropdown = field({
  id: 'f-stage',
  type: 'dropdown',
  name: 'Stage',
  config: { options: [{ id: 'o-lead', label: 'Lead', color: '#000' }, { id: 'o-won', label: 'Won', color: '#000' }] },
});
const labels = field({
  id: 'f-areas',
  type: 'labels',
  name: 'Areas',
  config: { options: [{ id: 'l-web', label: 'Web', color: '#000' }, { id: 'l-ios', label: 'iOS', color: '#000' }] },
});

describe('headers', () => {
  it('normalizes header names', () => {
    expect(normalizeHeader('  Due-Date (UTC) ')).toBe('due date utc');
    expect(normalizeHeader('Task_Name')).toBe('task name');
  });

  it('auto-maps by synonym, once per target, then custom fields by name', () => {
    const fields = [dropdown, labels, field({ id: 'f-formula', type: 'formula', name: 'Score' })];
    expect(autoMap(['Task ID', 'Name', 'Status', 'Assigned to', 'Deadline', 'Start', 'Priority', 'Tags', 'Estimate', 'Story points', 'Stage', 'areas', 'Score', 'Title', 'Notes'], fields)).toEqual([
      'ignore',
      'title',
      'status',
      'assignees',
      'due_at',
      'start_at',
      'priority',
      'tags',
      'estimate',
      'points',
      'field:f-stage',
      'field:f-areas',
      'ignore',
      'ignore',
      'description',
    ]);
  });

  it('prefers a custom field named exactly like the header over a synonym', () => {
    // "Stage" is a status synonym, but this list has a field called Stage.
    expect(autoMap(['Stage', 'Status'], [dropdown])).toEqual(['field:f-stage', 'status']);
    expect(autoMap(['Stage', 'Status'], [])).toEqual(['status', 'ignore']);
  });

  it('maps an exported file back to the same columns', () => {
    const header = ['Task ID', 'Task name', 'Status', 'Assignees', 'Start date', 'Due date', 'Priority', 'Tags', 'Time estimate', 'Sprint points', 'Parent task', 'Date created', 'Stage'];
    expect(autoMap(header, [dropdown])).toEqual(['ignore', 'title', 'status', 'assignees', 'start_at', 'due_at', 'priority', 'tags', 'estimate', 'points', 'ignore', 'ignore', 'field:f-stage']);
  });
});

describe('editing the mapping', () => {
  it('moves a target to the column that asks for it', () => {
    expect(assignTarget(['title', 'status', 'ignore'], 2, 'title')).toEqual(['ignore', 'status', 'title']);
    expect(assignTarget(['title', 'status'], 1, 'ignore')).toEqual(['title', 'ignore']);
  });

  it('keeps sensible choices when the list changes and guesses the rest', () => {
    const headers = ['Name', 'Stage', 'Areas', 'Owner'];
    // The old list had Areas; the new one has Stage instead.
    const next = remapForFields(['title', 'ignore', 'field:f-areas', 'status'], headers, [dropdown]);
    expect(next).toEqual(['title', 'field:f-stage', 'ignore', 'status']);
    // A guess never takes a target a kept column already has.
    expect(remapForFields(['ignore', 'title'], ['Title', 'Name'], [])).toEqual(['ignore', 'title']);
  });
});

describe('dates', () => {
  it('reads ISO dates, with or without a time', () => {
    expect(parseDateCell('2026-10-12')).toBe('2026-10-12');
    expect(parseDateCell('2026-1-5')).toBe('2026-01-05');
    expect(parseDateCell('2026-10-12T23:30:00-05:00')).toBe('2026-10-12');
    expect(parseDateCell('2026/10/12')).toBe('2026-10-12');
  });

  it('reads numeric dates month-first by default', () => {
    expect(parseDateCell('10/12/2026')).toBe('2026-10-12');
    expect(parseDateCell('10/12/2026', 'dmy')).toBe('2026-12-10');
    expect(parseDateCell('10-12-26')).toBe('2026-10-12');
    expect(parseDateCell('1/2/99')).toBe('1999-01-02');
  });

  it('switches to day-first when the first number cannot be a month', () => {
    expect(parseDateCell('25/12/2026')).toBe('2026-12-25');
    expect(parseDateCell('12.10.2026')).toBe('2026-10-12');
    expect(parseDateCell('10/25/2026', 'dmy')).toBe('2026-10-25');
  });

  it('reads written dates', () => {
    expect(parseDateCell('Oct 12 2026')).toBe('2026-10-12');
    expect(parseDateCell('Oct 12, 2026')).toBe('2026-10-12');
    expect(parseDateCell('October 12th, 2026')).toBe('2026-10-12');
    expect(parseDateCell('12 Oct 2026')).toBe('2026-10-12');
    expect(parseDateCell('12-Oct-26')).toBe('2026-10-12');
    expect(parseDateCell('Mon, Oct 12, 2026')).toBe('2026-10-12');
    expect(parseDateCell('Tuesday 3 March 2026')).toBe('2026-03-03');
    expect(parseDateCell('Sept 1 2026')).toBe('2026-09-01');
    expect(parseDateCell('Oct 12', 'mdy', 2027)).toBe('2027-10-12');
  });

  it('ignores a time of day after the date', () => {
    expect(parseDateCell('10/12/2026 14:30')).toBe('2026-10-12');
    expect(parseDateCell('Oct 12, 2026 2:30 PM')).toBe('2026-10-12');
  });

  it('rejects things that are not dates', () => {
    expect(parseDateCell('')).toBeNull();
    expect(parseDateCell('soon')).toBeNull();
    expect(parseDateCell('2026-02-30')).toBeNull();
    expect(parseDateCell('13/13/2026')).toBeNull();
    expect(parseDateCell('October 2026')).toBeNull();
    expect(parseDateCell('Oct 12 2026 at noon')).toBeNull();
    expect(parseDateCell('42')).toBeNull();
  });

  it('detects day-first columns', () => {
    expect(detectDateOrder(['10/12/2026', '25/12/2026'])).toBe('dmy');
    expect(detectDateOrder(['10/12/2026', '10/25/2026'])).toBe('mdy');
    expect(detectDateOrder(['2026-10-12', 'Oct 12'])).toBe('mdy');
  });
});

describe('cells', () => {
  it('reads priorities by word or number', () => {
    expect(parsePriority('Urgent')).toBe(1);
    expect(parsePriority('HIGH')).toBe(2);
    expect(parsePriority('medium')).toBe(3);
    expect(parsePriority('low')).toBe(4);
    expect(parsePriority('3')).toBe(3);
    expect(parsePriority('P1')).toBe(1);
    expect(parsePriority('')).toBe(0);
    expect(parsePriority('none')).toBe(0);
    expect(parsePriority('7')).toBeNull();
    expect(parsePriority('whenever')).toBeNull();
  });

  it('reads numbers in common formats', () => {
    expect(parseNumber('42')).toBe(42);
    expect(parseNumber('1,234.50')).toBe(1234.5);
    expect(parseNumber('$1,234')).toBe(1234);
    expect(parseNumber('1.234,5')).toBe(1234.5);
    expect(parseNumber('12,5')).toBe(12.5);
    expect(parseNumber('45%')).toBe(45);
    expect(parseNumber('(12)')).toBe(-12);
    expect(parseNumber('-$5')).toBe(-5);
    expect(parseNumber('€ 1 000')).toBe(1000);
    expect(parseNumber('1.234.567')).toBe(1234567);
    expect(parseNumber('abc')).toBeNull();
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('1.2.3')).toBeNull();
  });

  it('reads booleans', () => {
    for (const v of ['yes', 'Y', 'TRUE', '1', 'x', '✓', 'checked']) expect(parseBoolean(v)).toBe(true);
    for (const v of ['no', 'false', '0', '', 'maybe']) expect(parseBoolean(v)).toBe(false);
  });

  it('reads durations', () => {
    expect(parseEstimate('2h')).toBe(120);
    expect(parseEstimate('1h 30m')).toBe(90);
    expect(parseEstimate('90')).toBe(90);
    expect(parseEstimate('1:30')).toBe(90);
    expect(parseEstimate('2 hours')).toBe(120);
    expect(parseEstimate('1.5 hrs')).toBe(90);
    expect(parseEstimate('3 days')).toBe(1440);
    expect(parseEstimate('2 hours and 15 minutes')).toBe(135);
    expect(parseEstimate('a while')).toBeNull();
  });

  it('splits lists and drops duplicates', () => {
    expect(splitList('a, b;c\n a ,, B')).toEqual(['a', 'b', 'c']);
  });

  it('matches people by email, name or a unique first name', () => {
    expect(matchPeople('sam@orbit.test, Alex Morgan', people)).toEqual({ ids: ['u-sam', 'u-alex'], unknown: [] });
    expect(matchPeople('SAM, Casey', people)).toEqual({ ids: ['u-sam'], unknown: ['Casey'] });
    expect(matchPeople('Jordan', people)).toEqual({ ids: [], unknown: ['Jordan'] });
    expect(matchPeople('Somebody <alex@orbit.test>', people)).toEqual({ ids: ['u-alex'], unknown: [] });
  });

  it('matches statuses by name, ignoring case', () => {
    const statuses = [{ id: 's1', name: 'To do' }, { id: 's2', name: 'In Progress' }];
    expect(matchStatus('in progress', statuses)).toBe('s2');
    expect(matchStatus('Blocked', statuses)).toBeNull();
  });

  it('turns text into paragraphs', () => {
    expect(textToDoc('one\n\ntwo')).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }, { type: 'paragraph' }, { type: 'paragraph', content: [{ type: 'text', text: 'two' }] }],
    });
  });

  it('neutralises formulas on export and restores them on import', () => {
    expect(safeCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(safeCell('- buy milk')).toBe("'- buy milk");
    expect(safeCell('Plain')).toBe('Plain');
    expect(unsafeCell(safeCell('@here'))).toBe('@here');
    expect(unsafeCell("'quoted")).toBe("'quoted");
  });
});

describe('custom field values', () => {
  const ctx = { people, order: 'mdy' as const, year: 2026 };

  it('converts each type to its stored shape', () => {
    expect(convertFieldValue(field({ id: 'n', type: 'number' }), '1,200', ctx)).toEqual({ value: 1200 });
    expect(convertFieldValue(field({ id: 'c', type: 'currency' }), '$99.50', ctx)).toEqual({ value: 99.5 });
    expect(convertFieldValue(field({ id: 'p', type: 'percent' }), '45%', ctx)).toEqual({ value: 45 });
    expect(convertFieldValue(field({ id: 'pr', type: 'progress' }), '80', ctx)).toEqual({ value: 80 });
    expect(convertFieldValue(field({ id: 'r', type: 'rating', config: { max: 5 } }), '★★★', ctx)).toEqual({ value: 3 });
    expect(convertFieldValue(field({ id: 'cb', type: 'checkbox' }), 'Yes', ctx)).toEqual({ value: true });
    expect(convertFieldValue(field({ id: 'd', type: 'date' }), 'Oct 12 2026', ctx)).toEqual({ value: { at: '2026-10-12T00:00:00.000Z', allDay: true } });
    expect(convertFieldValue(field({ id: 't', type: 'text' }), '  hello ', ctx)).toEqual({ value: 'hello' });
    expect(convertFieldValue(field({ id: 'loc', type: 'location' }), '1 Main St', ctx)).toEqual({ value: { address: '1 Main St' } });
    expect(convertFieldValue(dropdown, 'won', ctx)).toEqual({ value: 'o-won' });
    expect(convertFieldValue(labels, 'web, IOS', ctx)).toEqual({ value: ['l-web', 'l-ios'], warning: undefined });
    expect(convertFieldValue(field({ id: 'pp', type: 'people' }), 'Sam Lee', ctx)).toEqual({ value: ['u-sam'], warning: undefined });
  });

  it('leaves empty cells alone and explains bad ones', () => {
    expect(convertFieldValue(field({ id: 'n', type: 'number' }), '  ', ctx)).toEqual({});
    expect(convertFieldValue(field({ id: 'n', type: 'number', name: 'Budget' }), 'lots', ctx).warning).toBe('“lots” is not a number (Budget)');
    expect(convertFieldValue(field({ id: 'r', type: 'rating', config: { max: 5 } }), '9', ctx).value).toBeUndefined();
    expect(convertFieldValue(field({ id: 'pr', type: 'progress' }), '120', ctx).value).toBeUndefined();
    expect(convertFieldValue(dropdown, 'Lost', ctx)).toEqual({ warning: '“Lost” is not an option of Stage' });
    const partial = convertFieldValue(labels, 'Web, Android', ctx);
    expect(partial.value).toEqual(['l-web']);
    expect(partial.warning).toBe('“Android” is not a label of Areas');
    expect(convertFieldValue(field({ id: 'f', type: 'formula' }), '1', ctx)).toEqual({});
  });
});

describe('planImport', () => {
  const ctx: ImportContext = {
    statuses: [{ id: 's-todo', name: 'To do' }, { id: 's-done', name: 'Done' }],
    people,
    fields: [dropdown],
    dateOrder: 'mdy',
    year: 2026,
  };

  it('builds tasks from mapped columns', () => {
    const mapping = ['title', 'description', 'status', 'assignees', 'due_at', 'start_at', 'priority', 'tags', 'estimate', 'points', 'field:f-stage', 'ignore'] as const;
    const plan = planImport([['Write brief', 'Line one\nLine two', 'done', 'sam@orbit.test', '10/12/2026', 'Oct 1 2026', 'high', 'docs, q4', '2h', '3', 'Won', 'whatever']], [...mapping], ctx);
    expect(plan.skipped).toEqual([]);
    expect(plan.warnings).toEqual([]);
    expect(plan.rows).toEqual([
      {
        line: 2,
        title: 'Write brief',
        description: textToDoc('Line one\nLine two'),
        description_text: 'Line one\nLine two',
        status_id: 's-done',
        assignee_ids: ['u-sam'],
        due_at: '2026-10-12T00:00:00.000Z',
        start_at: '2026-10-01T00:00:00.000Z',
        priority: 2,
        tagNames: ['docs', 'q4'],
        estimate_min: 120,
        points: 3,
        custom: { 'f-stage': 'o-won' },
      },
    ]);
  });

  it('skips rows without a name and reports cells it could not read', () => {
    const plan = planImport(
      [
        ['', 'Blocked', 'nobody'],
        ['Task two', 'Blocked', 'soon'],
        ['', '', ''],
        ['Task three', 'To do', 'Oct 3'],
      ],
      ['title', 'status', 'due_at'],
      ctx,
    );
    expect(plan.rows.map((r) => [r.line, r.title, r.status_id, r.due_at])).toEqual([
      [3, 'Task two', undefined, undefined],
      [5, 'Task three', 's-todo', '2026-10-03T00:00:00.000Z'],
    ]);
    expect(plan.skipped).toEqual([{ line: 2, message: 'The task name is empty' }]);
    expect(plan.warnings).toEqual([
      { line: 3, message: 'No status called “Blocked” in this list: used the default' },
      { line: 3, message: '“soon” is not a date (Due date)' },
    ]);
  });

  it('shortens long names, drops a start after the due date and restores exported formulas', () => {
    const plan = planImport([["'=1+1", '10/12/2026', '10/20/2026'], ['x'.repeat(600), '', '']], ['title', 'due_at', 'start_at'], ctx);
    expect(plan.rows[0]!.title).toBe('=1+1');
    expect(plan.rows[0]!.start_at).toBeUndefined();
    expect(plan.rows[1]!.title).toHaveLength(500);
    expect(plan.warnings.map((w) => w.message)).toEqual(['The start date was after the due date, so it was left out', 'The task name was longer than 500 characters and was shortened']);
  });

  it('cuts long text by characters, never through the middle of an emoji', () => {
    const title = `${'x'.repeat(499)}🚀🚀`;
    const plan = planImport([[title, '']], ['title', 'ignore'], ctx);
    const kept = plan.rows[0]!.title;
    expect(Array.from(kept)).toHaveLength(500);
    expect(kept.endsWith('🚀')).toBe(true);
    // A title that fits in characters but not in UTF-16 units is left whole.
    const emojis = '🚀'.repeat(300);
    expect(planImport([[emojis]], ['title'], ctx).rows[0]!.title).toBe(emojis);
    expect(planImport([[emojis]], ['title'], ctx).warnings).toEqual([]);
  });

  it('keeps tag names within the limit and without a trailing space', () => {
    const plan = planImport([['A', `${'a'.repeat(39)} b, short`]], ['title', 'tags'], ctx);
    expect(plan.rows[0]!.tagNames).toEqual(['a'.repeat(39), 'short']);
  });

  it('refuses estimates the database cannot hold and shortens huge descriptions', () => {
    const plan = planImport([['A', '99999999h', 'y'.repeat(DESCRIPTION_MAX + 5)]], ['title', 'estimate', 'description'], ctx);
    expect(plan.rows[0]!.estimate_min).toBeUndefined();
    expect(plan.rows[0]!.description_text).toHaveLength(DESCRIPTION_MAX);
    expect(plan.warnings.map((w) => w.message)).toEqual(['“99999999h” is too long for a time estimate', 'The description was longer than 100,000 characters and was shortened']);
    expect(planImport([['B', `${ESTIMATE_MAX_MIN}`]], ['title', 'estimate'], ctx).rows[0]!.estimate_min).toBe(ESTIMATE_MAX_MIN);
  });

  it('copes with short rows and a priority of none', () => {
    const plan = planImport([['Only a name']], ['title', 'priority', 'points'], ctx);
    expect(plan.rows[0]).toMatchObject({ title: 'Only a name', assignee_ids: [], tagNames: [], custom: {} });
    expect(plan.rows[0]!.priority).toBeUndefined();
  });
});

describe('importRowToTask', () => {
  const ctx: ImportContext = { statuses: [{ id: 's-todo', name: 'To do' }], people, fields: [], dateOrder: 'mdy', year: 2026 };

  it('gives every row the same description keys, so a bulk insert never sends null for them', () => {
    // Only the first row has a description: the second used to leave the keys out, and the batch
    // insert sent description_text = null for it, which the column refuses.
    const plan = planImport([['With notes', 'Some notes'], ['Without notes', '']], ['title', 'description'], ctx);
    const tasks = plan.rows.map((r, i) => importRowToTask(r, 'list-1', `a${i}`, () => undefined));
    expect(tasks[0]).toMatchObject({ description: textToDoc('Some notes'), description_text: 'Some notes' });
    expect(tasks[1]).toMatchObject({ description: null, description_text: '' });
    expect(Object.keys(tasks[1]!).sort()).toEqual(Object.keys(tasks[0]!).sort());
  });

  it('maps tag names to ids and marks imported dates all-day', () => {
    const plan = planImport([['Tagged', 'Docs, new', '10/12/2026', 'high']], ['title', 'tags', 'due_at', 'priority'], ctx);
    const task = importRowToTask(plan.rows[0]!, 'list-1', 'a0', (name) => (name.toLowerCase() === 'docs' ? 'tag-docs' : undefined));
    expect(task).toMatchObject({ list_id: 'list-1', rank: 'a0', title: 'Tagged', tag_ids: ['tag-docs'], due_at: '2026-10-12T00:00:00.000Z', due_all_day: true, priority: 2 });
    expect(task).not.toHaveProperty('start_at');
    expect(task).not.toHaveProperty('status_id');
  });
});

describe('clipChars', () => {
  it('counts characters the way Postgres does', () => {
    expect(clipChars('abc', 5)).toBe('abc');
    expect(clipChars('a😀b😀c', 3)).toBe('a😀b');
    expect(clipChars('😀😀', 1)).toBe('😀');
  });
});

describe('tags and summaries', () => {
  it('splits tag names into known and missing, ignoring case', () => {
    const { known, missing } = resolveTags([{ tagNames: ['Docs', 'new'] }, { tagNames: ['docs', 'NEW', 'Other'] }], [{ id: 'tag-docs', name: 'docs' }]);
    expect([...known]).toEqual([['docs', 'tag-docs']]);
    expect(missing).toEqual(['new', 'Other']);
  });

  it('groups the same issue across rows', () => {
    const summary = summarizeIssues([
      { line: 2, message: 'a' },
      { line: 3, message: 'b' },
      { line: 4, message: 'a' },
    ]);
    expect(summary).toEqual([
      { message: 'a', lines: [2, 4] },
      { message: 'b', lines: [3] },
    ]);
    expect(describeLines([2])).toBe('Row 2');
    expect(describeLines([2, 4])).toBe('Rows 2 and 4');
    expect(describeLines([1, 2, 3, 4, 5, 6, 7], 3)).toBe('Rows 1, 2, 3 and 4 more');
  });
});

describe('export', () => {
  it('orders parents before their subtasks', () => {
    const a = task({ id: 'a', rank: 'a2' });
    const b = task({ id: 'b', rank: 'a1' });
    const sub = task({ id: 'sub', rank: 'a0', parent_id: 'a' });
    const orphan = task({ id: 'orphan', rank: 'a3', parent_id: 'gone' });
    expect(exportOrder([a, sub, b, orphan]).map((t) => t.id)).toEqual(['b', 'a', 'sub', 'orphan']);
  });

  it('writes values the importer can read back', () => {
    const stage = customFieldDef(dropdown);
    const budget = customFieldDef(field({ id: 'f-budget', type: 'currency', name: 'Budget' }));
    const files = customFieldDef(field({ id: 'f-files', type: 'files', name: 'Files' }));
    const ctx = emptyContext({
      statuses: new Map([['s-todo', { id: 's-todo', workspace_id: 'ws', scope_id: 'space', name: 'To do', color: '#999', category: 'todo', rank: 'a0', created_at: '' }]]),
      members: new Map([['u-sam', { id: 'u-sam', display_name: 'Sam Lee', color: '#000', avatar_url: null, email: 'sam@orbit.test' }]]),
      tags: new Map([['tag-1', { id: 'tag-1', workspace_id: 'ws', space_id: 'space', name: 'docs', color: '#000', created_at: '' }]]),
    });
    const parent = task({ id: 'p', number: 7, rank: 'a0', title: '=danger', status_id: 's-todo', assignee_ids: ['u-sam'], due_at: '2026-10-12T00:00:00Z', priority: 1, tag_ids: ['tag-1'], estimate_min: 90, points: 2.5, custom: { 'f-stage': 'o-won', 'f-budget': 1200.5 }, created_at: '2026-10-01T09:00:00Z' });
    const child = task({ id: 'c', number: 8, rank: 'a1', parent_id: 'p', title: 'Child', status_id: 's-todo', created_at: '2026-10-02T09:00:00Z' });
    const rows = buildExport([child, parent], [stage, budget, files], ctx, 'ORB');
    expect(rows[0]).toEqual(['Task ID', 'Task name', 'Status', 'Assignees', 'Start date', 'Due date', 'Priority', 'Tags', 'Time estimate', 'Sprint points', 'Parent task', 'Date created', 'Stage', 'Budget']);
    expect(rows[1]).toEqual(['ORB-7', "'=danger", 'To do', 'Sam Lee', '', '2026-10-12', 'Urgent', 'docs', '1h 30m', '2.5', '', '2026-10-01', 'Won', '1200.5']);
    expect(rows[2]).toEqual(['ORB-8', 'Child', 'To do', '', '', '', '', '', '', '', 'ORB-7', '2026-10-02', '', '']);
  });

  it('round-trips: an exported file imports back to the same values', () => {
    const stageField = dropdown;
    const budgetField = field({ id: 'f-budget', type: 'currency', name: 'Budget' });
    const engine = emptyContext({
      statuses: new Map([['s-todo', { id: 's-todo', workspace_id: 'ws', scope_id: 'space', name: 'To do', color: '#999', category: 'todo', rank: 'a0', created_at: '' }]]),
      members: new Map([['u-sam', { id: 'u-sam', display_name: 'Sam Lee', color: '#000', avatar_url: null, email: 'sam@orbit.test' }]]),
      tags: new Map([['tag-1', { id: 'tag-1', workspace_id: 'ws', space_id: 'space', name: 'docs', color: '#000', created_at: '' }]]),
    });
    const original = task({ id: 'p', number: 7, title: '=SUM(A1)', status_id: 's-todo', assignee_ids: ['u-sam'], start_at: '2026-10-05T00:00:00Z', due_at: '2026-10-12T00:00:00Z', priority: 2, tag_ids: ['tag-1'], estimate_min: 90, points: 2.5, custom: { 'f-stage': 'o-won', 'f-budget': 1200.5 } });
    const [header, ...data] = buildExport([original], [customFieldDef(stageField), customFieldDef(budgetField)], engine, 'ORB');
    const mapping = autoMap(header!, [stageField, budgetField]);
    const plan = planImport(data, mapping, { statuses: [{ id: 's-todo', name: 'To do' }], people, fields: [stageField, budgetField], dateOrder: 'mdy', year: 2026 });
    expect(plan.warnings).toEqual([]);
    expect(plan.rows[0]).toMatchObject({
      title: '=SUM(A1)',
      status_id: 's-todo',
      assignee_ids: ['u-sam'],
      start_at: '2026-10-05T00:00:00.000Z',
      due_at: '2026-10-12T00:00:00.000Z',
      priority: 2,
      tagNames: ['docs'],
      estimate_min: 90,
      points: 2.5,
      custom: { 'f-stage': 'o-won', 'f-budget': 1200.5 },
    });
  });

  it('names files after the list', () => {
    expect(exportFileName('Q4 / Roadmap: "Web"', '2026-10-08')).toBe('Q4 Roadmap Web-2026-10-08.csv');
    expect(exportFileName('  ', '2026-10-08')).toBe('tasks-2026-10-08.csv');
  });
});
