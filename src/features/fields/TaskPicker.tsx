import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { Check } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { useWs } from '../../data/workspace';
import { supabase } from '../../lib/supabase';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';

type Hit = { id: string; title: string; number: number; list_id: string | null };

/** Search tasks across the workspace (server-side), optionally within one list. */
export function TaskSearch({ selected, onSelect, listId, exclude = [], placeholder = 'Search tasks…' }: { selected: string[]; onSelect: (task: Hit) => void; listId?: string | null; exclude?: string[]; placeholder?: string }) {
  const { workspace } = useWs();
  const [q, setQ] = useState('');
  const results = useQuery({
    queryKey: ['taskSearch', workspace.id, listId ?? '', q],
    queryFn: async (): Promise<Hit[]> => {
      if (!q.trim()) {
        let query = supabase.from('tasks').select('id, title, number, list_id').eq('workspace_id', workspace.id).is('deleted_at', null).order('updated_at', { ascending: false }).limit(12);
        if (listId) query = query.eq('list_id', listId);
        const { data } = await query;
        return data ?? [];
      }
      const { data } = await supabase.rpc('search_workspace', { p_workspace: workspace.id, p_query: q, p_limit: 20 });
      return ((data ?? []) as { kind: string; id: string; title: string; number: number; list_id: string }[])
        .filter((r) => r.kind === 'task' && (!listId || r.list_id === listId))
        .map((r) => ({ id: r.id, title: r.title, number: r.number, list_id: r.list_id }));
    },
    placeholderData: (prev) => prev,
  });
  return (
    <Command shouldFilter={false} loop className="w-80">
      <Command.Input autoFocus value={q} onValueChange={setQ} placeholder={placeholder} className="h-9 w-full border-b border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-ink-4 pointer-coarse:text-base" />
      <Command.List className="max-h-72 overflow-y-auto p-1">
        {(results.data ?? []).filter((r) => !exclude.includes(r.id)).map((r) => (
          <Command.Item key={r.id} value={r.id} onSelect={() => onSelect(r)} className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] outline-none data-[selected=true]:bg-hover">
            <span className="w-14 shrink-0 font-mono text-[11px] text-ink-4">
              {workspace.task_prefix}-{r.number}
            </span>
            <span className="flex-1 truncate">{r.title || 'Untitled'}</span>
            {selected.includes(r.id) && <Check size={14} className="text-accent" />}
          </Command.Item>
        ))}
        {results.data?.length === 0 && <div className="px-2 py-3 text-xs text-ink-3">No tasks found</div>}
      </Command.List>
    </Command>
  );
}

export function TaskPicker({ selected, onToggle, listId, exclude, children, closeOnSelect }: { selected: string[]; onToggle: (task: Hit) => void; listId?: string | null; exclude?: string[]; children: ReactNode; closeOnSelect?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        <TaskSearch
          selected={selected}
          listId={listId}
          exclude={exclude}
          onSelect={(t) => {
            onToggle(t);
            if (closeOnSelect) setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
