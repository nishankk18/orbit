/**
 * Inbox quick actions on a notification's task, without opening it: mark the task done, and reply
 * (or comment) inline. Both also mark the notification read.
 */
import { Check, Reply, SendHorizontal } from 'lucide-react';
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { toast } from 'sonner';

import { updateTasks } from '../../data/mutations';
import { addComment } from '../../data/taskParts';
import { findCachedTask } from '../../data/tasks';
import { useWs } from '../../data/workspace';
import type { Notification, RichDoc } from '../../lib/types';
import { Button, IconButton } from '../../ui/Button';
import { MenuItem } from '../../ui/Menu';
import { useFieldEnv } from '../fields/env';
import { completeStatus } from '../home/myWork';
import { triage } from './actions';

/** What the current person may do with this notification's task. */
export function useQuickActions(n: Notification) {
  const env = useFieldEnv();
  const { workspace } = useWs();
  const listId = typeof n.data?.list_id === 'string' ? n.data.list_id : null;
  const perm = n.task_id && listId ? env.perm(listId) : 0;
  const cached = n.task_id ? findCachedTask(n.task_id) : undefined;
  const done = cached?.status_category === 'done' || cached?.status_category === 'closed';
  const isComment = !!n.comment_id;

  const markRead = () => {
    if (!n.read_at) void triage(workspace.id, [n.id], { read_at: new Date().toISOString() });
  };

  return {
    canMarkDone: perm >= 3 && !done,
    canReply: perm >= 2,
    replyLabel: isComment ? 'Reply' : 'Comment',
    markDone() {
      const target = listId ? completeStatus(env.statusesForList(listId)) : undefined;
      if (!n.task_id || !target) {
        toast.error('This list has no done status yet.');
        return;
      }
      markRead();
      // Undo needs the task's previous status, which only a cached task has.
      void updateTasks([n.task_id], { status_id: target.id }, { undo: 'Task completed' }).then((ok) => {
        if (ok && !cached) toast.success('Task marked done');
      });
    },
    async reply(text: string): Promise<boolean> {
      if (!n.task_id) return false;
      // Replies join the thread of the comment they answer: its root, or the comment itself.
      const parent = n.data?.changes?.parent_id;
      const parentId = typeof parent === 'string' ? parent : n.comment_id;
      const ok = await addComment(n.task_id, textDoc(text), { parentId });
      if (ok) {
        markRead();
        toast.success(isComment ? 'Reply sent' : 'Comment added');
      }
      return ok;
    },
  };
}

export type QuickActions = ReturnType<typeof useQuickActions>;

function textDoc(text: string): RichDoc {
  return { type: 'doc', content: text.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) };
}

/** Hover / focus buttons beside the row's own actions (wide screens). */
export function QuickActionButtons({ qa, tabIndex, onReply }: { qa: QuickActions; tabIndex: number; onReply: () => void }) {
  return (
    <>
      {qa.canMarkDone && (
        <IconButton label="Mark task done" tabIndex={tabIndex} onClick={qa.markDone}>
          <Check size={14} />
        </IconButton>
      )}
      {qa.canReply && (
        <IconButton label={qa.replyLabel} tabIndex={tabIndex} onClick={onReply}>
          <Reply size={14} />
        </IconButton>
      )}
    </>
  );
}

/** The same actions in the phone menu. */
export function QuickActionItems({ qa, onReply }: { qa: QuickActions; onReply: () => void }) {
  return (
    <>
      {qa.canMarkDone && (
        <MenuItem icon={<Check size={14} />} onSelect={qa.markDone}>
          Mark task done
        </MenuItem>
      )}
      {qa.canReply && (
        <MenuItem icon={<Reply size={14} />} onSelect={onReply}>
          {qa.replyLabel}
        </MenuItem>
      )}
    </>
  );
}

/** A small composer under the row. Enter sends, Shift+Enter adds a line, Escape cancels. */
export function InlineReply({ qa, onClose }: { qa: QuickActions; onClose: () => void }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const id = useId();

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    const ok = await qa.reply(text.trim());
    setSending(false);
    if (ok) onClose();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      void submit();
      e.preventDefault();
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="relative z-[1] mt-2 flex basis-full items-end gap-2 pl-11">
      <label htmlFor={id} className="sr-only">
        {qa.replyLabel}
      </label>
      <textarea
        id={id}
        autoFocus
        rows={2}
        value={text}
        maxLength={20000}
        disabled={sending}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={qa.replyLabel === 'Reply' ? 'Write a reply…' : 'Write a comment…'}
        className="min-h-9 min-w-0 flex-1 resize-y rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[13px] leading-5 outline-none placeholder:text-ink-4 focus:border-accent"
      />
      <div className="flex shrink-0 gap-1">
        <Button size="sm" variant="ghost" type="button" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" type="submit" disabled={!text.trim() || sending} icon={<SendHorizontal size={14} />}>
          Send
        </Button>
      </div>
    </form>
  );
}
