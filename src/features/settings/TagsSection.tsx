/**
 * Tags: each space has its own set. Rename, recolour, delete and add, applied to the cache at once
 * and put back if the server refuses.
 */
import { Plus, Search, Tags, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { queryClient } from '../../data/queryClient';
import { createTag, deleteTag, updateTag } from '../../data/structure';
import { useTags, useTree, useWs, wsKeys } from '../../data/workspace';
import type { OrbitNode, Tag } from '../../lib/types';
import { Button, IconButton } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/Dialog';
import { EmptyState, Spinner, SWATCHES, Swatches } from '../../ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { useFieldEnv } from '../fields/env';
import { TagChip } from '../fields/pickers';
import { NodeIcon } from '../nodes/NodeIcon';
import { Notice, SectionHeader } from './ui';

const TAG_MAX = 40;

/** Change the cached tags now; returns how to put them back. */
function patchTags(ws: string, fn: (tags: Tag[]) => Tag[]): () => void {
  const key = wsKeys.table(ws, 'tags');
  const prev = queryClient.getQueryData<Tag[]>(key);
  if (prev) queryClient.setQueryData(key, fn(prev));
  return () => {
    if (prev) queryClient.setQueryData(key, prev);
    // The snapshot may predate other changes made meanwhile: let the server settle it.
    void queryClient.invalidateQueries({ queryKey: key });
  };
}

function duplicateIn(tags: readonly Tag[], name: string, except?: string): boolean {
  const n = name.trim().toLowerCase();
  return tags.some((t) => t.id !== except && t.name.toLowerCase() === n);
}

function ColorButton({ tag, disabled, onPick }: { tag: Pick<Tag, 'name' | 'color'>; disabled?: boolean; onPick: (color: string) => void }) {
  const [open, setOpen] = useState(false);
  if (disabled) return <span className="size-4 shrink-0 rounded-full" style={{ background: tag.color }} aria-hidden />;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Colour of ${tag.name || 'new tag'}`} className="size-4 shrink-0 rounded-full ring-offset-2 ring-offset-panel hover:ring-2 hover:ring-line-strong" style={{ background: tag.color }} />
      </PopoverTrigger>
      <PopoverContent className="p-2.5">
        <Swatches
          value={tag.color}
          onChange={(c) => {
            onPick(c);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function TagRow({ tag, siblings, canEdit, onDelete }: { tag: Tag; siblings: readonly Tag[]; canEdit: boolean; onDelete: () => void }) {
  const { workspace } = useWs();
  const [name, setName] = useState<string | null>(null);
  // Escape removes the input, and some browsers send it a blur on the way out: that blur must not save.
  const cancelled = useRef(false);

  async function rename() {
    const next = (name ?? '').trim();
    setName(null);
    if (!next || next === tag.name) return;
    if (duplicateIn(siblings, next, tag.id)) return void toast.error(`This space already has a tag called “${next}”.`);
    const undo = patchTags(workspace.id, (tags) => tags.map((t) => (t.id === tag.id ? { ...t, name: next } : t)));
    try {
      await updateTag(workspace.id, tag.id, { name: next });
    } catch {
      undo();
    }
  }

  async function recolour(color: string) {
    if (color === tag.color) return;
    const undo = patchTags(workspace.id, (tags) => tags.map((t) => (t.id === tag.id ? { ...t, color } : t)));
    try {
      await updateTag(workspace.id, tag.id, { color });
    } catch {
      undo();
    }
  }

  return (
    <li className="group flex h-11 items-center gap-3 px-3">
      <ColorButton tag={tag} disabled={!canEdit} onPick={(c) => void recolour(c)} />
      {canEdit && name !== null ? (
        <input
          autoFocus
          aria-label={`Rename ${tag.name}`}
          value={name}
          maxLength={TAG_MAX}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            if (!cancelled.current) void rename();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              cancelled.current = true;
              setName(null);
            }
          }}
          className="h-7 min-w-0 flex-1 rounded-md border border-accent bg-panel px-1.5 text-[13px] outline-none"
        />
      ) : canEdit ? (
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center text-left"
          aria-label={`Rename ${tag.name}`}
          onClick={() => {
            cancelled.current = false;
            setName(tag.name);
          }}
        >
          <TagChip tag={tag} />
        </button>
      ) : (
        <span className="flex min-w-0 flex-1">
          <TagChip tag={tag} />
        </span>
      )}
      {canEdit && (
        <IconButton label={`Delete ${tag.name}`} className="opacity-60 group-hover:opacity-100 hover:text-danger! focus-visible:opacity-100" onClick={onDelete}>
          <Trash2 size={14} />
        </IconButton>
      )}
    </li>
  );
}

function AddTag({ space, siblings }: { space: OrbitNode; siblings: readonly Tag[] }) {
  const { workspace } = useWs();
  const [name, setName] = useState('');
  const [color, setColor] = useState(() => SWATCHES[siblings.length % SWATCHES.length]!);

  // The box empties at once and the tag shows at once, so the next one can be typed and added
  // while this one saves: Enter is never swallowed. A duplicate is caught against the cache,
  // which already holds the tags still saving.
  async function add() {
    const next = name.trim();
    if (!next) return;
    if (duplicateIn(siblings, next)) return void toast.error(`This space already has a tag called “${next}”.`);
    const temp: Tag = { id: `new-${crypto.randomUUID()}`, workspace_id: workspace.id, space_id: space.id, name: next, color, created_at: new Date().toISOString() };
    const undo = patchTags(workspace.id, (tags) => [...tags, temp].sort((a, b) => a.name.localeCompare(b.name)));
    setName('');
    setColor(SWATCHES[(siblings.length + 1) % SWATCHES.length]!);
    try {
      await createTag(workspace.id, space.id, next, color);
    } catch {
      undo();
      // Give the name back, unless something else has been typed since.
      setName((current) => current || next);
    }
  }

  return (
    <form
      className="flex h-11 items-center gap-3 border-t border-line px-3"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <ColorButton tag={{ name: name || 'new tag', color }} onPick={setColor} />
      <input
        aria-label={`New tag in ${space.name}`}
        placeholder="Add a tag…"
        value={name}
        maxLength={TAG_MAX}
        onChange={(e) => setName(e.target.value)}
        className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-4"
      />
      {name.trim() && (
        <Button type="submit" size="xs" variant="primary" icon={<Plus size={12} />}>
          Add
        </Button>
      )}
    </form>
  );
}

export function TagsSection() {
  const { workspace } = useWs();
  const env = useFieldEnv();
  const tree = useTree(workspace.id);
  const tags = useTags(workspace.id);
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<Tag | null>(null);

  const spaces = useMemo(() => tree.roots.filter((n) => n.kind === 'space'), [tree.roots]);
  const bySpace = useMemo(() => {
    const out = new Map<string, Tag[]>();
    for (const t of tags.data ?? []) {
      const list = out.get(t.space_id) ?? [];
      list.push(t);
      out.set(t.space_id, list);
    }
    for (const list of out.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }, [tags.data]);
  const q = search.trim().toLowerCase();
  const total = tags.data?.length ?? 0;
  const anyEditable = spaces.some((s) => env.perm(s.id) >= 3);

  async function remove(tag: Tag) {
    const undo = patchTags(workspace.id, (list) => list.filter((t) => t.id !== tag.id));
    try {
      await deleteTag(workspace.id, tag.id);
      toast.success(`Deleted “${tag.name}”`);
    } catch {
      undo();
    }
  }

  return (
    <div>
      <SectionHeader title="Tags" description="Each space has its own tags. Changes apply to every task that uses them." />
      {!anyEditable && spaces.length > 0 && <Notice>You can see tags here. Ask someone who can edit a space to change its tags.</Notice>}

      {tags.isLoading || tree.loading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : tags.error ? (
        <EmptyState title="Could not load tags" action={<Button onClick={() => void tags.refetch()}>Try again</Button>} />
      ) : !spaces.length ? (
        <EmptyState icon={<Tags size={20} />} title="No spaces yet">
          Tags belong to spaces. Create a space first.
        </EmptyState>
      ) : (
        <>
          {total > 10 && (
            <label className="relative mb-4 block sm:w-72">
              <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-4" />
              <input
                type="search"
                aria-label="Search tags"
                placeholder="Search tags…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 w-full rounded-lg border border-line bg-panel pr-2 pl-8 text-[13px] outline-none placeholder:text-ink-4 focus:border-accent focus:ring-2 focus:ring-accent/20"
              />
            </label>
          )}
          {spaces.map((space) => {
            const all = bySpace.get(space.id) ?? [];
            const shown = q ? all.filter((t) => t.name.toLowerCase().includes(q)) : all;
            if (q && !shown.length) return null;
            const canEdit = env.perm(space.id) >= 3;
            return (
              <section key={space.id} className="mb-5 overflow-hidden rounded-xl border border-line bg-panel" aria-label={`Tags in ${space.name}`}>
                <div className="flex items-center gap-2 border-b border-line bg-subtle px-3 py-2">
                  <NodeIcon node={space} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{space.name}</span>
                  <span className="shrink-0 text-xs text-ink-4">{all.length === 1 ? '1 tag' : `${all.length} tags`}</span>
                </div>
                {shown.length ? (
                  <ul className="divide-y divide-line">
                    {shown.map((t) => (
                      <TagRow key={t.id} tag={t} siblings={all} canEdit={canEdit && !t.id.startsWith('new-')} onDelete={() => setDeleting(t)} />
                    ))}
                  </ul>
                ) : (
                  <p className="px-3 py-3 text-xs text-ink-3">No tags in this space yet.</p>
                )}
                {canEdit && !q && <AddTag space={space} siblings={all} />}
              </section>
            );
          })}
          {q && !spaces.some((s) => (bySpace.get(s.id) ?? []).some((t) => t.name.toLowerCase().includes(q))) && <p className="py-8 text-center text-[13px] text-ink-3">No tag matches “{search.trim()}”.</p>}
        </>
      )}

      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDeleting(null)}
          danger
          title={`Delete the tag “${deleting.name}”?`}
          description="It is removed from every task that has it. This cannot be undone."
          confirmLabel="Delete tag"
          onConfirm={() => void remove(deleting)}
        />
      )}
    </div>
  );
}
