/**
 * One doc page: title, formatting bar and the rich text editor, saved a moment after typing stops.
 * Saves run one at a time against the version the page was loaded at; if someone else saved
 * first, we say so and load their version. Someone else's save while you read shows a bar with a
 * Reload button instead of replacing the text under your cursor.
 */
import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { Code2, Heading1, Heading2, Heading3, ListTodo, Quote, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';

import { baseVersion, docKeys, savePage, setBaseVersion, usePage, type DocPage } from '../../data/docs';
import { createTasks } from '../../data/mutations';
import { queryClient } from '../../data/queryClient';
import { useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import type { RichDoc } from '../../lib/types';
import { Button, IconButton } from '../../ui/Button';
import { EmptyState, Spinner } from '../../ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { RichEditor, type RichEditorHandle } from '../editor/RichEditor';
import { TaskRef } from '../editor/taskRef';
import { useFieldEnv } from '../fields/env';
import { ListChooser } from '../fields/LocationPicker';
import { useOpenTask } from '../task/open';

/** How long typing must pause before a save. */
const SAVE_DELAY = 800;

type Patch = { title?: string; content?: RichDoc; content_text?: string };
type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function PageEditor({ ws, pageId, canEdit }: { ws: string; pageId: string; canEdit: boolean }) {
  const q = usePage(ws, pageId);
  if (q.isLoading) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (q.isError) {
    return (
      <EmptyState title="This page could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>
        Check your connection and try again.
      </EmptyState>
    );
  }
  if (!q.data) return <EmptyState title="This page was deleted">Pick another page from the list.</EmptyState>;
  return <LoadedPage ws={ws} initial={q.data} latest={q.data} canEdit={canEdit} />;
}

function LoadedPage({ ws, initial, latest, canEdit }: { ws: string; initial: DocPage; latest: DocPage; canEdit: boolean }) {
  const id = initial.id;
  const { workspace, me } = useWs();
  const env = useFieldEnv();
  const openTask = useOpenTask();
  const handle = useRef<RichEditorHandle | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  // What the editor opened with; later versions arrive through the reload bar.
  const [opened] = useState(initial);
  const [title, setTitle] = useState(initial.title);
  const [state, setState] = useState<SaveState>('idle');
  const [, rerender] = useState(0);
  const pending = useRef<Patch>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const chain = useRef<Promise<void>>(Promise.resolve());

  // The version this editor's content came from, whatever an earlier visit left behind.
  useState(() => setBaseVersion(id, initial.version));

  const openRef = useRef(openTask);
  useEffect(() => {
    openRef.current = openTask;
  });
  // The chip reads the latest openTask only when clicked, never while rendering.
  // eslint-disable-next-line react/refs
  const extensions = useMemo(() => [TaskRef.configure({ onOpen: (taskId) => openRef.current(taskId) })], []);

  /** Show the newest saved version, dropping anything not yet saved here. */
  const reload = useCallback(async () => {
    clearTimeout(timer.current);
    pending.current = {};
    await queryClient.invalidateQueries({ queryKey: docKeys.page(ws, id) });
    const fresh = queryClient.getQueryData<DocPage | null>(docKeys.page(ws, id));
    if (!fresh) return;
    setBaseVersion(id, fresh.version);
    handle.current?.setContent(fresh.content);
    setTitle(fresh.title);
    setState('idle');
    rerender((n) => n + 1);
  }, [ws, id]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const patch = pending.current;
      if (!Object.keys(patch).length) return;
      pending.current = {};
      setState('saving');
      const result = await savePage(ws, id, patch);
      if (result === 'saved') {
        setState(Object.keys(pending.current).length ? 'saving' : 'saved');
      } else if (result === 'conflict') {
        toast.error('Someone else changed this page while you were editing. Showing their latest version.');
        await reload();
      } else {
        // Keep the edit (newer keystrokes win) so the next save retries it.
        pending.current = { ...patch, ...pending.current };
        setState('error');
      }
    });
    return chain.current;
  }, [ws, id, reload]);

  const queue = useCallback(
    (patch: Patch) => {
      pending.current = { ...pending.current, ...patch };
      setState('saving');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY);
    },
    [flush],
  );

  // Save what is left when leaving the page; warn before closing the tab with edits unsaved.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (Object.keys(pending.current).length) e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      void flush();
    };
  }, [flush]);

  // A rename from the page list lands in the cache; follow it unless a title edit is waiting here.
  useEffect(() => {
    if (pending.current.title === undefined && latest.version === baseVersion(id)) setTitle(latest.title);
  }, [latest.title, latest.version, id]);

  const base = baseVersion(id) ?? latest.version;
  const remoteBy = latest.version > base && latest.updated_by !== me ? (env.peopleById.get(latest.updated_by ?? '')?.display_name ?? 'Someone') : null;

  const editorRef = useCallback((h: RichEditorHandle | null) => {
    handle.current = h;
    setEditor(h?.getEditor() ?? null);
  }, []);

  // Task chips open the task, whether the page is being edited or only read.
  const onClick = (e: MouseEvent) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-task-ref]');
    if (!chip?.dataset.taskRef) return;
    e.preventDefault();
    openTask(chip.dataset.taskRef);
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-24 md:px-10" onClick={onClick}>
      {remoteBy && (
        <div role="status" className="mb-4 flex items-center gap-3 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-[13px] text-ink">
          <span className="min-w-0 flex-1">
            Updated by {remoteBy}. {state === 'saving' || state === 'error' ? 'Reloading drops your unsaved changes.' : 'Reload to see the latest version.'}
          </span>
          <Button size="sm" icon={<RefreshCw size={13} />} onClick={() => void reload()}>
            Reload
          </Button>
        </div>
      )}
      {canEdit ? (
        <input
          aria-label="Page title"
          placeholder="Untitled"
          maxLength={200}
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            queue({ title: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handle.current?.focus('start');
            }
          }}
          className="w-full bg-transparent px-2 text-[28px] leading-tight font-bold tracking-tight text-ink outline-none placeholder:text-ink-4"
        />
      ) : (
        <h2 className={cn('px-2 text-[28px] leading-tight font-bold tracking-tight', !title.trim() && 'text-ink-4')}>{title.trim() || 'Untitled'}</h2>
      )}
      <div className="mt-1 mb-3 flex min-h-7 items-center gap-2 px-2 text-xs text-ink-4">
        {canEdit && editor && <DocToolbar editor={editor} ws={workspace.id} me={me} />}
        <span className="ml-auto shrink-0" aria-live="polite">
          {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'error' ? <span className="text-danger">Not saved. Retrying when you type.</span> : null}
        </span>
      </div>
      <RichEditor
        ref={editorRef}
        value={opened.content}
        editable={canEdit}
        extensions={extensions}
        placeholder={canEdit ? 'Write something, or type @ to mention someone…' : 'This page is empty.'}
        aria-label="Page content"
        className="min-h-[50vh]"
        onChange={(doc, text) => queue({ content: doc, content_text: text })}
      />
    </div>
  );
}

function DocToolbar({ editor, ws, me }: { editor: Editor; ws: string; me: string }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const sel = e.state.selection;
      const text = sel.empty ? '' : e.state.doc.textBetween(sel.from, sel.to, ' ').trim();
      return {
        h1: e.isActive('heading', { level: 1 }),
        h2: e.isActive('heading', { level: 2 }),
        h3: e.isActive('heading', { level: 3 }),
        code: e.isActive('codeBlock'),
        quote: e.isActive('blockquote'),
        // A task comes from text within one paragraph; the chip replaces it in place.
        convertible: !!text && sel.$from.sameParent(sel.$to),
      };
    },
  });
  const [picking, setPicking] = useState(false);
  const range = useRef<{ from: number; to: number; text: string } | null>(null);
  const openTask = useOpenTask();

  const blocks = [
    { key: 'h1', label: 'Heading 1', icon: <Heading1 size={15} />, run: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
    { key: 'h2', label: 'Heading 2', icon: <Heading2 size={15} />, run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { key: 'h3', label: 'Heading 3', icon: <Heading3 size={15} />, run: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
    { key: 'code', label: 'Code block', icon: <Code2 size={15} />, run: () => editor.chain().focus().toggleCodeBlock().run() },
    { key: 'quote', label: 'Quote', icon: <Quote size={15} />, run: () => editor.chain().focus().toggleBlockquote().run() },
  ] as const;

  const convert = async (listId: string) => {
    setPicking(false);
    const r = range.current;
    if (!r) return;
    const title = r.text.slice(0, 500);
    const rows = await createTasks([{ list_id: listId, title }], { me, workspaceId: ws });
    const task = rows?.[0];
    if (!task) return;
    const chip = [
      { type: 'taskRef', attrs: { id: task.id, label: task.title } },
      { type: 'text', text: ' ' },
    ];
    // The text may have moved while the list was being picked: replace it only if it is still there.
    const still = r.to <= editor.state.doc.content.size && editor.state.doc.textBetween(r.from, r.to, ' ').trim() === r.text;
    if (still) editor.chain().focus().insertContentAt({ from: r.from, to: r.to }, chip).run();
    else editor.chain().focus().insertContent(chip).run();
    toast.success('Task created', { action: { label: 'Open', onClick: () => openTask(task.id) } });
  };

  return (
    <div role="toolbar" aria-label="Page formatting" className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
      {blocks.map((b) => (
        <IconButton key={b.key} label={b.label} active={s[b.key]} aria-pressed={s[b.key]} onMouseDown={(e) => e.preventDefault()} onClick={b.run}>
          {b.icon}
        </IconButton>
      ))}
      <span className="mx-1 h-4 w-px shrink-0 bg-line" />
      <Popover open={picking} onOpenChange={setPicking}>
        <PopoverTrigger asChild>
          <button
            disabled={!s.convertible}
            title={s.convertible ? 'Create a task from the selected text' : 'Select some text in one paragraph to turn it into a task'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              // The editor keeps its selection while the list is picked; remember it for the swap.
              const sel = editor.state.selection;
              range.current = { from: sel.from, to: sel.to, text: editor.state.doc.textBetween(sel.from, sel.to, ' ').trim() };
            }}
            className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] text-ink-2 hover:bg-hover hover:text-ink disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
          >
            <ListTodo size={14} /> Convert to task
          </button>
        </PopoverTrigger>
        <PopoverContent className="p-0" onCloseAutoFocus={(e) => e.preventDefault()}>
          <div className="border-b border-line px-3 py-2 text-xs text-ink-3">Add the task to which list?</div>
          <ListChooser onSelect={(listId) => void convert(listId)} />
        </PopoverContent>
      </Popover>
    </div>
  );
}
