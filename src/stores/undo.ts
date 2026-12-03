/**
 * Undo for anything destructive or bulk. Each action registers how to reverse itself; the toast's
 * Undo button and Cmd/Ctrl+Z both pop the latest one.
 */
import { toast } from 'sonner';
import { create } from 'zustand';

import { errorMessage } from '../lib/errors';

export type UndoEntry = { id: number; label: string; undo: () => Promise<unknown> };

type UndoState = {
  stack: UndoEntry[];
  /** Registers an undo; returns its id so a failed action can take it back with discard(). */
  push(label: string, undo: () => Promise<unknown>): number;
  discard(id: number): void;
  undoLast(): Promise<void>;
};

let seq = 0;

async function run(entry: UndoEntry) {
  try {
    await entry.undo();
    toast.success(`Undid: ${entry.label.toLowerCase()}`, { duration: 2000 });
  } catch (e) {
    toast.error(errorMessage(e, 'Could not undo that.'));
  }
}

export const useUndo = create<UndoState>((set, get) => ({
  stack: [],
  push(label, undo) {
    const entry: UndoEntry = { id: ++seq, label, undo };
    set({ stack: [...get().stack.slice(-29), entry] });
    toast(label, {
      id: `undo-${entry.id}`,
      duration: 6000,
      action: {
        label: 'Undo',
        onClick: () => {
          set({ stack: get().stack.filter((e) => e.id !== entry.id) });
          void run(entry);
        },
      },
    });
    return entry.id;
  },
  discard(id) {
    set({ stack: get().stack.filter((e) => e.id !== id) });
    toast.dismiss(`undo-${id}`);
  },
  async undoLast() {
    const stack = get().stack;
    const entry = stack[stack.length - 1];
    if (!entry) return;
    set({ stack: stack.slice(0, -1) });
    toast.dismiss(`undo-${entry.id}`);
    await run(entry);
  },
}));
