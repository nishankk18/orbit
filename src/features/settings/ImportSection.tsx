/**
 * Import & export. Import reads a CSV in the browser, maps its columns to task properties and the
 * target list's custom fields, previews it, then creates tasks 200 at a time through createTasks,
 * with progress and a summary of what was skipped and why. Export writes a list's tasks to a CSV
 * that imports back unchanged.
 */
import { ChevronsUpDown, CircleAlert, CircleCheck, Download, FileSpreadsheet, ListChecks, Upload, X } from 'lucide-react';
import Papa from 'papaparse';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { useEngineContext, useNow } from '../../data/engine';
import { createTasks } from '../../data/mutations';
import { createTag } from '../../data/structure';
import { queryClient } from '../../data/queryClient';
import { fetchTasksForLists, taskKeys } from '../../data/tasks';
import { pathOf, spaceOf, statusesFor, useFields, usePeople, useStatuses, useWs } from '../../data/workspace';
import { emptyContext, type EngineContext } from '../../engine/context';
import { fieldsForScope } from '../../engine/fields';
import { cn } from '../../lib/cn';
import { todayKey } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { ranksBetween } from '../../lib/rank';
import { supabase } from '../../lib/supabase';
import type { CustomField, TaskRow } from '../../lib/types';
import { Button } from '../../ui/Button';
import { SWATCHES } from '../../ui/misc';
import { WorkspaceExportPanel } from '../account/WorkspaceLifecycle';
import { useFieldEnv } from '../fields/env';
import { LocationPicker } from '../fields/LocationPicker';
import { NodeIcon } from '../nodes/NodeIcon';
import {
  assignTarget,
  autoMap,
  BUILTIN_TARGETS,
  buildExport,
  describeLines,
  detectDateOrder,
  exportFileName,
  IMPORTABLE_FIELD_TYPES,
  importRowToTask,
  planImport,
  remapForFields,
  resolveTags,
  summarizeIssues,
  type DateOrder,
  type ImportIssue,
  type ImportTarget,
} from './csv';
import { Notice, Panel, SectionHeader, Select } from './ui';

const CHUNK = 200;
const MAX_ROWS = 50_000;
const MAX_BYTES = 25 * 1024 * 1024;
const PREVIEW_ROWS = 10;

type Sheet = { id: number; name: string; headers: string[]; rows: string[][] };
type Outcome = { created: number; skipped: ImportIssue[]; warnings: ImportIssue[]; failed: ImportIssue[]; stopped: boolean };

const DATE_TARGETS = new Set<string>(['due_at', 'start_at']);

/** Read a CSV file: the first row is the header. */
function readSheet(file: File): Promise<Sheet> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      skipEmptyLines: 'greedy',
      complete(result) {
        const data = result.data.filter((r) => Array.isArray(r));
        if (!data.length) return reject(new Error('This file is empty.'));
        const width = Math.max(...data.slice(0, 50).map((r) => r.length));
        const headers = Array.from({ length: width }, (_, i) => (data[0]![i] ?? '').replace(/^\uFEFF/, '').trim() || `Column ${i + 1}`);
        const rows = data.slice(1);
        if (!rows.length) return reject(new Error('This file has a header row but no rows under it.'));
        if (rows.length > MAX_ROWS) return reject(new Error(`This file has ${rows.length.toLocaleString()} rows. Split it into files of at most ${MAX_ROWS.toLocaleString()}.`));
        resolve({ id: Date.now(), name: file.name, headers, rows });
      },
      error(err) {
        reject(err);
      },
    });
  });
}

function importableFields(listId: string, ctx: EngineContext): CustomField[] {
  return fieldsForScope([listId], ctx).flatMap((f) => (f.custom && IMPORTABLE_FIELD_TYPES.has(f.custom.type) ? [f.custom] : []));
}

/** New tasks go after the list's last top-level task (archived ones too, so ranks never collide). */
async function lastTopRank(listId: string): Promise<string | null> {
  const { data, error } = await supabase.from('tasks').select('rank').eq('list_id', listId).is('deleted_at', null).is('parent_id', null).order('rank', { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0]?.rank ?? null;
}

function IssueList({ title, issues, tone }: { title: string; issues: readonly ImportIssue[]; tone: 'warn' | 'danger' | 'muted' }) {
  const summary = useMemo(() => summarizeIssues(issues), [issues]);
  if (!issues.length) return null;
  return (
    <details className="group rounded-lg border border-line">
      <summary className={cn('flex cursor-default list-none items-center gap-2 px-3 py-2 text-[13px] select-none [&::-webkit-details-marker]:hidden', tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warn' : 'text-ink-2')}>
        <CircleAlert size={14} className="shrink-0" />
        <span className="flex-1">{title}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-ink-4" />
      </summary>
      <ul className="max-h-64 space-y-1.5 overflow-y-auto border-t border-line px-3 py-2">
        {summary.slice(0, 100).map((s) => (
          <li key={s.message} className="text-xs">
            <span className="text-ink">{s.message}</span>
            <span className="text-ink-3"> · {describeLines(s.lines)}</span>
          </li>
        ))}
        {summary.length > 100 && <li className="text-xs text-ink-3">and {summary.length - 100} more kinds of problem</li>}
      </ul>
    </details>
  );
}

function ListButton({ listId, onChange, placeholder }: { listId: string | null; onChange: (id: string) => void; placeholder: string }) {
  const env = useFieldEnv();
  const node = listId ? env.tree.byId.get(listId) : undefined;
  const path = node ? pathOf(env.tree, node.id).slice(0, -1) : [];
  return (
    <LocationPicker value={listId} onChange={onChange}>
      <button type="button" className="flex h-9 w-full max-w-md items-center gap-2 rounded-lg border border-line bg-panel px-2.5 text-left text-[13px] hover:bg-hover" aria-label={node ? `List: ${node.name}. Change` : placeholder}>
        {node ? (
          <>
            <NodeIcon node={node} size="sm" />
            <span className="min-w-0 flex-1 truncate">
              {node.name}
              {path.length > 0 && <span className="text-ink-4"> · {path.map((p) => p.name).join(' / ')}</span>}
            </span>
          </>
        ) : (
          <span className="flex-1 text-ink-4">{placeholder}</span>
        )}
        <ChevronsUpDown size={13} className="shrink-0 text-ink-4" />
      </button>
    </LocationPicker>
  );
}

// ---------------------------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------------------------

function ImportPanel() {
  const { workspace, me } = useWs();
  const env = useFieldEnv();
  const navigate = useNavigate();
  const allFields = useFields(workspace.id).data;
  // Only the structure is needed here: not the ticking clock that useEngineContext carries.
  const scopeCtx = useMemo(() => emptyContext({ nodes: env.tree.byId, fields: new Map((allFields ?? []).map((f) => [f.id, f])) }), [env.tree.byId, allFields]);
  const fileInput = useRef<HTMLInputElement>(null);
  const stopRef = useRef(false);
  const running = useRef(false);
  const [listId, setListId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<ImportTarget[]>([]);
  const [dateOrder, setDateOrder] = useState<DateOrder>('mdy');
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [stage, setStage] = useState<'setup' | 'importing' | 'done'>('setup');
  const [progress, setProgress] = useState({ done: 0, total: 0, label: '' });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [stopping, setStopping] = useState(false);

  const canImportHere = listId ? env.perm(listId) >= 3 : false;
  // Written dates without a year ("Oct 12") mean this year.
  const year = useNow(3_600_000).getFullYear();
  // The plan reads every row, so its inputs come from the queries themselves: the field env is a
  // new object whenever the shell re-renders, and must not trigger a re-plan of 50,000 rows.
  const { byId, children, roots } = env.tree;
  const statusRows = useStatuses(workspace.id).data;
  const members = usePeople(workspace.id);
  const people = useMemo(() => members.map((m) => m.profile), [members]);
  // Choices apply at once; the plan catches up in the background.
  const planList = useDeferredValue(listId);
  const planMapping = useDeferredValue(mapping);
  const planOrder = useDeferredValue(dateOrder);
  const scopeFields = useMemo(() => (listId ? importableFields(listId, scopeCtx) : []), [listId, scopeCtx]);
  const planFields = useMemo(() => (planList ? importableFields(planList, scopeCtx) : []), [planList, scopeCtx]);
  const statuses = useMemo(() => (planList ? statusesFor(planList, { byId, children, roots }, statusRows ?? []) : []), [planList, byId, children, roots, statusRows]);
  const hasTitle = mapping.includes('title');
  const plan = useMemo(
    () => (sheet && planList && planMapping.includes('title') ? planImport(sheet.rows, planMapping, { statuses, people, fields: planFields, dateOrder: planOrder, year }) : null),
    [sheet, planList, planMapping, statuses, people, planFields, planOrder, year],
  );
  const planning = planList !== listId || planMapping !== mapping || planOrder !== dateOrder;
  const dateColumns = mapping.flatMap((t, i) => (DATE_TARGETS.has(t) || (t.startsWith('field:') && scopeFields.find((f) => `field:${f.id}` === t)?.type === 'date') ? [i] : []));

  useEffect(() => {
    if (stage !== 'importing') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [stage]);

  function guessDateOrder(s: Sheet, m: ImportTarget[]) {
    const cols = m.flatMap((t, i) => (DATE_TARGETS.has(t) || scopeFields.some((f) => f.type === 'date' && `field:${f.id}` === t) ? [i] : []));
    setDateOrder(detectDateOrder(s.rows.slice(0, 500).flatMap((r) => cols.map((c) => r[c] ?? ''))));
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setReadError(null);
    if (!/\.(csv|tsv|txt)$/i.test(file.name) && !/csv|text\/plain|tab-separated/.test(file.type)) return setReadError('Choose a .csv file. In Excel or Google Sheets, use File → Download → CSV.');
    if (file.size > MAX_BYTES) return setReadError('That file is larger than 25 MB. Split it into smaller files.');
    setReading(true);
    try {
      const s = await readSheet(file);
      const m = autoMap(s.headers, scopeFields);
      setSheet(s);
      setMapping(m);
      guessDateOrder(s, m);
    } catch (e) {
      setReadError(errorMessage(e, 'Could not read that file.'));
    } finally {
      setReading(false);
    }
  }

  function chooseList(id: string) {
    setListId(id);
    if (!sheet) return;
    // The new list may have different custom fields.
    setMapping((m) => remapForFields(m, sheet.headers, importableFields(id, scopeCtx)));
  }

  function reset() {
    setSheet(null);
    setMapping([]);
    setOutcome(null);
    setReadError(null);
    setStage('setup');
  }

  async function run() {
    if (!plan || planning || !listId || !sheet || !plan.rows.length || running.current) return;
    running.current = true;
    stopRef.current = false;
    setStopping(false);
    setStage('importing');
    setProgress({ done: 0, total: plan.rows.length, label: '' });
    const rows = plan.rows;
    const warnings = [...plan.warnings];
    const skipped = [...plan.skipped];
    const failed: ImportIssue[] = [];
    let created = 0;
    let next = 0;
    let stopped = false;
    try {
      // Tags: reuse the space's own (by name, any case), create the rest there.
      const space = spaceOf(env.tree, listId);
      const { known, missing } = resolveTags(rows, env.tagsForList(listId));
      const leftOff = (name: string, why: string) => {
        for (const r of rows) if (r.tagNames.some((t) => t.toLowerCase() === name.toLowerCase())) warnings.push({ line: r.line, message: why });
      };
      // Someone who may edit the list but not its space (a guest) cannot add tags there.
      const canTag = !!space && env.perm(space.id) >= 3;
      for (const [i, name] of missing.entries()) {
        if (!canTag) {
          leftOff(name, `The tag “${name}” does not exist in this space and you cannot create tags there, so it was left off`);
          continue;
        }
        setProgress({ done: 0, total: rows.length, label: `Creating tag ${i + 1} of ${missing.length}…` });
        try {
          known.set(name.toLowerCase(), await createTag(workspace.id, space.id, name, SWATCHES[i % SWATCHES.length]!));
        } catch {
          leftOff(name, `Could not create the tag “${name}”, so it was left off`);
        }
      }

      const ranks = ranksBetween(await lastTopRank(listId), null, rows.length);
      // createTasks adds each row to the list's cache one copy at a time, which crawls once a big
      // import meets a big list. Nothing on this page shows the list, so a cache nobody watches
      // is dropped instead, and the list loads fresh, imports included, when it next opens.
      const listCache = queryClient.getQueryCache().find({ queryKey: taskKeys.list(listId), exact: true });
      if (rows.length > CHUNK && listCache && !listCache.getObserversCount()) queryClient.removeQueries({ queryKey: taskKeys.list(listId), exact: true });
      let failures = 0;
      for (; next < rows.length; next += CHUNK) {
        // Several failures in a row mean the rest would fail too (no access, offline).
        if (stopRef.current || failures >= 3) {
          stopped = stopRef.current;
          for (const r of rows.slice(next)) skipped.push({ line: r.line, message: stopped ? 'The import was stopped before this row' : 'Not tried after earlier batches failed' });
          next = rows.length;
          break;
        }
        setProgress({ done: next, total: rows.length, label: `Creating tasks ${(next + 1).toLocaleString()}–${Math.min(next + CHUNK, rows.length).toLocaleString()} of ${rows.length.toLocaleString()}…` });
        const chunk = rows.slice(next, next + CHUNK);
        const inputs = chunk.map((r, j) => importRowToTask(r, listId, ranks[next + j]!, (name) => known.get(name.toLowerCase())));
        const saved = await createTasks(inputs, { me, workspaceId: workspace.id });
        if (saved) {
          created += saved.length;
          failures = 0;
        } else {
          failures += 1;
          for (const r of chunk) failed.push({ line: r.line, message: 'The server did not accept the batch this row was in' });
        }
      }
    } catch (e) {
      // Whatever was not tried yet did not make it in.
      const why = errorMessage(e, 'The import stopped unexpectedly');
      for (const r of rows.slice(next)) failed.push({ line: r.line, message: why });
      toast.error(why);
    } finally {
      running.current = false;
    }
    setProgress({ done: rows.length, total: rows.length, label: '' });
    setOutcome({ created, skipped, warnings, failed, stopped });
    setStage('done');
    if (created) toast.success(`Imported ${created.toLocaleString()} ${created === 1 ? 'task' : 'tasks'}`);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    void pick(e.dataTransfer.files[0]);
  }

  const list = listId ? env.tree.byId.get(listId) : undefined;

  if (stage === 'done' && outcome) {
    return (
      <Panel title="Import CSV">
        <div className="space-y-3 p-4">
          <div className="flex items-start gap-3">
            <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full', outcome.created ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger')}>
              {outcome.created ? <CircleCheck size={18} /> : <CircleAlert size={18} />}
            </span>
            <div className="min-w-0">
              <div className="text-[15px] font-semibold">
                {outcome.created ? `${outcome.created.toLocaleString()} ${outcome.created === 1 ? 'task' : 'tasks'} imported` : 'Nothing was imported'}
                {list && <span className="font-normal text-ink-3"> into {list.name}</span>}
              </div>
              <p className="text-[13px] text-ink-3">
                {[
                  outcome.skipped.length ? `${outcome.skipped.length.toLocaleString()} skipped` : null,
                  outcome.failed.length ? `${outcome.failed.length.toLocaleString()} failed` : null,
                  outcome.warnings.length ? `${outcome.warnings.length.toLocaleString()} ${outcome.warnings.length === 1 ? 'cell' : 'cells'} left empty or adjusted` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Every row came through.'}
                {outcome.stopped && ' You stopped the import early.'}
              </p>
            </div>
          </div>
          <IssueList title={`${outcome.failed.length.toLocaleString()} ${outcome.failed.length === 1 ? 'row' : 'rows'} could not be saved`} issues={outcome.failed} tone="danger" />
          <IssueList title={`${outcome.skipped.length.toLocaleString()} ${outcome.skipped.length === 1 ? 'row' : 'rows'} skipped`} issues={outcome.skipped} tone="warn" />
          <IssueList title={`${outcome.warnings.length.toLocaleString()} ${outcome.warnings.length === 1 ? 'cell' : 'cells'} left empty or adjusted`} issues={outcome.warnings} tone="muted" />
          <div className="flex flex-wrap gap-2 pt-1">
            {listId && outcome.created > 0 && (
              <Button variant="primary" className="max-w-full min-w-0 shrink" icon={<ListChecks size={14} className="shrink-0" />} onClick={() => navigate(`/w/${workspace.slug}/n/${listId}`)}>
                {/* Long list names truncate instead of pushing the button out of the panel on phones. */}
                <span className="min-w-0 truncate">Open {list?.name ?? 'the list'}</span>
              </Button>
            )}
            <Button onClick={reset}>Import another file</Button>
          </div>
        </div>
      </Panel>
    );
  }

  if (stage === 'importing') {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return (
      <Panel title="Import CSV">
        <div className="space-y-3 p-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="min-w-0 truncate">{progress.label || 'Getting ready…'}</span>
            <span className="shrink-0 text-ink-3 tabular-nums">{pct}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${Math.max(2, pct)}%` }} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-ink-3">Keep this tab open until the import finishes.</p>
            {/* The batch in flight still lands; nothing after it starts. */}
            <Button
              size="sm"
              variant="ghost"
              disabled={stopping}
              onClick={() => {
                stopRef.current = true;
                setStopping(true);
              }}
            >
              {stopping ? 'Stopping…' : 'Stop'}
            </Button>
          </div>
        </div>
      </Panel>
    );
  }

  return (
    <Panel title="Import CSV" description="Turn each row of a spreadsheet into a task. Export as CSV from Excel, Google Sheets, Trello, Asana, Jira or ClickUp first.">
      <div className="space-y-5 p-4">
        <div>
          <div className="mb-1.5 text-[13px] font-medium">1. Choose the list to import into</div>
          <ListButton listId={listId} onChange={chooseList} placeholder="Choose a list…" />
          {listId && !canImportHere && <p className="mt-1.5 text-xs text-danger">You can only import into lists you can edit. Choose another list.</p>}
        </div>

        <div>
          <div className="mb-1.5 text-[13px] font-medium">2. Choose a CSV file</div>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void pick(f);
            }}
          />
          {sheet ? (
            <div className="flex max-w-md items-center gap-2.5 rounded-lg border border-line px-3 py-2">
              <FileSpreadsheet size={16} className="shrink-0 text-ok" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{sheet.name}</span>
                <span className="block text-xs text-ink-3">
                  {sheet.rows.length.toLocaleString()} {sheet.rows.length === 1 ? 'row' : 'rows'} · {sheet.headers.length} columns
                </span>
              </span>
              <button type="button" aria-label="Remove file" className="rounded p-1 text-ink-3 hover:bg-hover hover:text-ink" onClick={reset}>
                <X size={14} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={reading}
              aria-busy={reading}
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn('flex w-full flex-col items-center gap-1.5 rounded-xl border border-dashed px-4 py-7 text-center transition-colors', dragging ? 'border-accent bg-accent-soft' : 'border-line-strong hover:bg-hover')}
            >
              {/* Children ignore the pointer, so dragging across them does not count as leaving. */}
              <Upload size={18} className="pointer-events-none text-ink-3" />
              <span className="pointer-events-none text-[13px] font-medium">{reading ? 'Reading…' : 'Drop a CSV file here, or click to choose one'}</span>
              <span className="pointer-events-none text-xs text-ink-3">The first row should hold the column names. Up to {MAX_ROWS.toLocaleString()} rows.</span>
            </button>
          )}
          {readError && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs text-danger" role="alert">
              <CircleAlert size={12} className="mt-0.5 shrink-0" />
              {readError}
            </p>
          )}
        </div>

        {sheet && (
          <div>
            <div className="mb-1.5 text-[13px] font-medium">3. Match the columns</div>
            <p className="mb-2 text-xs text-ink-3">
              We guessed from the column names. Statuses, people, tags and dropdown options are matched by name.{!listId && ' Choose a list to match its custom fields too.'}
            </p>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {sheet.headers.map((h, i) => {
                const sample = sheet.rows.slice(0, PREVIEW_ROWS).map((r) => r[i]?.trim() ?? '').find(Boolean) ?? '';
                return (
                  <li key={i} className="flex flex-col gap-1.5 px-3 py-2 @lg:flex-row @lg:items-center @lg:gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{h}</div>
                      <div className="truncate text-xs text-ink-4">{sample ? `e.g. ${sample}` : 'Empty in the first rows'}</div>
                    </div>
                    <Select
                      aria-label={`Import “${h}” as`}
                      className={cn('w-full @lg:w-52', mapping[i] === 'ignore' && 'text-ink-3')}
                      value={mapping[i] ?? 'ignore'}
                      onChange={(e) => setMapping(assignTarget(mapping, i, e.target.value as ImportTarget))}
                    >
                      <option value="ignore">Don't import</option>
                      <optgroup label="Task">
                        {BUILTIN_TARGETS.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.id === 'title' ? `${t.label} (required)` : t.label}
                          </option>
                        ))}
                      </optgroup>
                      {scopeFields.length > 0 && (
                        <optgroup label="Custom fields">
                          {scopeFields.map((f) => (
                            <option key={f.id} value={`field:${f.id}`}>
                              {f.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </Select>
                  </li>
                );
              })}
            </ul>
            {!hasTitle && <p className="mt-1.5 text-xs text-danger">Choose which column holds the task name.</p>}
            {dateColumns.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-2">
                <span>Dates like 03/04/2026 mean</span>
                <Select aria-label="Date order" size="sm" value={dateOrder} onChange={(e) => setDateOrder(e.target.value as DateOrder)}>
                  <option value="mdy">March 4 (month first)</option>
                  <option value="dmy">3 April (day first)</option>
                </Select>
              </div>
            )}
          </div>
        )}

        {sheet && (
          <div>
            <div className="mb-1.5 text-[13px] font-medium">4. Check the first rows</div>
            <div className="max-w-full overflow-x-auto rounded-lg border border-line">
              <table className="w-max min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-subtle">
                    <th className="sticky left-0 bg-subtle px-2 py-1.5 text-right font-medium text-ink-4">#</th>
                    {sheet.headers.map((h, i) => {
                      const t = mapping[i] ?? 'ignore';
                      const label = t === 'ignore' ? "Won't import" : t.startsWith('field:') ? scopeFields.find((f) => `field:${f.id}` === t)?.name : BUILTIN_TARGETS.find((b) => b.id === t)?.label;
                      return (
                        <th key={i} className={cn('max-w-[220px] border-l border-line px-2 py-1.5 text-left align-bottom font-medium', t === 'ignore' && 'opacity-50')}>
                          <div className="truncate text-ink">{h}</div>
                          <div className={cn('truncate font-normal', t === 'ignore' ? 'text-ink-4' : 'text-accent-ink')}>{label}</div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.slice(0, PREVIEW_ROWS).map((r, ri) => (
                    <tr key={ri} className="border-t border-line">
                      <td className="sticky left-0 bg-panel px-2 py-1.5 text-right text-ink-4 tabular-nums">{ri + 2}</td>
                      {sheet.headers.map((_, i) => (
                        <td key={i} className={cn('max-w-[220px] truncate border-l border-line px-2 py-1.5', mapping[i] === 'ignore' && 'text-ink-4')}>
                          {r[i] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {sheet.rows.length > PREVIEW_ROWS && <p className="mt-1 text-xs text-ink-3">and {(sheet.rows.length - PREVIEW_ROWS).toLocaleString()} more rows</p>}
          </div>
        )}

        {sheet && plan && hasTitle && (
          <div className={cn('space-y-2 transition-opacity', planning && 'opacity-60')}>
            <IssueList title={`${plan.skipped.length.toLocaleString()} ${plan.skipped.length === 1 ? 'row' : 'rows'} will be skipped`} issues={plan.skipped} tone="warn" />
            <IssueList title={`${plan.warnings.length.toLocaleString()} ${plan.warnings.length === 1 ? 'cell' : 'cells'} will be left empty or adjusted`} issues={plan.warnings} tone="muted" />
          </div>
        )}

        {sheet && (
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <Button variant="primary" icon={<Upload size={14} />} disabled={!plan || planning || !hasTitle || !canImportHere || !plan.rows.length} onClick={() => void run()}>
              {plan && hasTitle ? `Import ${plan.rows.length.toLocaleString()} ${plan.rows.length === 1 ? 'task' : 'tasks'}` : 'Import'}
            </Button>
            {!listId && <span className="text-xs text-ink-3">Choose a list first.</span>}
          </div>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

function ExportPanel() {
  const { workspace } = useWs();
  const env = useFieldEnv();
  const ctx = useEngineContext();
  const [listId, setListId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function download() {
    const list = listId ? env.tree.byId.get(listId) : undefined;
    if (!list) return;
    setBusy(true);
    try {
      // The cached list is already live; fetch only when it has not been opened.
      const cached = queryClient.getQueryData<TaskRow[]>(taskKeys.list(list.id)) ?? (await fetchTasksForLists([list.id]));
      // A task archived or deleted a moment ago can linger in the cache until the server confirms.
      const tasks = cached.filter((t) => !t.archived_at && !t.deleted_at);
      const full = { ...ctx, tasksById: new Map(tasks.map((t) => [t.id, t])) };
      const fields = fieldsForScope([list.id], full).filter((f) => !f.builtin);
      const csv = Papa.unparse(buildExport(tasks, fields, full, workspace.task_prefix));
      // The byte-order mark makes Excel read the file as UTF-8.
      const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = exportFileName(list.name, todayKey(env.tz));
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(`Exported ${tasks.length.toLocaleString()} ${tasks.length === 1 ? 'task' : 'tasks'} from ${list.name}`);
    } catch (e) {
      toast.error(errorMessage(e, 'Could not export that list.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Export CSV" description="Download a list's tasks with their status, people, dates, priority, tags, estimates, points and custom fields. Archived tasks are left out.">
      <div className="flex flex-col gap-3 p-4 @lg:flex-row @lg:items-center">
        <div className="min-w-0 flex-1">
          <ListButton listId={listId} onChange={setListId} placeholder="Choose a list to export…" />
        </div>
        <Button icon={<Download size={14} />} disabled={!listId} loading={busy} onClick={() => void download()}>
          Download CSV
        </Button>
      </div>
    </Panel>
  );
}

export default function ImportSection() {
  const env = useFieldEnv();
  const canImportSomewhere = env.role !== 'guest' || [...env.tree.byId.values()].some((n) => n.kind === 'list' && env.perm(n.id) >= 3);
  return (
    <div>
      <SectionHeader title="Import & export" description="Bring tasks in from a spreadsheet or another tool, or take a list's tasks out as a CSV file." />
      {canImportSomewhere ? <ImportPanel /> : <Notice>Importing needs edit access to a list. You can still export the lists you can see.</Notice>}
      <ExportPanel />
      <WorkspaceExportPanel />
    </div>
  );
}
