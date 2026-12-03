/**
 * A task's description: edited in place, saved 800ms after typing stops (and at once on blur or
 * when the panel closes). Someone else's edit replaces the text only while you are not editing
 * and have nothing unsaved; otherwise your next save wins.
 */
import { AlertCircle, Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { updateTasks } from '../../data/mutations';
import { findCachedTask } from '../../data/tasks';
import type { RichDoc, Task } from '../../lib/types';
import { Button } from '../../ui/Button';
import { Spinner } from '../../ui/misc';
import { isDocEmpty, RichEditor, sameDoc, type RichEditorHandle } from '../editor/RichEditor';

const SAVE_DELAY_MS = 800;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function TaskDescription({ task, canEdit }: { task: Task; canEdit: boolean }) {
  if (!canEdit) {
    return <RichEditor value={task.description} editable={false} placeholder="No description" />;
  }
  // A fresh editor per task: switching tasks flushes the old one's pending save on unmount.
  return <DescriptionEditor key={task.id} task={task} />;
}

function DescriptionEditor({ task }: { task: Task }) {
  const taskId = task.id;
  const editor = useRef<RichEditorHandle>(null);
  const [state, setState] = useState<SaveState>('idle');

  const dirty = useRef<{ doc: RichDoc; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inFlight = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  // The version our last save produced: anything older that arrives later is a stale refetch.
  const minVersion = useRef(0);
  const latest = useRef(task);
  useEffect(() => {
    latest.current = task;
  });

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = dirty.current;
    if (!next) return;
    dirty.current = null;
    inFlight.current += 1;
    setState('saving');
    // Saves go out one at a time, so an older one can never land after a newer one.
    queue.current = queue.current.then(async () => {
      const empty = isDocEmpty(next.doc);
      const ok = await updateTasks([taskId], { description: empty ? null : next.doc, description_text: empty ? '' : next.text });
      inFlight.current -= 1;
      if (ok) {
        minVersion.current = Math.max(minVersion.current, findCachedTask(taskId)?.version ?? 0);
      } else if (!dirty.current) {
        // Keep the text and let the person retry, rather than snapping back to the server copy.
        dirty.current = next;
      }
      if (inFlight.current === 0) setState(ok ? (dirty.current ? 'idle' : 'saved') : 'error');
    });
  }, [taskId]);

  /** Take someone else's version when it is safe to: not editing, nothing unsaved. */
  const syncFromServer = useCallback(() => {
    const ed = editor.current;
    const current = latest.current;
    if (!ed || ed.isFocused() || dirty.current || inFlight.current > 0) return;
    if (current.version < minVersion.current) return;
    if (!sameDoc(ed.getJSON(), current.description)) ed.setContent(current.description);
  }, []);

  useEffect(syncFromServer, [task.description, task.version, syncFromServer]);

  // Save whatever is pending when the panel closes or the task changes.
  useEffect(() => flush, [flush]);

  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!dirty.current && !inFlight.current) return;
      flush();
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [flush]);

  // "Saved" is a moment of reassurance, not a permanent label.
  useEffect(() => {
    if (state !== 'saved') return;
    const t = setTimeout(() => setState((s) => (s === 'saved' ? 'idle' : s)), 2000);
    return () => clearTimeout(t);
  }, [state]);

  // Shown, not announced: a screen reader would hear it at every pause in typing. Failures are
  // announced (the alert below).
  const status =
    state === 'saving' ? (
      <span className="flex items-center gap-1.5 text-xs whitespace-nowrap text-ink-3">
        <Spinner className="size-3 border-[1.5px]" /> Saving…
      </span>
    ) : state === 'saved' ? (
      <span className="flex items-center gap-1 text-xs whitespace-nowrap text-ink-3">
        <Check size={12} className="text-ok" aria-hidden /> Saved
      </span>
    ) : null;

  return (
    <div className="relative">
      <RichEditor
        ref={editor}
        value={task.description}
        placeholder="Add a description…"
        aria-label="Task description"
        onChange={(doc, text) => {
          // A transaction that leaves the stored text as it was (normalising, an undo back to the
          // start) is not an edit: saving it would only log a change nobody made.
          if (!dirty.current && inFlight.current === 0 && sameDoc(doc, latest.current.description)) return;
          dirty.current = { doc, text };
          if (state === 'error' || state === 'saved') setState('idle');
          clearTimeout(timer.current);
          timer.current = setTimeout(flush, SAVE_DELAY_MS);
        }}
        onBlur={() => {
          flush();
          syncFromServer();
        }}
        footer={status}
      />
      {state === 'error' && (
        <div role="alert" className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
          <AlertCircle size={14} className="shrink-0" />
          <span className="flex-1">Your latest changes to the description aren’t saved yet.</span>
          <Button size="xs" variant="ghost" className="text-danger hover:text-danger" onClick={flush}>
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}
