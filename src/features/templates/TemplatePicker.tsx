/**
 * "Use a template" in the create dialog: the workspace's saved templates of this kind, then the
 * built-in gallery. A listbox: arrow keys move, the choice is the selected option.
 */
import { Check, LayoutTemplate } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';

import { useTemplates, type TemplateKind } from '../../data/templates';
import { cn } from '../../lib/cn';
import { Spinner } from '../../ui/misc';
import { GALLERY, type GalleryId } from './gallery';

export type TemplateChoice = { type: 'saved'; id: string; name: string } | { type: 'gallery'; id: GalleryId; name: string };

type Option = TemplateChoice & { key: string; description: string; emoji?: string };

export function TemplatePicker({ ws, kind, value, onChange }: { ws: string; kind: TemplateKind; value: TemplateChoice | null; onChange: (c: TemplateChoice) => void }) {
  const saved = useTemplates(ws);
  const listRef = useRef<HTMLDivElement>(null);
  const mine: Option[] = (saved.data ?? []).filter((t) => t.kind === kind).map((t) => ({ type: 'saved', id: t.id, name: t.name, key: `saved:${t.id}`, description: t.description }));
  const gallery: Option[] = GALLERY.map((g) => ({ type: 'gallery', id: g.id, name: g.name, key: `gallery:${g.id}`, description: g.description, emoji: g.emoji }));
  const all = [...mine, ...gallery];
  const selectedKey = value ? `${value.type}:${value.id}` : null;

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = all.findIndex((o) => o.key === selectedKey);
    const next = all[Math.min(all.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    onChange(next);
    listRef.current?.querySelector<HTMLElement>(`[data-key="${next.key}"]`)?.focus();
  }

  const row = (o: Option) => {
    const selected = o.key === selectedKey;
    return (
      <button
        type="button"
        role="option"
        aria-selected={selected}
        key={o.key}
        data-key={o.key}
        tabIndex={selected || (!selectedKey && o === all[0]) ? 0 : -1}
        onClick={() => onChange(o)}
        className={cn('flex w-full items-start gap-3 rounded-xl border p-2.5 text-left transition-colors', selected ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}
      >
        <span className="flex size-6 shrink-0 items-center justify-center text-lg leading-none">{o.emoji ?? <LayoutTemplate size={16} className="text-ink-3" />}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{o.name}</span>
          {o.description && <span className="block text-xs text-ink-3">{o.description}</span>}
        </span>
        {selected && <Check size={16} className="mt-0.5 shrink-0 text-accent" />}
      </button>
    );
  };

  return (
    <div ref={listRef} role="listbox" aria-label="Templates" onKeyDown={onKeyDown} className="space-y-3">
      <div>
        <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">Your templates</div>
        {saved.isPending ? (
          <div className="flex h-10 items-center justify-center">
            <Spinner />
          </div>
        ) : saved.error ? (
          <p className="text-xs text-danger">Couldn’t load your templates. The gallery below still works.</p>
        ) : mine.length ? (
          <div className="space-y-1.5">{mine.map(row)}</div>
        ) : (
          <p className="text-xs text-ink-3">None yet. Open any {kind}’s menu and choose “Save as template”.</p>
        )}
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">Gallery</div>
        <div className="space-y-1.5">{gallery.map(row)}</div>
      </div>
    </div>
  );
}
