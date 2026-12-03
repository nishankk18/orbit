/**
 * Comment threads and the comment composer. Every write shows up at once: the comments cache is
 * patched first and the helpers in data/taskParts confirm (or, on failure, refetch and toast).
 */
import { ArrowUp, CheckCircle2, Copy, MoreHorizontal, Pencil, Reply, SmilePlus, Trash2, UserCheck, UserPlus } from 'lucide-react';
import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { queryClient } from '../../data/queryClient';
import { assignComment, deleteComment, editComment, resolveComment, toggleReaction } from '../../data/taskParts';
import { taskKeys, type CommentWithReactions } from '../../data/tasks';
import { relativeTime } from '../../lib/dates';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { db } from '../../lib/supabase';
import type { Profile, RichDoc, TaskRow } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Button, IconButton } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/Dialog';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../../ui/Menu';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { Tooltip } from '../../ui/Tooltip';
import { useFieldEnv } from '../fields/env';
import { PeoplePicker } from '../fields/pickers';
import { docMentions, docText, isDocEmpty, mentionDoc, MOD, RichEditor, sameDoc, type RichEditorHandle } from '../editor/RichEditor';
import { groupReactions, type Thread } from './activityText';

// ---------------------------------------------------------------------------------------------
// Optimistic writes
// ---------------------------------------------------------------------------------------------

type Patch = (list: CommentWithReactions[]) => CommentWithReactions[];

async function optimistic(taskId: string, patch: Patch, write: () => Promise<unknown>): Promise<void> {
  const key = taskKeys.part(taskId, 'comments');
  // A refetch already in flight would land after the patch and undo it.
  await queryClient.cancelQueries({ queryKey: key });
  queryClient.setQueryData<CommentWithReactions[]>(key, (prev) => (prev ? patch(prev) : prev));
  await write();
}

const patchOne =
  (id: string, fields: Partial<CommentWithReactions>): Patch =>
  (list) =>
    list.map((c) => (c.id === id ? { ...c, ...fields } : c));

const isPending = (c: { id: string }) => c.id.startsWith('temp-');

/** The database's limit on a comment's text. */
const MAX_COMMENT_LENGTH = 20_000;

/** Says so (and returns true) when a comment is over the limit, before the server refuses it. */
function tooLong(text: string): boolean {
  if (text.length <= MAX_COMMENT_LENGTH) return false;
  toast.error(`Comments can be up to ${MAX_COMMENT_LENGTH.toLocaleString()} characters. This one has ${text.length.toLocaleString()}.`);
  return true;
}

// An unsent comment survives closing the task (per device), like a draft in a chat app.
const draftKey = (taskId: string) => `orbit.commentDraft.${taskId}`;

function readDraft(taskId: string): RichDoc | null {
  try {
    const raw = localStorage.getItem(draftKey(taskId));
    const doc = raw ? (JSON.parse(raw) as RichDoc) : null;
    return doc?.type === 'doc' && !isDocEmpty(doc) ? doc : null;
  } catch {
    return null;
  }
}

function writeDraft(taskId: string, doc: RichDoc | null): void {
  try {
    if (!doc || isDocEmpty(doc)) localStorage.removeItem(draftKey(taskId));
    else localStorage.setItem(draftKey(taskId), JSON.stringify(doc));
  } catch {
    /* storage full or blocked: the draft lasts as long as the composer */
  }
}

/** Post a comment, showing it in the feed before the server has it. */
export async function postComment(task: TaskRow, me: string, body: RichDoc, opts: { parentId?: string | null; assigneeId?: string | null } = {}): Promise<boolean> {
  const text = docText(body);
  if (!text) return false;
  const key = taskKeys.part(task.id, 'comments');
  const temp: CommentWithReactions = {
    id: `temp-${crypto.randomUUID()}`,
    workspace_id: task.workspace_id,
    list_id: task.list_id,
    task_id: task.id,
    parent_id: opts.parentId ?? null,
    body,
    body_text: text,
    mentions: docMentions(body),
    assignee_id: opts.assigneeId ?? null,
    automation_id: null,
    resolved_at: null,
    resolved_by: null,
    created_by: me,
    created_at: new Date().toISOString(),
    edited_at: null,
    deleted_at: null,
    reactions: [],
  };
  await queryClient.cancelQueries({ queryKey: key });
  queryClient.setQueryData<CommentWithReactions[]>(key, (prev) => [...(prev ?? []), temp]);
  // Inserted here rather than through addComment(): a successful insert returns no rows, which
  // that helper reports as a failure, and the composer would then put the sent text back.
  const { error } = await db.from('comments').insert({ task_id: task.id, body, body_text: text, mentions: temp.mentions, parent_id: temp.parent_id, assignee_id: temp.assignee_id } as never);
  if (error) toast.error(errorMessage(error));
  await queryClient.invalidateQueries({ queryKey: key });
  if (error) queryClient.setQueryData<CommentWithReactions[]>(key, (prev) => prev?.filter((c) => c.id !== temp.id));
  return !error;
}

// ---------------------------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------------------------

const fullDate = new Map<string, Intl.DateTimeFormat>();
function formatFull(iso: string, tz: string): string {
  let f = fullDate.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz });
    } catch {
      // An unknown zone name: the browser's zone is better than no tooltip.
      f = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    }
    fullDate.set(tz, f);
  }
  return f.format(new Date(iso));
}

/** "5m ago", with the exact time in the viewer's zone on hover. */
export function When({ iso, now, className }: { iso: string; now: Date; className?: string }) {
  const { tz } = useFieldEnv();
  return (
    <time dateTime={iso} title={formatFull(iso, tz)} className={cn('whitespace-nowrap text-ink-4', className)}>
      {relativeTime(iso, now)}
    </time>
  );
}

function usePersonName() {
  const env = useFieldEnv();
  return (id: string | null | undefined, you = 'You') => {
    if (!id) return 'Someone';
    if (id === env.me) return you;
    return env.peopleById.get(id)?.display_name || 'Former member';
  };
}

const EMOJIS: [string, string][] = [
  ['👍', 'thumbs up'],
  ['❤️', 'heart'],
  ['🎉', 'party'],
  ['😄', 'smile'],
  ['👀', 'eyes'],
  ['🙏', 'thanks'],
  ['🚀', 'rocket'],
  ['✅', 'check'],
];

function EmojiPicker({ onPick, children }: { onPick: (emoji: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="p-1" align="end">
        <div role="group" aria-label="Pick a reaction" className="grid grid-cols-8 gap-0.5">
          {EMOJIS.map(([emoji, name]) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React with ${name}`}
              title={name}
              onClick={() => {
                onPick(emoji);
                setOpen(false);
              }}
              className="flex size-8 items-center justify-center rounded-md text-[17px] leading-none transition-transform hover:scale-110 hover:bg-hover focus-visible:bg-hover"
            >
              {emoji}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Reactions({ comment, task, canReact }: { comment: CommentWithReactions; task: TaskRow; canReact: boolean }) {
  const env = useFieldEnv();
  const nameOf = usePersonName();
  const groups = useMemo(() => groupReactions(comment.reactions, env.me), [comment.reactions, env.me]);
  if (!groups.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {groups.map((g) => {
        const names = g.users.map((u) => nameOf(u)).join(', ');
        return (
          <Tooltip key={g.emoji} content={names}>
            {/* aria-disabled rather than disabled: a disabled button gets no hover, so viewers
                could not see who reacted. */}
            <button
              type="button"
              aria-pressed={g.mine}
              aria-label={`${g.emoji} ${g.users.length}: ${names}`}
              aria-disabled={!canReact || undefined}
              onClick={() => canReact && void reactTo(task, comment, g.emoji, g.mine, env.me)}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-medium tabular-nums transition-colors',
                g.mine ? 'border-accent/40 bg-accent-soft text-accent-ink' : 'border-line bg-subtle text-ink-2',
                canReact && !g.mine && 'hover:border-line-strong hover:bg-hover',
              )}
            >
              <span className="text-[13px] leading-none">{g.emoji}</span>
              {g.users.length}
            </button>
          </Tooltip>
        );
      })}
      {canReact && (
        <EmojiPicker onPick={(emoji) => void reactTo(task, comment, emoji, groups.find((g) => g.emoji === emoji)?.mine ?? false, env.me)}>
          <button type="button" aria-label="Add reaction" className="inline-flex h-6 w-7 items-center justify-center rounded-full border border-line text-ink-3 transition-colors hover:bg-hover hover:text-ink">
            <SmilePlus size={13} />
          </button>
        </EmojiPicker>
      )}
    </div>
  );
}

function reactTo(task: TaskRow, comment: CommentWithReactions, emoji: string, mine: boolean, me: string) {
  return optimistic(
    task.id,
    (list) =>
      list.map((c) => {
        if (c.id !== comment.id) return c;
        const reactions = mine
          ? c.reactions.filter((r) => !(r.user_id === me && r.emoji === emoji))
          : [...c.reactions, { comment_id: c.id, user_id: me, emoji, created_at: new Date().toISOString(), workspace_id: c.workspace_id, list_id: c.list_id, task_id: c.task_id }];
        return { ...c, reactions };
      }),
    () => toggleReaction(task.id, comment.id, emoji, mine, me),
  );
}

// ---------------------------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------------------------

function AssignChip({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const env = useFieldEnv();
  const person = value ? env.peopleById.get(value) : undefined;
  return (
    <PeoplePicker people={env.people} value={value ? [value] : []} multiple={false} me={env.me} onChange={(ids) => onChange(ids[0] ?? null)}>
      <button
        type="button"
        aria-label={person ? `Assigned to ${person.display_name}; change` : 'Assign to…'}
        className={cn(
          'inline-flex h-7 max-w-[160px] items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
          person ? 'bg-accent-soft text-accent-ink hover:brightness-95' : 'text-ink-3 hover:bg-hover hover:text-ink',
        )}
      >
        {person ? <Avatar person={person} size="xs" tooltip={false} /> : <UserPlus size={14} />}
        <span className={cn('truncate', !person && 'hidden sm:inline')}>{person ? (person.id === env.me ? 'You' : person.display_name) : 'Assign to…'}</span>
      </button>
    </PeoplePicker>
  );
}

export function CommentComposer({
  task,
  parentId = null,
  initial = null,
  autoFocus,
  placeholder = 'Write a comment… (@ to mention)',
  allowAssign = true,
  onCancel,
}: {
  task: TaskRow;
  parentId?: string | null;
  initial?: RichDoc | null;
  autoFocus?: boolean;
  placeholder?: string;
  allowAssign?: boolean;
  onCancel?: () => void;
}) {
  const env = useFieldEnv();
  const editor = useRef<RichEditorHandle>(null);
  // Replies are short-lived and opened on purpose; only the task's main composer keeps a draft.
  const keepDraft = !parentId;
  const [start] = useState(() => initial ?? (keepDraft ? readDraft(task.id) : null));
  const [hasText, setHasText] = useState(() => !isDocEmpty(start));
  const [assignee, setAssignee] = useState<string | null>(null);

  const send = async (doc?: RichDoc) => {
    const ed = editor.current;
    const body = doc ?? ed?.getJSON();
    if (!ed || !body) return;
    const text = docText(body);
    if (!text || tooLong(text)) return;
    const assigneeId = assignee;
    // Clear at once so the next thought can start; put it back if the server says no.
    ed.clear();
    setAssignee(null);
    const ok = await postComment(task, env.me, body, { parentId, assigneeId });
    if (!ok && editor.current?.isEmpty()) {
      editor.current.setContent(body);
      if (keepDraft) writeDraft(task.id, body);
      setHasText(true);
      setAssignee(assigneeId);
    }
  };

  return (
    <RichEditor
      ref={editor}
      compact
      value={start}
      autoFocus={autoFocus}
      placeholder={placeholder}
      aria-label={parentId ? 'Reply' : 'Comment'}
      onChange={(doc, text) => {
        setHasText(!!text);
        if (keepDraft) writeDraft(task.id, doc);
      }}
      onSubmit={(doc) => void send(doc)}
      onCancel={onCancel}
      footer={
        <div className="flex shrink-0 items-center gap-1">
          {allowAssign && <AssignChip value={assignee} onChange={setAssignee} />}
          {onCancel && (
            <Button size="xs" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <button
            type="button"
            aria-label={parentId ? 'Send reply' : 'Send comment'}
            title={`Send (${MOD}Enter)`}
            disabled={!hasText}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void send()}
            className="inline-flex size-7 items-center justify-center rounded-md bg-accent text-white transition-colors hover:bg-accent-hover disabled:bg-muted disabled:text-ink-4"
          >
            <ArrowUp size={15} strokeWidth={2.25} />
          </button>
        </div>
      }
    />
  );
}

function EditComment({ comment, task, onDone }: { comment: CommentWithReactions; task: TaskRow; onDone: () => void }) {
  const editor = useRef<RichEditorHandle>(null);
  const [hasText, setHasText] = useState(true);
  const save = (doc?: RichDoc) => {
    const body = doc ?? editor.current?.getJSON();
    if (!body) return;
    const text = docText(body);
    if (!text || tooLong(text)) return;
    onDone();
    if (sameDoc(body, comment.body)) return;
    void optimistic(task.id, patchOne(comment.id, { body, body_text: text, mentions: docMentions(body), edited_at: new Date().toISOString() }), () => editComment(task.id, comment.id, body));
  };
  return (
    <RichEditor
      ref={editor}
      compact
      autoFocus
      value={comment.body}
      aria-label="Edit comment"
      onChange={(_, text) => setHasText(!!text)}
      onSubmit={(doc) => save(doc)}
      onCancel={onDone}
      className="mt-1"
      footer={
        <div className="flex shrink-0 items-center gap-1">
          <Button size="xs" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button size="xs" variant="primary" disabled={!hasText} onClick={() => save()}>
            Save
          </Button>
        </div>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------
// A comment
// ---------------------------------------------------------------------------------------------

type CardProps = {
  comment: CommentWithReactions;
  task: TaskRow;
  canComment: boolean;
  now: Date;
  reply?: boolean;
  /** A thread's first comment with replies under it: deleting it leaves a placeholder. */
  hasReplies?: boolean;
  onReply?: (author: Profile | undefined) => void;
};

const CommentCard = memo(function CommentCard({ comment, task, canComment, now, reply, hasReplies, onReply }: CardProps) {
  const env = useFieldEnv();
  const nameOf = usePersonName();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (comment.deleted_at) {
    return (
      <div className="flex items-center gap-2 py-0.5 text-xs text-ink-4 italic">
        <Trash2 size={12} aria-hidden /> This comment was deleted
      </div>
    );
  }

  const author = comment.created_by ? env.peopleById.get(comment.created_by) : undefined;
  const mine = comment.created_by === env.me;
  const pending = isPending(comment);
  const perm = env.perm(task.list_id);
  // Mirrors the comments update policy: author, assignee, or edit access to the list.
  const canManage = canComment && (mine || comment.assignee_id === env.me || perm >= 3);
  const canDelete = mine || perm >= 4;
  const resolved = !!comment.resolved_at;
  // Automations post without a person as author.
  const bot = !author && comment.automation_id ? { id: 'automation', display_name: 'Orbit automation', color: '#6366f1' } : undefined;
  // No author and no automation: the person deleted their account.
  const name = mine ? 'You' : author?.display_name || bot?.display_name || (comment.created_by ? 'Former member' : 'Deleted user');

  const resolve = (on: boolean) =>
    void optimistic(task.id, patchOne(comment.id, { resolved_at: on ? new Date().toISOString() : null, resolved_by: on ? env.me : null }), () => resolveComment(task.id, comment.id, on));
  const assign = (id: string | null) => void optimistic(task.id, patchOne(comment.id, { assignee_id: id }), () => assignComment(task.id, comment.id, id));

  return (
    <article aria-label={`Comment by ${name}`} className={cn('group/comment flex gap-2.5', pending && 'opacity-60')} aria-busy={pending || undefined}>
      <Avatar person={author ?? bot} size={reply ? 'sm' : 'md'} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex min-h-7 items-center gap-1.5">
          <span className="truncate text-[13px] font-medium text-ink">{name}</span>
          <When iso={comment.created_at} now={now} className="text-xs" />
          {comment.edited_at && (
            <span className="text-xs text-ink-4" title={`Edited ${relativeTime(comment.edited_at, now)}`}>
              · edited
            </span>
          )}
          {!editing && !pending && (
            <div className="ml-auto flex shrink-0 items-center opacity-0 transition-opacity group-hover/comment:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100">
              {canComment && (
                <EmojiPicker onPick={(emoji) => void reactTo(task, comment, emoji, comment.reactions.some((r) => r.emoji === emoji && r.user_id === env.me), env.me)}>
                  <IconButton label="Add reaction" size="sm">
                    <SmilePlus size={14} />
                  </IconButton>
                </EmojiPicker>
              )}
              {canComment && onReply && (
                <IconButton label="Reply" size="sm" onClick={() => onReply(author)}>
                  <Reply size={14} />
                </IconButton>
              )}
              {canManage && (
                <PeoplePicker people={env.people} value={comment.assignee_id ? [comment.assignee_id] : []} multiple={false} me={env.me} onChange={(ids) => assign(ids[0] ?? null)}>
                  <IconButton label={comment.assignee_id ? 'Reassign comment' : 'Assign comment'} size="sm">
                    <UserPlus size={14} />
                  </IconButton>
                </PeoplePicker>
              )}
              <Menu>
                <MenuTrigger asChild>
                  <IconButton label="More comment actions" size="sm">
                    <MoreHorizontal size={14} />
                  </IconButton>
                </MenuTrigger>
                <MenuContent align="end">
                  {mine && (
                    <MenuItem icon={<Pencil size={14} />} onSelect={() => setEditing(true)}>
                      Edit
                    </MenuItem>
                  )}
                  <MenuItem
                    icon={<Copy size={14} />}
                    onSelect={() => {
                      void navigator.clipboard?.writeText(comment.body_text).then(
                        () => toast.success('Comment copied'),
                        () => toast.error('Could not copy the comment.'),
                      );
                    }}
                  >
                    Copy text
                  </MenuItem>
                  {canDelete && (
                    <>
                      <MenuSeparator />
                      <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setConfirmDelete(true)}>
                        Delete
                      </MenuItem>
                    </>
                  )}
                </MenuContent>
              </Menu>
            </div>
          )}
        </div>

        {comment.assignee_id && (
          <div className={cn('mt-0.5 mb-1 flex items-center gap-2 rounded-lg px-2 py-1 text-xs', resolved ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-ink')}>
            {resolved ? <CheckCircle2 size={13} className="shrink-0" aria-hidden /> : <UserCheck size={13} className="shrink-0" aria-hidden />}
            <span className="min-w-0 flex-1 truncate">
              {resolved ? `Resolved by ${nameOf(comment.resolved_by ?? comment.assignee_id, 'you')}` : `Assigned to ${nameOf(comment.assignee_id, 'you')}`}
            </span>
            {canManage && !pending && (
              <button type="button" onClick={() => resolve(!resolved)} className="shrink-0 rounded px-1.5 py-0.5 font-semibold underline-offset-2 hover:underline">
                {resolved ? 'Reopen' : 'Resolve'}
              </button>
            )}
          </div>
        )}

        {editing ? <EditComment comment={comment} task={task} onDone={() => setEditing(false)} /> : <RichEditor value={comment.body} editable={false} compact />}
        {!pending && <Reactions comment={comment} task={task} canReact={canComment} />}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this comment?"
        description={hasReplies ? 'It will be removed for everyone. Its replies stay, under a note that it was deleted.' : 'It will be removed for everyone.'}
        confirmLabel="Delete"
        danger
        onConfirm={() => void optimistic(task.id, patchOne(comment.id, { deleted_at: new Date().toISOString() }), () => deleteComment(task.id, comment.id))}
      />
    </article>
  );
});

// ---------------------------------------------------------------------------------------------
// A thread
// ---------------------------------------------------------------------------------------------

const VISIBLE_REPLIES = 3;

export const CommentThread = memo(function CommentThread({ thread, task, canComment, now }: { thread: Thread<CommentWithReactions>; task: TaskRow; canComment: boolean; now: Date }) {
  const env = useFieldEnv();
  const [replying, setReplying] = useState<{ key: number; prefill: RichDoc | null } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const replies = thread.replies;
  const hidden = !showAll && replies.length > VISIBLE_REPLIES + 1 ? replies.length - VISIBLE_REPLIES : 0;
  const shown = hidden ? replies.slice(-VISIBLE_REPLIES) : replies;
  const rootDeleted = !!thread.root.deleted_at;

  const me = env.me;
  const startReply = useCallback(
    (author: Profile | undefined) => setReplying((prev) => ({ key: (prev?.key ?? 0) + 1, prefill: author && author.id !== me ? mentionDoc(author) : null })),
    [me],
  );

  return (
    <div className={cn('rounded-xl border border-line bg-panel', !rootDeleted && 'shadow-card')}>
      <div className="px-3 py-2.5">
        <CommentCard comment={thread.root} task={task} canComment={canComment} now={now} hasReplies={replies.length > 0} onReply={startReply} />
      </div>
      {(replies.length > 0 || replying) && (
        <div className="space-y-3 border-t border-line py-2.5 pr-3 pl-8 sm:pl-11">
          {hidden > 0 && (
            <button type="button" onClick={() => setShowAll(true)} className="text-xs font-medium text-accent-ink hover:underline">
              Show {hidden} earlier {hidden === 1 ? 'reply' : 'replies'}
            </button>
          )}
          {shown.map((r) => (
            <CommentCard key={r.id} comment={r} task={task} canComment={canComment} now={now} reply onReply={startReply} />
          ))}
          {replying && canComment && (
            <CommentComposer key={replying.key} task={task} parentId={thread.root.id} initial={replying.prefill} autoFocus placeholder="Reply…" allowAssign={false} onCancel={() => setReplying(null)} />
          )}
        </div>
      )}
    </div>
  );
});
