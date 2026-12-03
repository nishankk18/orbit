import { CalendarDays, ChartGantt, Gauge, List, SquareKanban, Table2, type LucideIcon } from 'lucide-react';

import type { SavedView, ViewConfig, ViewType } from '../../lib/types';

export const VIEW_TYPES: { type: ViewType; label: string; icon: LucideIcon; description: string }[] = [
  { type: 'list', label: 'List', icon: List, description: 'Tasks grouped in sections, with columns' },
  { type: 'board', label: 'Board', icon: SquareKanban, description: 'Kanban columns you drag cards between' },
  { type: 'table', label: 'Table', icon: Table2, description: 'A spreadsheet of every field' },
  { type: 'calendar', label: 'Calendar', icon: CalendarDays, description: 'Tasks on their dates, drag to reschedule' },
  { type: 'gantt', label: 'Gantt', icon: ChartGantt, description: 'A timeline with dependencies' },
  { type: 'workload', label: 'Workload', icon: Gauge, description: "Everyone's capacity, day by day" },
];

export const viewIcon = (type: ViewType): LucideIcon => VIEW_TYPES.find((v) => v.type === type)?.icon ?? List;

export function defaultConfig(type: ViewType, opts: { everything?: boolean; hasGroups?: boolean } = {}): ViewConfig {
  switch (type) {
    case 'list':
      return { v: 1, groupBy: opts.hasGroups ? 'group' : 'status', showSubtasks: 'nested', columns: [{ field: 'assignees' }, { field: 'due_at' }, { field: 'priority' }] };
    case 'board':
      return { v: 1, groupBy: 'status', showSubtasks: 'hidden', columns: [{ field: 'assignees' }, { field: 'due_at' }, { field: 'priority' }, { field: 'tags' }] };
    case 'table':
      return { v: 1, groupBy: opts.hasGroups ? 'group' : 'none', showSubtasks: 'separate' };
    case 'calendar':
      return { v: 1, dateField: 'due_at', calendarMode: 'month', showSubtasks: 'separate', showClosed: true };
    case 'gantt':
      return { v: 1, groupBy: 'none', ganttZoom: 'week', showSubtasks: 'nested', showClosed: true };
    case 'workload':
      return { v: 1, workloadMetric: 'estimate', workloadSpan: 'two_weeks', showSubtasks: 'separate' };
  }
}

/** Views a node shows before anyone saves one. */
export function virtualViews(nodeId: string | null, workspaceId: string, opts: { hasGroups?: boolean } = {}): SavedView[] {
  const base = (type: ViewType, name: string, rank: string): SavedView => ({
    id: `default:${nodeId ?? 'everything'}:${type}`,
    workspace_id: workspaceId,
    node_id: nodeId,
    scope: nodeId ? 'node' : 'everything',
    type,
    name,
    config: defaultConfig(type, { everything: !nodeId, hasGroups: opts.hasGroups }),
    is_private: false,
    owner_id: null,
    rank,
    created_at: '',
    updated_at: '',
  });
  return [base('list', 'List', 'a0'), base('board', 'Board', 'a1')];
}

export const isVirtual = (view: Pick<SavedView, 'id'>) => view.id.startsWith('default:');
