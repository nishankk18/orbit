/**
 * Every keyboard shortcut, grouped the way people look for them. Rendered straight from the
 * registry in keys.ts, so the list cannot drift from what is actually bound.
 */
import { Search } from 'lucide-react';
import { Fragment, useId, useMemo, useState } from 'react';

import { useUi } from '../../stores/ui';
import { Dialog } from '../../ui/Dialog';
import { bindingText, SHORTCUT_GROUPS, SHORTCUTS, type Shortcut } from './keys';
import { KeyCaps } from './KeyCaps';
import { normalize } from './match';

const FINE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;

/**
 * Every word typed appears in what the shortcut does, its group or its keys ("g", "enter", "⌘").
 * Stricter than the palette's matching: letters scattered across a row would match nearly all.
 */
function matches(shortcut: Shortcut, words: readonly string[]): boolean {
  const text = normalize(`${shortcut.label} ${shortcut.group} ${shortcut.keys.map((k) => `${k} ${bindingText(k)}`).join(' ')}`);
  return words.every((w) => text.includes(w));
}

function Row({ shortcut }: { shortcut: Shortcut }) {
  return (
    <li className="flex min-h-8 items-center gap-3 py-1">
      <span className="min-w-0 flex-1 text-[13px] text-ink-2">{shortcut.label}</span>
      <span className="sr-only">{shortcut.keys.map((k) => bindingText(k)).join(' or ')}</span>
      <span className="flex shrink-0 items-center gap-1.5" aria-hidden>
        {shortcut.keys.map((k, i) => (
          <Fragment key={k}>
            {i > 0 && <span className="text-[11px] text-ink-4">or</span>}
            <KeyCaps binding={k} />
          </Fragment>
        ))}
      </span>
    </li>
  );
}

export default function ShortcutsDialog() {
  const open = useUi((s) => s.shortcutsOpen);
  const setOpen = useUi((s) => s.setShortcuts);
  const [query, setQuery] = useState('');
  const uid = useId();

  const groups = useMemo(() => {
    const words = normalize(query).split(' ').filter(Boolean);
    const shown = SHORTCUTS.filter((s) => matches(s, words));
    return SHORTCUT_GROUPS.map((group, i) => ({ group, id: `${uid}-group-${i}`, items: shown.filter((s) => s.group === group) })).filter((g) => g.items.length);
  }, [query, uid]);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery('');
      }}
      title="Keyboard shortcuts"
      description="Move around Orbit and act on tasks without the mouse."
      className="sm:max-w-2xl"
    >
      <label className="relative mb-4 block">
        <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-4" aria-hidden />
        <input
          // On a touch screen focusing the search would raise the keyboard over the list.
          autoFocus={FINE_POINTER}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search shortcuts"
          aria-label="Search shortcuts"
          className="h-8 w-full rounded-lg border border-line bg-panel pr-2.5 pl-8 text-[13px] text-ink outline-none placeholder:text-ink-4 focus:border-accent focus:ring-2 focus:ring-accent/20 max-sm:text-base"
        />
      </label>
      {groups.length ? (
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {groups.map(({ group, id, items }) => (
            <section key={group} aria-labelledby={id}>
              <h3 id={id} className="mb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                {group}
              </h3>
              <ul className="divide-y divide-line">
                {items.map((s) => (
                  <Row key={s.id} shortcut={s} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <p className="py-6 text-center text-[13px] text-ink-3" role="status">
          No shortcut matches “{query.trim()}”.
        </p>
      )}
    </Dialog>
  );
}
