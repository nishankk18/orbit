/**
 * Orbit's rich text editor: Tiptap with StarterKit (Markdown-style shortcuts come with it), links,
 * checklists and @mentions of workspace people. Used for task descriptions and, in its compact
 * variant, for comments.
 *
 * The editor is uncontrolled: `value` is read when it mounts and edits are reported through
 * `onChange`. Callers that must follow remote changes replace the content through the handle
 * (see TaskDescription). Read-only documents render with RichContent, which is far lighter than a
 * ProseMirror view.
 */
import Link from '@tiptap/extension-link';
import Mention, { type MentionNodeAttrs } from '@tiptap/extension-mention';
import Placeholder from '@tiptap/extension-placeholder';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { PluginKey } from '@tiptap/pm/state';
import { EditorContent, Extension, ReactRenderer, useEditor, useEditorState, type AnyExtension, type Editor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { exitSuggestion, type SuggestionOptions, type SuggestionProps } from '@tiptap/suggestion';
import { Bold, Code, Italic, Link2, List, ListChecks, ListOrdered, Strikethrough, Unlink } from 'lucide-react';
import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react';

import { mentionsIn, plainText } from '../../data/taskParts';
import { cn } from '../../lib/cn';
import type { Profile, RichDoc } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Button, IconButton } from '../../ui/Button';
import { Input } from '../../ui/Input';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { useFieldEnv } from '../fields/env';
import { matchPeople, safeHref } from './doc';
import { RichContent } from './RichContent';

export { isDocEmpty, mentionDoc, sameDoc } from './doc';
/** Plain text of a document (mentions as "@Name"): what is stored beside it for search. */
export const docText = plainText;
/** Ids of the people a document mentions. */
export const docMentions = mentionsIn;

export type RichEditorHandle = {
  focus(position?: 'start' | 'end'): void;
  /** Empty the editor (reported through onChange like any edit). */
  clear(): void;
  /** Replace the content without reporting a change or adding an undo step. */
  setContent(doc: RichDoc | null): void;
  getJSON(): RichDoc;
  isEmpty(): boolean;
  isFocused(): boolean;
  /** The Tiptap editor, for callers that add their own commands (the doc toolbar). */
  getEditor(): Editor;
};

export type RichEditorProps = {
  /** Initial content; later changes are not applied (use the handle). Read-only views follow it. */
  value: RichDoc | null;
  onChange?: (doc: RichDoc, text: string) => void;
  placeholder?: string;
  editable?: boolean;
  autoFocus?: boolean;
  /** Cmd/Ctrl+Enter. */
  onSubmit?: (doc: RichDoc, text: string) => void;
  /** Escape while editing (handled before a surrounding dialog sees it). */
  onCancel?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** Smaller type in a bordered box whose toolbar row (and footer) is always in place: for comments. */
  compact?: boolean;
  /**
   * Rendered at the end of the toolbar row (a send button, a save state). In the full variant,
   * whose toolbar shows only while editing, it floats just below the text the rest of the time;
   * pass null when there is nothing to show.
   */
  footer?: ReactNode;
  className?: string;
  'aria-label'?: string;
  /** More Tiptap extensions (a doc's task chips); fixed for the editor's life. */
  extensions?: AnyExtension[];
  ref?: Ref<RichEditorHandle>;
};

export function RichEditor(props: RichEditorProps) {
  if (props.editable === false) {
    return <RichContent doc={props.value} placeholder={props.placeholder} className={cn(props.compact ? 'text-[13px]' : 'px-2 py-1.5 text-[14px]', props.className)} />;
  }
  return <LiveEditor {...props} />;
}

// ---------------------------------------------------------------------------------------------
// Mentions
// ---------------------------------------------------------------------------------------------

type MentionAttrs = MentionNodeAttrs;
type MentionListHandle = { onKeyDown(event: KeyboardEvent): boolean };
type MentionListProps = {
  items: Profile[];
  command: (attrs: MentionAttrs) => void;
  editor: Editor;
  me: string;
  ref?: Ref<MentionListHandle>;
};

function MentionList({ items, command, editor, me, ref }: MentionListProps) {
  const [index, setIndex] = useState(0);
  const [shownItems, setShownItems] = useState(items);
  if (shownItems !== items) {
    setShownItems(items);
    setIndex(0);
  }
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const select = (i: number) => {
    const p = items[i];
    if (p) command({ id: p.id, label: p.display_name });
  };

  useImperativeHandle(
    ref,
    () => ({
      onKeyDown(event) {
        if (!items.length) return false;
        if (event.key === 'ArrowDown') setIndex((i) => (i + 1) % items.length);
        else if (event.key === 'ArrowUp') setIndex((i) => (i + items.length - 1) % items.length);
        else if (event.key === 'Enter' || event.key === 'Tab') select(index);
        else return false;
        return true;
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, index, command],
  );

  // The caret stays in the editor, so screen readers follow the highlighted person from there.
  useEffect(() => {
    const dom = editor.view.dom;
    dom.setAttribute('aria-controls', listId);
    dom.setAttribute('aria-expanded', 'true');
    if (items.length) dom.setAttribute('aria-activedescendant', optionId(index));
    else dom.removeAttribute('aria-activedescendant');
    document.getElementById(optionId(index))?.scrollIntoView?.({ block: 'nearest' });
    return () => {
      dom.removeAttribute('aria-controls');
      dom.removeAttribute('aria-expanded');
      dom.removeAttribute('aria-activedescendant');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, index, items.length, listId]);

  return (
    <div id={listId} role="listbox" aria-label="Mention someone" className="max-h-64 w-64 max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border border-line bg-panel p-1 text-[13px] text-ink shadow-pop animate-pop">
      {items.length ? (
        items.map((p, i) => (
          <div
            key={p.id}
            id={optionId(i)}
            role="option"
            aria-selected={i === index}
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => i !== index && setIndex(i)}
            onClick={() => select(i)}
            className={cn('flex h-8 cursor-default items-center gap-2 rounded-md px-2', i === index && 'bg-hover')}
          >
            <Avatar person={p} size="sm" tooltip={false} />
            <span className="min-w-0 flex-1 truncate">
              {p.display_name}
              {p.id === me && <span className="text-ink-4"> (you)</span>}
            </span>
          </div>
        ))
      ) : (
        <div className="px-2 py-2 text-xs text-ink-3">Nobody matches</div>
      )}
    </div>
  );
}

function mentionSuggestion(key: PluginKey, people: () => Profile[], me: () => string, placement: 'top-start' | 'bottom-start'): Omit<SuggestionOptions<Profile, MentionAttrs>, 'editor'> {
  return {
    char: '@',
    pluginKey: key,
    // Flips to the other side when this one has no room. Above a comment box it clears the box's
    // top edge (the caret line sits 9px inside it) instead of covering it.
    placement,
    offset: { mainAxis: placement === 'top-start' ? 12 : 4 },
    // Fixed so the list escapes scrolling panels and overflow clipping.
    floatingUi: { strategy: 'fixed' },
    items: ({ query }) => {
      const all = people();
      // You rarely mention yourself, so you come last.
      const ordered = [...all.filter((p) => p.id !== me()), ...all.filter((p) => p.id === me())];
      return matchPeople(ordered, query, 8);
    },
    render: () => {
      let component: ReactRenderer<MentionListHandle, MentionListProps> | null = null;
      let unmount: (() => void) | null = null;
      let onEscape: ((e: KeyboardEvent) => void) | null = null;

      return {
        onStart(props: SuggestionProps<Profile, MentionAttrs>) {
          component = new ReactRenderer(MentionList, {
            editor: props.editor,
            props: { items: props.items, command: props.command, editor: props.editor, me: me() },
            // Above dialogs and sheets; clickable even while a modal disables pointer events on body.
            className: 'z-[70] pointer-events-auto',
          });
          const el = component.element;
          // Positioned before it is measured: as a plain block it would be as wide as the page,
          // and the clamp below would pin it to the left edge.
          Object.assign(el.style, { position: 'fixed', top: '0px', left: '0px', visibility: 'hidden' });
          unmount = props.mount(el, {
            onPosition: ({ x, y, strategy }) => {
              // Keep the whole list on screen at phone widths.
              const left = Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8));
              Object.assign(el.style, { position: strategy, left: `${left}px`, top: `${y}px`, visibility: 'visible' });
            },
          });
          // Dialogs close on Escape in the capture phase, before ProseMirror sees the key; catch it
          // first so Escape dismisses the list, not the task.
          const view = props.editor.view;
          onEscape = (e) => {
            if (e.key !== 'Escape' || !view.dom.contains(e.target as Node)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            exitSuggestion(view, key);
          };
          window.addEventListener('keydown', onEscape, true);
        },
        onUpdate(props) {
          component?.updateProps({ items: props.items, command: props.command });
        },
        onKeyDown({ event }) {
          if (event.key === 'Escape') return false;
          return component?.ref?.onKeyDown(event) ?? false;
        },
        onExit() {
          if (onEscape) window.removeEventListener('keydown', onEscape, true);
          unmount?.();
          component?.destroy();
          component = null;
          unmount = null;
          onEscape = null;
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------------------------

/** The platform's shortcut modifier as shown in labels: "⌘" on Apple devices, "Ctrl+" elsewhere. */
export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl+';

function LinkForm({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const active = editor.isActive('link');
  const [url, setUrl] = useState<string>(() => (editor.getAttributes('link').href as string | undefined) ?? '');
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const text = url.trim();
    if (!text) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      onDone();
      return;
    }
    const href = safeHref(text);
    if (!href) {
      setInvalid(true);
      return;
    }
    if (editor.state.selection.empty && !active) {
      // Links extend as you type after them (that is how autolink works), so end this one here.
      editor.chain().focus().insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }).unsetMark('link').run();
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    onDone();
  };

  return (
    <form onSubmit={apply} className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <Input
          autoFocus
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setInvalid(false);
          }}
          placeholder="Paste or type a link"
          aria-label="Link address"
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          className={cn('h-7 [@media(pointer:coarse)]:text-[16px]', invalid && 'border-danger focus:border-danger focus:ring-danger/20')}
        />
        <Button type="submit" size="xs" variant="primary">
          {active ? 'Update' : 'Add'}
        </Button>
        {active && (
          <IconButton
            label="Remove link"
            onClick={() => {
              editor.chain().focus().extendMarkRange('link').unsetLink().run();
              onDone();
            }}
          >
            <Unlink size={14} />
          </IconButton>
        )}
      </div>
      {invalid && (
        <p id={errorId} className="px-0.5 text-xs text-danger">
          Enter a web address, like example.com.
        </p>
      )}
    </form>
  );
}

function Toolbar({ editor, linkOpen, setLinkOpen }: { editor: Editor; linkOpen: boolean; setLinkOpen: (open: boolean) => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      bulletList: e.isActive('bulletList'),
      orderedList: e.isActive('orderedList'),
      taskList: e.isActive('taskList'),
      link: e.isActive('link'),
    }),
  });

  // One tab stop for the whole toolbar (arrow keys move within it), so Tab goes from the text
  // straight on to Send instead of through eight formatting buttons.
  const [current, setCurrent] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const stop = (i: number) => ({
    ref: (el: HTMLButtonElement | null) => {
      refs.current[i] = el;
    },
    tabIndex: i === current ? 0 : -1,
    onFocus: () => setCurrent(i),
  });
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // Keys typed in the link popover bubble here through React's tree; they are not ours.
    if (!e.currentTarget.contains(e.target as Node)) return;
    const count = refs.current.length;
    let next: number;
    if (e.key === 'ArrowRight') next = (current + 1) % count;
    else if (e.key === 'ArrowLeft') next = (current + count - 1) % count;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = count - 1;
    else return;
    e.preventDefault();
    setCurrent(next);
    refs.current[next]?.focus();
  };

  const buttons: { key: keyof typeof s; label: string; icon: ReactNode; run: () => void }[] = [
    { key: 'bold', label: `Bold (${MOD}B)`, icon: <Bold size={14} />, run: () => editor.chain().focus().toggleBold().run() },
    { key: 'italic', label: `Italic (${MOD}I)`, icon: <Italic size={14} />, run: () => editor.chain().focus().toggleItalic().run() },
    { key: 'strike', label: 'Strikethrough', icon: <Strikethrough size={14} />, run: () => editor.chain().focus().toggleStrike().run() },
    { key: 'code', label: `Code (${MOD}E)`, icon: <Code size={14} />, run: () => editor.chain().focus().toggleCode().run() },
    { key: 'bulletList', label: 'Bulleted list', icon: <List size={14} />, run: () => editor.chain().focus().toggleBulletList().run() },
    { key: 'orderedList', label: 'Numbered list', icon: <ListOrdered size={14} />, run: () => editor.chain().focus().toggleOrderedList().run() },
    { key: 'taskList', label: 'Checklist', icon: <ListChecks size={14} />, run: () => editor.chain().focus().toggleTaskList().run() },
  ];

  return (
    <div role="toolbar" aria-label="Formatting" aria-orientation="horizontal" onKeyDown={onKeyDown} className="flex items-center gap-0.5">
      {buttons.map((b, i) => (
        <IconButton key={b.key} {...stop(i)} label={b.label} active={s[b.key]} aria-pressed={s[b.key]} onMouseDown={(e) => e.preventDefault()} onClick={b.run}>
          {b.icon}
        </IconButton>
      ))}
      <Popover open={linkOpen} onOpenChange={setLinkOpen}>
        <PopoverTrigger asChild>
          <IconButton {...stop(buttons.length)} label={`Link (${MOD}K)`} active={s.link} aria-pressed={s.link} onMouseDown={(e) => e.preventDefault()}>
            <Link2 size={14} />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent
          className="w-72 max-w-[calc(100vw-16px)] p-2"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            editor.commands.focus();
          }}
        >
          <LinkForm editor={editor} onDone={() => setLinkOpen(false)} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The editor
// ---------------------------------------------------------------------------------------------

type Latest = {
  onChange?: RichEditorProps['onChange'];
  onSubmit?: RichEditorProps['onSubmit'];
  onCancel?: RichEditorProps['onCancel'];
  onFocus?: RichEditorProps['onFocus'];
  onBlur?: RichEditorProps['onBlur'];
  placeholder?: string;
  people: Profile[];
  me: string;
};

/** Built once per editor; everything that changes is read through `latest` when it is needed. */
function createExtensions(latest: RefObject<Latest>, mentionKey: PluginKey, openLink: () => void, compact: boolean, extra: AnyExtension[] = []) {
  return [
    // No trailing node: it appends an empty paragraph to the document on the first transaction,
    // so merely clicking into a description that ends in a list "edited" it, saved a change nobody
    // made and logged it in the activity. Enter on an empty list item leaves the list instead.
    StarterKit.configure({ link: false, trailingNode: false, heading: { levels: [1, 2, 3] } }),
    Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: 'https', HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder: () => latest.current.placeholder ?? '' }),
    Mention.configure({
      HTMLAttributes: { class: 'mention' },
      deleteTriggerWithBackspace: true,
      suggestion: mentionSuggestion(
        mentionKey,
        () => latest.current.people,
        () => latest.current.me,
        // A comment box keeps its toolbar and Send button right under the text and usually sits at
        // the bottom of the screen, so the list opens above the caret instead of covering them.
        compact ? 'top-start' : 'bottom-start',
      ),
    }),
    Extension.create({
      name: 'orbitShortcuts',
      // Ahead of HardBreak, which also binds Mod-Enter.
      priority: 1000,
      addKeyboardShortcuts() {
        return {
          'Mod-Enter': ({ editor }) => {
            const submit = latest.current.onSubmit;
            if (!submit) return false;
            const doc = editor.getJSON() as RichDoc;
            submit(doc, plainText(doc));
            return true;
          },
          'Mod-k': () => {
            openLink();
            return true;
          },
        };
      },
    }),
    ...extra,
  ];
}

function LiveEditor({ value, onChange, placeholder, autoFocus, onSubmit, onCancel, onFocus, onBlur, compact, footer, className, 'aria-label': ariaLabel, extensions: extra, ref }: RichEditorProps) {
  const env = useFieldEnv();
  const [linkOpen, setLinkOpen] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);

  // Tiptap builds its extensions once; they read the latest props through these refs.
  const latest = useRef<Latest>({ onChange, onSubmit, onCancel, onFocus, onBlur, placeholder, people: env.people, me: env.me });
  useEffect(() => {
    latest.current = { onChange, onSubmit, onCancel, onFocus, onBlur, placeholder, people: env.people, me: env.me };
  });

  const focusedAtPress = useRef(false);

  // PluginKey numbers repeated names, so every editor on the page gets its own key.
  const mentionKey = useMemo(() => new PluginKey('orbitMention'), []);

  // The extensions only read `latest` from editor callbacks, never while rendering. `compact` is
  // fixed for an editor's life, like the rest of its configuration.
  // eslint-disable-next-line react/refs, react-hooks/exhaustive-deps
  const extensions = useMemo(() => createExtensions(latest, mentionKey, () => setLinkOpen(true), !!compact, extra), [mentionKey]);

  const editor = useEditor(
    {
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      extensions,
      content: (value as JSONContent | null) ?? '',
      autofocus: autoFocus ? 'end' : false,
      editorProps: {
        attributes: {
          class: cn(
            'prose-orbit text-ink',
            compact ? 'max-h-[40vh] min-h-9 overflow-y-auto px-3 py-2 text-[13px]' : 'min-h-10 rounded-lg px-2 py-1.5 text-[14px] transition-colors hover:bg-hover focus:bg-transparent',
            // iOS zooms the page into any editable text smaller than 16px when it gets focus.
            '[@media(pointer:coarse)]:text-[16px]',
          ),
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': ariaLabel ?? placeholder ?? 'Text editor',
        },
        handleDOMEvents: {
          mousedown: (view) => {
            focusedAtPress.current = view.hasFocus();
            return false;
          },
        },
        // While editing, a link is text like any other and Cmd/Ctrl-click opens it. A click that
        // starts editing opens it as a reader would expect, which is also the only way to follow a
        // link on a touch screen.
        handleClick: (_view, _pos, event) => {
          if (!(event.metaKey || event.ctrlKey) && focusedAtPress.current) return false;
          const href = safeHref((event.target as HTMLElement | null)?.closest('a')?.getAttribute('href'));
          if (!href) return false;
          window.open(href, '_blank', 'noopener,noreferrer');
          return true;
        },
      },
      onUpdate: ({ editor: e }) => {
        const fn = latest.current.onChange;
        if (!fn) return;
        const doc = e.getJSON() as RichDoc;
        fn(doc, plainText(doc));
      },
      onFocus: () => latest.current.onFocus?.(),
      onBlur: () => latest.current.onBlur?.(),
    },
    [],
  );

  useImperativeHandle(
    ref,
    () => ({
      focus: (position = 'end') => {
        editor.commands.focus(position);
        // Tiptap focuses on the next frame; keys typed before then would land in the previous field.
        editor.view.focus();
      },
      clear: () => void editor.commands.clearContent(true),
      setContent: (doc) => void editor.chain().setMeta('addToHistory', false).setContent((doc as JSONContent | null) ?? '', { emitUpdate: false }).run(),
      getJSON: () => editor.getJSON() as RichDoc,
      isEmpty: () => editor.isEmpty,
      isFocused: () => editor.isFocused,
      getEditor: () => editor,
    }),
    [editor],
  );

  // Escape cancels an edit in place instead of reaching a dialog that would close the whole task.
  const cancellable = !!onCancel;
  useEffect(() => {
    if (!cancellable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !editor.view.dom.contains(e.target as Node)) return;
      if (mentionKey.getState(editor.state)?.active) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      latest.current.onCancel?.();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [cancellable, editor, mentionKey]);

  const empty = useEditorState({ editor, selector: ({ editor: e }) => e.isEmpty });
  const active = focusWithin || linkOpen;

  return (
    <div
      className={cn(
        compact ? 'rounded-xl border border-line bg-panel transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15' : 'relative',
        className,
      )}
      onFocus={() => setFocusWithin(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusWithin(false);
      }}
    >
      <EditorContent editor={editor} />
      {compact ? (
        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <div className={cn('flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]', !active && empty && 'invisible')}>
            <Toolbar editor={editor} linkOpen={linkOpen} setLinkOpen={setLinkOpen} />
          </div>
          {footer}
        </div>
      ) : active ? (
        <div className="mt-1 flex items-center gap-2 animate-in">
          <div className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
            <Toolbar editor={editor} linkOpen={linkOpen} setLinkOpen={setLinkOpen} />
          </div>
          {footer}
        </div>
      ) : (
        // Without its toolbar row the footer floats where that row ended, so a save that finishes
        // after you click away still says so without the page below jumping.
        footer && <div className="absolute top-full right-0 mt-1 flex items-center">{footer}</div>
      )}
    </div>
  );
}
