/**
 * Quick add: type one line, get a task. Dates, people, priority, tags, estimates and repeats are
 * recognised as you type (parseQuickAdd), highlighted in place and listed as chips; clicking a chip
 * keeps those words in the title instead. Opened with "c", from the palette or a view's add button.
 *
 * The highlight is a mirror of the text drawn under a transparent textarea, so both must wrap
 * identically: same font, size, padding and wrapping rules, and highlights that only paint
 * (background, shadow) without changing any glyph's width.
 */
import { CalendarDays, ChevronDown, Clock, ExternalLink, Flag, Hash, List, Repeat, RotateCcw, User, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { toast } from 'sonner';

import { createTasks, type NewTask } from '../../data/mutations';
import { queryClient } from '../../data/queryClient';
import { findCachedTask, taskKeys } from '../../data/tasks';
import { pathOf, spaceOf, useNodes } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { formatTaskDate } from '../../lib/dates';
import { parseQuickAdd, type QuickAddToken } from '../../lib/nlp';
import { rankAfter } from '../../lib/rank';
import { supabase } from '../../lib/supabase';
import { PRIORITIES, type TaskRow } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { Avatar } from '../../ui/Avatar';
import { Button, IconButton } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { Switch } from '../../ui/misc';
import { useFieldEnv, type FieldEnv } from '../fields/env';
import { markStep } from '../templates/onboarding';
import { ListChooser } from '../fields/LocationPicker';
import { PriorityFlag, StatusPill } from '../fields/pickers';
import { NodeIcon } from '../nodes/NodeIcon';
import { formatTaskRef, useOpenTask } from '../task/open';
import { pickQuickAddList } from './context';
import { descriptionDoc, segmentInput, stillTyped, tokenChips, TOKEN_NOUN, type TokenChip } from './highlight';
import { KeyCaps } from './KeyCaps';

const MORE_KEY = 'orbit.quickAdd.createMore';
const lastListKey = (ws: string) => `orbit.quickAdd.lastList.${ws}`;

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the preference lasts for this session only */
  }
}

// What was typed when the dialog last closed without creating (Esc, a stray click outside), so a
// half-written task is still there next time. Session only.
let draft = { text: '', description: '' };

// ---------------------------------------------------------------------------------------------
// Colours: one tone per kind of token, shared by the in-text highlight and its chip
// ---------------------------------------------------------------------------------------------

function tone(color: string): CSSProperties {
  return { background: `color-mix(in srgb, ${color} 16%, transparent)`, color: `color-mix(in srgb, ${color} 45%, var(--ink))` };
}

function chipColor(chip: TokenChip, env: FieldEnv, listId: string | null): string {
  switch (chip.kind) {
    case 'priority':
      return PRIORITIES.find((p) => p.value === chip.priority)?.color ?? 'var(--ink-3)';
    case 'tag': {
      const tag = listId ? env.tagsForList(listId).find((t) => t.name.toLowerCase() === chip.label.toLowerCase()) : undefined;
      return tag?.color ?? 'var(--ink-3)';
    }
    case 'assignee':
      return 'var(--ok)';
    case 'estimate':
      return 'var(--warn)';
    default:
      return 'var(--accent)';
  }
}

function ChipIcon({ chip, env }: { chip: TokenChip; env: FieldEnv }) {
  switch (chip.kind) {
    case 'date':
    case 'start':
      return <CalendarDays size={12} aria-hidden />;
    case 'recurrence':
      return <Repeat size={12} aria-hidden />;
    case 'priority':
      return <Flag size={12} fill="currentColor" aria-hidden />;
    case 'estimate':
      return <Clock size={12} aria-hidden />;
    case 'tag':
      return <Hash size={12} aria-hidden />;
    case 'assignee': {
      const person = env.people.find((p) => p.display_name === chip.label);
      return person ? <Avatar person={person} size="xs" tooltip={false} /> : <User size={12} aria-hidden />;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------

/** Grow a textarea with its content, and again when its width changes (rotation, resize). */
function useAutosize(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [ref, value]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
}

/** Enter that confirms an IME candidate is not a submit (Safari reports it as keyCode 229 only). */
function isComposing(e: KeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

const TITLE_TEXT = 'm-0 border-0 p-0 text-lg leading-7 font-medium tracking-tight whitespace-pre-wrap break-words';

function TitleField({
  value,
  onChange,
  tokens,
  toneOf,
  onEnter,
  fieldRef,
  describedBy,
}: {
  value: string;
  onChange: (v: string) => void;
  tokens: QuickAddToken[];
  toneOf: (token: QuickAddToken) => CSSProperties;
  onEnter: (open: boolean) => void;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  describedBy?: string;
}) {
  const segments = useMemo(() => segmentInput(value, tokens), [value, tokens]);
  useAutosize(fieldRef, value);
  useLayoutEffect(() => {
    // Start at the end of a restored draft, not before it.
    const el = fieldRef.current;
    if (el) el.setSelectionRange(el.value.length, el.value.length);
  }, [fieldRef]);

  return (
    <div className="relative">
      <div aria-hidden className={cn(TITLE_TEXT, 'pointer-events-none absolute inset-0 text-ink')}>
        {segments.map((s) => {
          if (!s.token) return <span key={s.start}>{s.text}</span>;
          const t = toneOf(s.token);
          // Vertical padding and a shadow pad the highlight without moving the text (side padding
          // would push the glyphs): 2px above and below, 1px at the sides so neighbouring tokens
          // keep a gap between them.
          return (
            <mark key={s.start} className="rounded-[3px] py-px [box-decoration-break:clone]" style={{ ...t, boxShadow: `0 0 0 1px ${String(t.background)}` }}>
              {s.text}
            </mark>
          );
        })}
      </div>
      <textarea
        ref={fieldRef}
        autoFocus
        rows={1}
        value={value}
        placeholder="Task name"
        aria-label="Task name"
        aria-describedby={describedBy}
        spellCheck
        enterKeyHint="done"
        className={cn(TITLE_TEXT, 'relative block w-full resize-none overflow-hidden bg-transparent text-transparent caret-ink outline-none placeholder:text-ink-4')}
        // A title is one line: pasted line breaks become spaces.
        onChange={(e) => onChange(e.target.value.replace(/\r?\n/g, ' '))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isComposing(e)) {
            e.preventDefault();
            onEnter(e.shiftKey);
          }
        }}
      />
    </div>
  );
}

function Chips({
  chips,
  restorable,
  fixed,
  styleOf,
  env,
  onIgnore,
  onRestore,
  id,
}: {
  chips: TokenChip[];
  restorable: TokenChip[];
  fixed: { key: string; node: ReactNode }[];
  styleOf: (chip: TokenChip) => CSSProperties;
  env: FieldEnv;
  onIgnore: (chip: TokenChip) => void;
  onRestore: (chip: TokenChip) => void;
  id: string;
}) {
  if (!chips.length && !restorable.length && !fixed.length) {
    return (
      <p id={id} className="text-xs text-ink-3">
        Add details as you type: <span className="font-medium text-ink-2">tomorrow 3pm</span>, <span className="font-medium text-ink-2">@name</span>, <span className="font-medium text-ink-2">!high</span>, <span className="font-medium text-ink-2">#tag</span>, <span className="font-medium text-ink-2">~2h</span>, <span className="font-medium text-ink-2">every monday</span>.
      </p>
    );
  }
  return (
    <ul id={id} className="flex flex-wrap gap-1.5" aria-label="Task details">
      {fixed.map((f) => (
        <li key={f.key} className="inline-flex h-6 items-center" title="Set by where you opened quick add">
          {f.node}
        </li>
      ))}
      {chips.map((c) => {
        const typed = c.text.trim();
        return (
          <li key={c.id} className="max-w-full">
            <button
              type="button"
              onClick={() => onIgnore(c)}
              style={styleOf(c)}
              title={`Keep “${typed}” as text`}
              aria-label={`${TOKEN_NOUN[c.kind]}: ${c.label}${c.detail ? `, ${c.detail}` : ''}${c.isNew ? ', new tag' : ''}. Keep “${typed}” as text instead`}
              className="group inline-flex h-6 max-w-full items-center gap-1 rounded-md px-1.5 text-xs font-medium transition-[filter] hover:brightness-95 dark:hover:brightness-125"
            >
              <ChipIcon chip={c} env={env} />
              <span className="truncate">{c.label}</span>
              {c.detail && <span className="shrink-0 opacity-70">· {c.detail}</span>}
              {c.isNew && <span className="shrink-0 rounded bg-panel/70 px-1 text-[10px] leading-4 font-semibold tracking-wide uppercase">new</span>}
              <X size={11} className="shrink-0 opacity-50 group-hover:opacity-100" aria-hidden />
            </button>
          </li>
        );
      })}
      {restorable.map((c) => {
        const typed = c.text.trim();
        return (
          <li key={`ignored:${c.key}`} className="max-w-full">
            <button
              type="button"
              onClick={() => onRestore(c)}
              title="Recognise again"
              aria-label={`Use “${typed}” as the ${TOKEN_NOUN[c.kind].toLowerCase()} again`}
              className="inline-flex h-6 max-w-full items-center gap-1 rounded-md border border-dashed border-line-strong px-1.5 text-xs text-ink-3 hover:bg-hover hover:text-ink"
            >
              <RotateCcw size={11} className="shrink-0" aria-hidden />
              <span className="truncate line-through decoration-ink-4">{typed}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------
// Task data
// ---------------------------------------------------------------------------------------------

/**
 * Defaults from whoever opened quick add (a board column's status, a calendar day), minus any that
 * do not fit the list now chosen: another list's status, group or parent would be rejected.
 */
function defaultsFor(defaults: Record<string, unknown> | undefined, listId: string | null, env: FieldEnv): Partial<NewTask> {
  if (!defaults || !listId) return {};
  const out = { ...defaults } as Partial<NewTask> & Record<string, unknown>;
  delete out.title;
  delete out.id;
  delete out.list_id;
  if (out.status_id && !env.statusesForList(listId).some((s) => s.id === out.status_id)) delete out.status_id;
  if (out.group_id && !env.groupsForList(listId).some((g) => g.id === out.group_id)) delete out.group_id;
  if (out.parent_id && findCachedTask(out.parent_id)?.list_id !== listId) delete out.parent_id;
  return out;
}

/**
 * After the last sibling, so a task lands at the bottom of its list like one added inline. A list
 * nobody has opened yet is asked for its last rank (Postgres sorts ranks like JavaScript: COLLATE
 * "C"); if that fails, createTasks picks a rank.
 */
async function rankAtEnd(listId: string, parentId: string | null): Promise<string | undefined> {
  const rows = queryClient.getQueryData<TaskRow[]>(taskKeys.list(listId));
  if (rows) {
    let last: string | null = null;
    for (const r of rows) if (r.parent_id === parentId && (last === null || r.rank > last)) last = r.rank;
    return rankAfter(last);
  }
  try {
    const siblings = supabase.from('tasks').select('rank').eq('list_id', listId);
    const { data, error } = await (parentId ? siblings.eq('parent_id', parentId) : siblings.is('parent_id', null))
      .order('rank', { ascending: false })
      .limit(1)
      .maybeSingle();
    return error ? undefined : rankAfter(data?.rank ?? null);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------------------------

function QuickAddDialog({ requested, defaults, onOpenTask }: { requested: string | null; defaults?: Record<string, unknown>; onOpenTask: (id: string) => void }) {
  const env = useFieldEnv();
  const nodesLoading = useNodes(env.wsId).isLoading;
  const close = useUi((s) => s.closeQuickAdd);
  const prefill = typeof defaults?.title === 'string' ? defaults.title : null;
  const [text, setText] = useState(() => prefill ?? draft.text);
  const [description, setDescription] = useState(() => (prefill === null ? draft.description : ''));
  const [ignored, setIgnored] = useState<Map<string, TokenChip>>(() => new Map());
  const [chosen, setChosen] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const picked = useRef(false);
  const [more, setMore] = useState(() => load(MORE_KEY) === '1');
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  useAutosize(descriptionRef, description);

  // Keep the draft for next time unless it became a task.
  const latest = useRef({ text, description });
  const mounted = useRef(true);
  const created = useRef(false);
  useEffect(() => {
    latest.current = { text, description };
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (!created.current) draft = latest.current;
    };
  }, []);

  const lastList = useMemo(() => load(lastListKey(env.wsId)), [env.wsId]);
  const listId = useMemo(
    () => chosen ?? pickQuickAddList(env.tree, { requested, last: lastList, canEdit: (id) => env.perm(id) >= 3 }),
    [chosen, env, requested, lastList],
  );
  const list = listId ? env.tree.byId.get(listId) : undefined;
  const crumbs = listId ? pathOf(env.tree, listId).slice(0, -1).map((n) => n.name).join(' / ') : '';
  const canEdit = !!listId && env.perm(listId) >= 3;
  const base = useMemo(() => defaultsFor(defaults, listId, env), [defaults, listId, env]);

  const nlp = useMemo(
    () => ({
      tz: env.tz,
      me: env.me,
      members: env.people.map((p) => ({ id: p.id, name: p.display_name, email: p.email })),
      tags: listId ? env.tagsForList(listId).map((t) => ({ id: t.id, name: t.name })) : [],
    }),
    [env, listId],
  );
  const ignoreSet = useMemo(() => new Set(ignored.keys()), [ignored]);
  const parsed = useMemo(() => parseQuickAdd(text, nlp, ignoreSet), [text, nlp, ignoreSet]);
  const chips = useMemo(() => tokenChips(parsed, { tz: env.tz }), [parsed, env.tz]);
  const restorable = [...ignored.values()].filter((c) => stillTyped(text, c.key));

  const styleOf = useCallback((chip: TokenChip) => tone(chipColor(chip, env, listId)), [env, listId]);
  const chipById = useMemo(() => new Map(chips.map((c) => [c.id, c])), [chips]);
  const toneOf = useCallback(
    (token: QuickAddToken) => {
      const chip = chipById.get(`${token.kind}:${token.start}`);
      return chip ? styleOf(chip) : tone('var(--accent)');
    },
    [chipById, styleOf],
  );

  // What the opener set, shown (read-only) unless something typed overrides it.
  const fixed = useMemo(() => {
    const out: { key: string; node: ReactNode }[] = [];
    if (base.status_id) out.push({ key: 'status', node: <StatusPill status={env.statusById.get(base.status_id)} /> });
    if (base.due_at && !parsed.dueAt) {
      out.push({
        key: 'due',
        node: (
          <span className="inline-flex h-6 items-center gap-1 rounded-md bg-muted px-1.5 text-xs font-medium text-ink-2">
            <CalendarDays size={12} aria-hidden /> {formatTaskDate(base.due_at, base.due_all_day ?? true, env.tz)}
          </span>
        ),
      });
    }
    if (base.priority && !parsed.priority) out.push({ key: 'priority', node: <span className="inline-flex h-6 items-center rounded-md bg-muted px-1.5"><PriorityFlag priority={base.priority} showLabel size={12} /></span> });
    for (const id of base.assignee_ids ?? []) {
      const person = env.peopleById.get(id);
      if (person) {
        out.push({
          key: `assignee:${id}`,
          node: (
            <span className="inline-flex h-6 items-center gap-1 rounded-md bg-muted px-1.5 text-xs font-medium text-ink-2">
              <Avatar person={person} size="xs" tooltip={false} /> {person.display_name}
            </span>
          ),
        });
      }
    }
    return out;
  }, [base, parsed.dueAt, parsed.priority, env]);

  // A tag typed twice in quick succession ("Create more") must be created once.
  const tagJobs = useRef(new Map<string, Promise<string | null>>());
  function ensureTag(inList: string, name: string): Promise<string | null> {
    const key = `${spaceOf(env.tree, inList)?.id ?? inList}:${name.toLowerCase()}`;
    let job = tagJobs.current.get(key);
    if (!job) {
      job = env.createTagIn(inList, name).catch(() => {
        // createTag has already shown the error; create the task without this tag.
        tagJobs.current.delete(key);
        return null;
      });
      tagJobs.current.set(key, job);
    }
    return job;
  }

  // With "Create more", tasks are created in the order they were typed. One waiting on its new tag
  // must not be overtaken by the next (which may find the tag already made and skip the wait): they
  // would land out of order, or read the same last rank and tie. Each waits its turn until the one
  // before is in the list (createTasks adds it to the cache at once), and the ranks handed out here
  // are remembered for lists whose cache is not loaded, where the server cannot know them yet.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const handedOut = useRef(new Map<string, string>());
  async function nextRank(inList: string, parentId: string | null): Promise<string | undefined> {
    const slot = `${inList}:${parentId ?? ''}`;
    const before = handedOut.current.get(slot);
    const end = await rankAtEnd(inList, parentId);
    const rank = before && (!end || end <= before) ? rankAfter(before) : end;
    if (rank) handedOut.current.set(slot, rank);
    return rank;
  }

  // Everything typed was read as a detail ("tomorrow !high"): there is nothing to call the task.
  // Said only once Enter is pressed, since "tomorrow" is often typed before the name.
  const [askedName, setAskedName] = useState(false);
  const needsName = askedName && !!text.trim() && !parsed.title;
  const ready = !!parsed.title && canEdit;

  async function submit(openAfter: boolean) {
    const raw = text.trim();
    const result = parsed;
    const title = result.title;
    if (raw && !title) setAskedName(true);
    if (!title || !listId || !canEdit) return;
    const doc = descriptionDoc(description);
    const fields = base;
    const id = crypto.randomUUID();
    const keepOpen = more && !openAfter;
    const typedDescription = description;
    save(lastListKey(env.wsId), listId);

    // The dialog never waits on the network: the task appears in its list straight away.
    if (keepOpen) {
      setText('');
      setDescription('');
      setIgnored(new Map());
      titleRef.current?.focus();
    } else {
      created.current = true;
      draft = { text: '', description: '' };
      close();
    }

    const turn = queue.current;
    let done = () => {};
    queue.current = new Promise<void>((resolve) => (done = resolve));
    let saving: Promise<TaskRow[] | null>;
    try {
      await turn;
      const [tagIds, rank] = await Promise.all([Promise.all(result.newTags.map((name) => ensureTag(listId, name))), nextRank(listId, fields.parent_id ?? null)]);
      const newTagIds = tagIds.filter((x): x is string => !!x);
      saving = createTasks(
        [
          {
            ...fields,
            id,
            list_id: listId,
            title,
            rank,
            ...(result.dueAt ? { due_at: result.dueAt, due_all_day: result.dueAllDay } : {}),
            ...(result.startAt ? { start_at: result.startAt, start_all_day: result.startAllDay } : {}),
            ...(result.priority ? { priority: result.priority } : {}),
            ...(result.estimateMin ? { estimate_min: result.estimateMin } : {}),
            ...(result.recurrence ? { recurrence: result.recurrence } : {}),
            assignee_ids: [...new Set([...(fields.assignee_ids ?? []), ...result.assigneeIds])],
            tag_ids: [...new Set([...(fields.tag_ids ?? []), ...result.tagIds, ...newTagIds])],
            ...doc,
          },
        ],
        { me: env.me, workspaceId: env.wsId },
      );
    } finally {
      done();
    }
    const saved = await saving;

    const row = saved?.[0];
    if (row) markStep('quickAdd');
    if (!row) {
      // createTasks has said what went wrong. Hand the text back so nothing typed is lost.
      if (mounted.current) {
        if (!latest.current.text) {
          setText(raw);
          setDescription(typedDescription);
        }
      } else {
        // The dialog is gone and the person has moved on: keep the text as the draft quick add
        // opens with, and offer to go back to it rather than popping the dialog over their work.
        draft = { text: raw, description: typedDescription };
        const rest = { ...defaults };
        delete rest.title;
        toast('Your task was kept as a draft', { action: { label: 'Edit', onClick: () => useUi.getState().openQuickAdd(listId, rest) } });
      }
      return;
    }
    if (openAfter) onOpenTask(id);
    else toast.success(`Created ${formatTaskRef(env.prefix, row.number)}`, { description: title, action: { label: 'Open', onClick: () => onOpenTask(id) } });
  }

  const uid = useId();
  const noticeId = `${uid}-notice`;
  const chipsId = `${uid}-details`;
  const notice = !listId
    ? nodesLoading
      ? null
      : 'There are no lists to add tasks to yet. Create a list first.'
    : !canEdit
      ? `You can view “${list?.name ?? 'this list'}” but not add tasks to it. Choose another list.`
      : needsName
        ? 'Add a name for the task. To use one of the details as the name, click it to keep it as text.'
        : null;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title="New task"
      className="max-w-xl"
      footer={
        <>
          <label className="mr-auto flex items-center gap-2 text-[13px] text-ink-2 select-none">
            <Switch
              checked={more}
              label="Create more"
              onChange={(v) => {
                setMore(v);
                save(MORE_KEY, v ? '1' : '0');
              }}
            />
            Create more
          </label>
          <span className="hidden items-center gap-1.5 text-xs text-ink-4 sm:flex" aria-hidden>
            <KeyCaps binding="Shift+Enter" size="sm" /> to open
          </span>
          <IconButton label="Create and open" size="md" className="sm:hidden" disabled={!ready} onClick={() => void submit(true)}>
            <ExternalLink size={15} />
          </IconButton>
          <Button variant="primary" disabled={!ready} onClick={() => void submit(false)}>
            Create task
            <kbd className="hidden h-[18px] min-w-[18px] items-center justify-center rounded border border-white/25 bg-white/15 px-1 font-sans text-[10px] font-medium text-white sm:inline-flex" aria-hidden>
              ↵
            </kbd>
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Popover open={choosing} onOpenChange={setChoosing}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={list ? `List: ${crumbs ? `${crumbs} / ` : ''}${list.name}. Change list` : 'Choose a list'}
              className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-line bg-subtle px-2 text-[13px] text-ink-2 hover:bg-hover hover:text-ink"
            >
              {list ? <NodeIcon node={list} size="sm" /> : <List size={14} className="shrink-0 text-ink-4" aria-hidden />}
              {crumbs && <span className="hidden min-w-0 truncate text-ink-4 sm:inline">{crumbs} /</span>}
              <span className="min-w-0 truncate">{list?.name ?? (nodesLoading ? 'Loading lists…' : 'Choose a list')}</span>
              <ChevronDown size={13} className="shrink-0 text-ink-4" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="p-0"
            onCloseAutoFocus={(e) => {
              // Back to the name once a list is picked, so typing carries on; Esc returns to the button.
              if (!picked.current) return;
              picked.current = false;
              e.preventDefault();
              titleRef.current?.focus();
            }}
          >
            <ListChooser
              value={listId}
              onSelect={(id) => {
                picked.current = true;
                setChosen(id);
                setChoosing(false);
              }}
            />
          </PopoverContent>
        </Popover>

        <TitleField
          value={text}
          onChange={setText}
          tokens={parsed.tokens}
          toneOf={toneOf}
          onEnter={(open) => void submit(open)}
          fieldRef={titleRef}
          describedBy={notice ? `${noticeId} ${chipsId}` : chipsId}
        />

        <textarea
          ref={descriptionRef}
          rows={1}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !isComposing(e)) {
              e.preventDefault();
              void submit(e.shiftKey);
            }
          }}
          placeholder="Add a description…"
          aria-label="Description"
          className="block max-h-48 w-full resize-none overflow-y-auto bg-transparent p-0 text-[13px] leading-6 text-ink-2 outline-none placeholder:text-ink-4 max-sm:text-base"
        />

        <Chips
          id={chipsId}
          chips={chips}
          restorable={restorable}
          fixed={fixed}
          styleOf={styleOf}
          env={env}
          onIgnore={(c) => {
            setIgnored((prev) => new Map(prev).set(c.key, c));
            titleRef.current?.focus();
          }}
          onRestore={(c) => {
            setIgnored((prev) => {
              const next = new Map(prev);
              next.delete(c.key);
              return next;
            });
            titleRef.current?.focus();
          }}
        />
      </div>
      {/* Always in the page, so screen readers announce a notice when it appears. */}
      <div role="status">
        {notice && (
          <p id={noticeId} className="mt-3 rounded-lg bg-warn-soft px-2.5 py-2 text-xs text-ink-2">
            {notice}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export default function QuickAdd() {
  const qa = useUi((s) => s.quickAdd);
  const openTask = useOpenTask();
  // Opening after a create (or from its toast) happens later, maybe on another page by then.
  const openRef = useRef(openTask);
  useEffect(() => {
    openRef.current = openTask;
  }, [openTask]);
  const openLatest = useCallback((id: string) => openRef.current(id), []);

  if (!qa.open) return null;
  return <QuickAddDialog key={`${qa.listId ?? ''}|${JSON.stringify(qa.defaults ?? {})}`} requested={qa.listId ?? null} defaults={qa.defaults} onOpenTask={openLatest} />;
}
