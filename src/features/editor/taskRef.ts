/**
 * A task chip inside rich text: an inline atom holding the task's id and the title it had when it
 * was linked. Clicking it (or Enter while it is selected) opens the task; RichContent renders the
 * same chip read-only.
 */
import { mergeAttributes, Node } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';

export const TASK_CHIP_CLASS =
  'mx-px inline-flex max-w-full cursor-pointer items-center rounded-md border border-line bg-subtle px-1.5 align-baseline text-[0.92em] text-accent-ink no-underline hover:bg-hover';

export const TaskRef = Node.create<{ onOpen: (id: string) => void }>({
  name: 'taskRef',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { onOpen: () => {} };
  },

  addAttributes() {
    return {
      id: { default: null, parseHTML: (el) => el.getAttribute('data-task-ref') },
      label: { default: '', parseHTML: (el) => el.textContent ?? '' },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-task-ref]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-task-ref': node.attrs.id, class: TASK_CHIP_CLASS, title: 'Open task' }), String(node.attrs.label || 'Task')];
  },

  renderText({ node }) {
    return String(node.attrs.label ?? '');
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const sel = editor.state.selection;
        if (!(sel instanceof NodeSelection) || sel.node.type.name !== this.name) return false;
        this.options.onOpen(String(sel.node.attrs.id));
        return true;
      },
    };
  },
});
