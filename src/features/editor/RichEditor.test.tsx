// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { createRef } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { FieldEnv } from '../fields/env';
import type { RichDoc } from '../../lib/types';
import { RichEditor, type RichEditorHandle } from './RichEditor';

vi.mock('../../lib/supabase', () => ({ supabase: {}, db: {} }));
vi.mock('../fields/env', () => ({
  useFieldEnv: () =>
    ({
      me: 'u-me',
      people: [
        { id: 'u-me', display_name: 'Jordan Diaz', email: 'jordan@orbit.test', color: '#888', avatar_url: null },
        { id: 'u-sam', display_name: 'Sam Lee', email: 'sam@orbit.test', color: '#f00', avatar_url: null },
        { id: 'u-alex', display_name: 'Alex Kim', email: 'alex@orbit.test', color: '#0f0', avatar_url: null },
      ],
    }) as unknown as FieldEnv,
}));

// jsdom has no layout; ProseMirror measures ranges when it scrolls the selection into view.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

afterEach(cleanup);

const doc = (text: string): RichDoc => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
type EditorDom = HTMLElement & { editor: { state: { doc: { content: { size: number } } }; commands: { setTextSelection(pos: number): boolean } } };
const content = () => document.querySelector('.ProseMirror') as EditorDom;

describe('RichEditor', () => {
  it('shows its initial content in an accessible text box', () => {
    render(<RichEditor value={doc('Hello there')} aria-label="Description" />);
    const box = screen.getByRole('textbox', { name: 'Description' });
    expect(box.getAttribute('contenteditable')).toBe('true');
    expect(box.textContent).toBe('Hello there');
    expect(box.className).toContain('prose-orbit');
  });

  it('submits with Cmd/Ctrl+Enter, handing over the document and its text', () => {
    const onSubmit = vi.fn();
    render(<RichEditor value={doc('Ship it')} onSubmit={onSubmit} compact />);
    // jsdom is not a Mac, so Mod is Ctrl.
    fireEvent.keyDown(content(), { key: 'Enter', ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]![1]).toBe('Ship it');
    expect((onSubmit.mock.calls[0]![0] as RichDoc).type).toBe('doc');
  });

  it('replaces content through the handle without reporting a change', () => {
    const onChange = vi.fn();
    const ref = createRef<RichEditorHandle>();
    render(<RichEditor ref={ref} value={doc('Old')} onChange={onChange} />);
    act(() => ref.current!.setContent(doc('From someone else')));
    expect(content().textContent).toBe('From someone else');
    expect(onChange).not.toHaveBeenCalled();
    act(() => ref.current!.clear());
    expect(ref.current!.isEmpty()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![1]).toBe('');
  });

  it('suggests people after @ and inserts a mention node', async () => {
    const ref = createRef<RichEditorHandle>();
    const onChange = vi.fn();
    render(<RichEditor ref={ref} value={null} onChange={onChange} compact />);
    act(() => {
      ref.current!.setContent(doc('Ping @sa'));
      // A caret right after "@sa", without focus() (which defers work to a frame jsdom cannot lay out).
      const editor = content().editor;
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    const list = await screen.findByRole('listbox', { name: 'Mention someone' });
    expect(list.textContent).toContain('Sam Lee');
    expect(list.textContent).not.toContain('Alex Kim');
    // Tiptap collapses the DOM selection after inserting; a focused browser editor always has one.
    const range = document.createRange();
    range.selectNodeContents(content());
    window.getSelection()!.addRange(range);
    fireEvent.keyDown(content(), { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    const json = ref.current!.getJSON();
    const para = json.content![0]!;
    expect(para.content!.some((n) => n.type === 'mention' && n.attrs?.id === 'u-sam' && n.attrs?.label === 'Sam Lee')).toBe(true);
    expect(onChange.mock.calls.at(-1)![1]).toBe('Ping @Sam Lee');
  });

  it('renders read-only documents without an editor and drops unsafe links', () => {
    const body: RichDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'safe', marks: [{ type: 'link', attrs: { href: 'https://orbit.app' } }] },
            { type: 'text', text: ' and ' },
            { type: 'text', text: 'unsafe', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] },
          ],
        },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'done' }] }] }] },
      ],
    };
    const { container } = render(<RichEditor value={body} editable={false} />);
    expect(container.querySelector('[contenteditable]')).toBeNull();
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute('href')).toBe('https://orbit.app');
    expect(links[0]!.getAttribute('rel')).toContain('noopener');
    expect(container.querySelector('li[data-checked="true"] input[type="checkbox"]')).not.toBeNull();
  });

  it('keeps the toolbar to one tab stop and moves through it with the arrow keys', () => {
    render(<RichEditor value={doc('Hello')} compact />);
    const buttons = within(screen.getByRole('toolbar', { name: 'Formatting' })).getAllByRole('button');
    expect(buttons).toHaveLength(8);
    expect(buttons.filter((b) => b.tabIndex === 0)).toEqual([buttons[0]]);
    act(() => buttons[0]!.focus());
    fireEvent.keyDown(buttons[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(buttons[1]);
    fireEvent.keyDown(buttons[1]!, { key: 'End' });
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Link/);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(buttons[0]!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(buttons[7]);
    // Tab leaves from wherever you were, and comes back to the same button.
    expect(buttons.filter((b) => b.tabIndex === 0)).toEqual([buttons[7]]);
  });

  it('opens a link on the click that starts editing, and on Cmd/Ctrl-click while editing', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const linked: RichDoc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'spec', marks: [{ type: 'link', attrs: { href: 'https://orbit.app/spec' } }] }] }] };
    render(<RichEditor value={linked} />);
    const view = (content() as unknown as { editor: Editor }).editor.view;
    const link = content().querySelector('a')!;
    // jsdom has no layout for ProseMirror to turn a real click into a position, so the click
    // reaches the editor's handlers the way ProseMirror would hand it over.
    const click = (editing: boolean, mod = false) => {
      vi.spyOn(view, 'hasFocus').mockReturnValue(editing);
      view.props.handleDOMEvents!.mousedown!(view, new MouseEvent('mousedown'));
      const event = new MouseEvent('click', { ctrlKey: mod });
      Object.defineProperty(event, 'target', { value: link });
      return view.props.handleClick!(view, 1, event);
    };
    expect(click(false)).toBe(true);
    expect(open).toHaveBeenLastCalledWith('https://orbit.app/spec', '_blank', 'noopener,noreferrer');
    expect(click(true)).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
    expect(click(true, true)).toBe(true);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('adds a link from the Mod-K popover, refusing addresses it cannot open', async () => {
    const ref = createRef<RichEditorHandle>();
    render(<RichEditor ref={ref} value={null} compact />);
    act(() => {
      ref.current!.setContent(doc('See '));
      const editor = content().editor;
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    fireEvent.keyDown(content(), { key: 'k', ctrlKey: true });
    const input = await screen.findByRole('textbox', { name: 'Link address' });
    fireEvent.change(input, { target: { value: 'javascript:alert(1)' } });
    fireEvent.submit(input.closest('form')!);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(/Enter a web address/)).toBeTruthy();
    fireEvent.change(input, { target: { value: 'example.com' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Link address' })).toBeNull());
    const para = ref.current!.getJSON().content![0]!;
    expect(para.content!.at(-1)).toEqual({ type: 'text', text: 'example.com', marks: [{ type: 'link', attrs: expect.objectContaining({ href: 'https://example.com' }) }] });
    // What is typed next is not part of the link.
    const state = (content() as unknown as { editor: Editor }).editor.state;
    expect((state.storedMarks ?? state.selection.$from.marks()).some((m) => m.type.name === 'link')).toBe(false);
  });

  it('leaves a document that ends in a list alone when the caret moves into it', () => {
    const onChange = vi.fn();
    const listDoc: RichDoc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Steps' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
      ],
    };
    const ref = createRef<RichEditorHandle>();
    render(<RichEditor ref={ref} value={listDoc} onChange={onChange} />);
    // Any transaction used to append an empty paragraph after the list (and report it as an edit).
    act(() => void content().editor.commands.setTextSelection(2));
    expect(ref.current!.getJSON().content).toHaveLength(2);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows the placeholder for an empty read-only document', () => {
    render(<RichEditor value={null} editable={false} placeholder="No description" />);
    expect(screen.getByText('No description')).toBeTruthy();
  });
});
