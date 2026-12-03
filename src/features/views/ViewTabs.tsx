import { BarChart3, Copy, Lock, MoreHorizontal, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { createView, deleteView, updateView } from '../../data/structure';
import { useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { rankAfter } from '../../lib/rank';
import type { SavedView, ViewType } from '../../lib/types';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../../ui/Menu';
import { OVERVIEW_ID } from '../dashboard/logic';
import { carryViewState } from './common';
import { defaultConfig, isVirtual, VIEW_TYPES, viewIcon } from './config';

export function ViewTabs({ views, active, overview = false, nodeId, basePath, canEdit, hasGroups }: { views: SavedView[]; active: SavedView; overview?: boolean; nodeId: string | null; basePath: string; canEdit: boolean; hasGroups: boolean }) {
  const { workspace, me } = useWs();
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState('');
  const picked = useRef(false);
  const activeIndex = overview ? -1 : views.findIndex((v) => v.id === active.id);

  /** The first saved view replaces the defaults, so save the defaults too. */
  async function materialize(): Promise<SavedView[]> {
    if (!views.every(isVirtual)) return views;
    const made: SavedView[] = [];
    for (const v of views) {
      const real = await createView(workspace.id, { node_id: nodeId, type: v.type, name: v.name, config: v.config, rank: v.rank });
      carryViewState(v.id, real.id);
      made.push(real);
    }
    return made;
  }

  async function add(type: ViewType) {
    const existing = await materialize();
    const label = VIEW_TYPES.find((t) => t.type === type)!.label;
    const view = await createView(workspace.id, {
      node_id: nodeId,
      type,
      name: label,
      config: defaultConfig(type, { everything: !nodeId, hasGroups }),
      rank: rankAfter(existing[existing.length - 1]?.rank),
      is_private: !canEdit,
    });
    navigate(`${basePath}/${view.id}`);
  }

  async function duplicate(v: SavedView) {
    const existing = await materialize();
    const view = await createView(workspace.id, { node_id: nodeId, type: v.type, name: `${v.name} copy`, config: v.config, rank: rankAfter(existing[existing.length - 1]?.rank), is_private: !canEdit });
    navigate(`${basePath}/${view.id}`);
  }

  async function rename(v: SavedView) {
    setRenaming(null);
    if (!name.trim() || name === v.name) return;
    if (isVirtual(v)) {
      const made = await materialize();
      const real = made.find((m) => m.type === v.type && m.name === v.name);
      if (real) await updateView(workspace.id, real.id, { name: name.trim() });
    } else await updateView(workspace.id, v.id, { name: name.trim() });
  }

  return (
    <div className="flex items-center gap-0.5 overflow-x-auto px-3 [scrollbar-width:none] md:px-4">
      {/* The tablist holds only tabs (ARIA); "View options" and "+ View" sit outside it and CSS order
          places the options button right after the active tab. */}
      <div role="tablist" className="contents">
        {/* Built in on every page, never saved: it sits where a view id would in the URL. */}
        <div style={{ order: 0 }} className={cn('relative flex shrink-0 items-center', overview && 'after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ink')}>
          <button role="tab" aria-selected={overview} onClick={() => navigate(`${basePath}/${OVERVIEW_ID}`)} className={cn('flex h-9 items-center gap-1.5 rounded-md px-2 text-[13px]', overview ? 'font-medium text-ink' : 'text-ink-3 hover:text-ink')}>
            <BarChart3 size={14} />
            Overview
          </button>
      </div>
      {views.map((v, i) => {
        const Icon = viewIcon(v.type);
        const isActive = !overview && v.id === active.id;
        const mine = v.owner_id === me || isVirtual(v);
        return (
          <div key={v.id} style={{ order: 2 * i + 2 }} className={cn('group relative flex shrink-0 items-center', isActive && 'after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ink')}>
            {renaming === v.id ? (
              <input
                autoFocus
                className="my-1 h-7 w-32 rounded-md border border-accent bg-panel px-2 text-[13px] outline-none"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => void rename(v)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void rename(v);
                  if (e.key === 'Escape') setRenaming(null);
                }}
              />
            ) : (
              <button
                role="tab"
                aria-selected={isActive}
                onClick={() => navigate(`${basePath}/${v.id}`)}
                onDoubleClick={() => {
                  if (!canEdit && !mine) return;
                  setName(v.name);
                  setRenaming(v.id);
                }}
                className={cn('flex h-9 items-center gap-1.5 rounded-md px-2 text-[13px]', isActive ? 'font-medium text-ink' : 'text-ink-3 hover:text-ink')}
              >
                <Icon size={14} />
                {v.name}
                {v.is_private && <Lock size={10} className="text-ink-4" />}
              </button>
            )}
          </div>
        );
      })}
      </div>
      {activeIndex >= 0 && (canEdit || active.owner_id === me || isVirtual(active)) && renaming !== active.id && (
        <div style={{ order: 2 * activeIndex + 3 }} className="flex shrink-0 items-center">
          <Menu modal={false}>
            <MenuTrigger asChild>
              <button aria-label="View options" className="-ml-1 rounded p-0.5 text-ink-4 hover:bg-hover hover:text-ink">
                <MoreHorizontal size={13} />
              </button>
            </MenuTrigger>
            <MenuContent>
              <MenuItem icon={<Pencil size={14} />} onSelect={() => { setName(active.name); setRenaming(active.id); }}>
                Rename
              </MenuItem>
              <MenuItem icon={<Copy size={14} />} onSelect={() => void duplicate(active)}>
                Duplicate
              </MenuItem>
              {!isVirtual(active) && canEdit && (
                <MenuItem icon={active.is_private ? <Users size={14} /> : <Lock size={14} />} onSelect={() => void updateView(workspace.id, active.id, { is_private: !active.is_private })}>
                  {active.is_private ? 'Share with everyone' : 'Make private'}
                </MenuItem>
              )}
              {!isVirtual(active) && views.length > 1 && (
                <>
                  <MenuSeparator />
                  <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => void deleteView(workspace.id, active.id).then(() => navigate(basePath))}>
                    Delete view
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
        </div>
      )}
      <Menu modal={false}>
        <MenuTrigger asChild>
          <button style={{ order: 2 * views.length + 4 }} className="ml-1 flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] text-ink-3 hover:bg-hover hover:text-ink">
            <Plus size={14} /> View
          </button>
        </MenuTrigger>
        <MenuContent
          className="w-72"
          onCloseAutoFocus={(e) => {
            // A new view takes over the page: handing focus back to "+ View" only leaves a stray ring.
            if (!picked.current) return;
            picked.current = false;
            e.preventDefault();
          }}
        >
          <MenuLabel>Add a view</MenuLabel>
          {VIEW_TYPES.map((t) => (
            <MenuItem
              key={t.type}
              className="h-auto py-1.5"
              icon={<t.icon size={15} />}
              onSelect={() => {
                picked.current = true;
                void add(t.type);
              }}
            >
              <span className="block">{t.label}</span>
              <span className="block text-xs text-ink-3">{t.description}</span>
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
    </div>
  );
}
