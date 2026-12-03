/** Builders for engine and component tests. */
import { emptyContext, type EngineContext } from '../engine/context';
import type { CustomField, OrbitNode, Status, TaskRow } from '../lib/types';

let n = 0;

export function task(overrides: Partial<TaskRow> = {}): TaskRow {
  n += 1;
  return {
    id: overrides.id ?? `t${n}`,
    workspace_id: 'ws',
    list_id: 'list-a',
    parent_id: null,
    group_id: null,
    number: n,
    title: `Task ${n}`,
    has_description: false,
    status_id: 's-todo',
    status_category: 'todo',
    priority: 0,
    start_at: null,
    start_all_day: true,
    due_at: null,
    due_all_day: true,
    estimate_min: null,
    points: null,
    rank: `a${n % 10}`,
    assignee_ids: [],
    watcher_ids: [],
    tag_ids: [],
    custom: {},
    recurrence: null,
    checklist_total: 0,
    checklist_done: 0,
    comment_count: 0,
    attachment_count: 0,
    time_tracked_min: 0,
    completed_at: null,
    archived_at: null,
    created_by: null,
    created_at: '2026-10-01T12:00:00Z',
    updated_at: '2026-10-01T12:00:00Z',
    deleted_at: null,
    deleted_by: null,
    delete_batch: null,
    version: 1,
    ...overrides,
  };
}

export function status(id: string, name: string, category: Status['category'], rank: string): Status {
  return { id, workspace_id: 'ws', scope_id: 'space', name, color: '#999', category, rank, created_at: '' };
}

export function field(overrides: Partial<CustomField> & Pick<CustomField, 'id' | 'type'>): CustomField {
  return {
    workspace_id: 'ws',
    scope_id: null,
    name: overrides.id,
    description: '',
    config: {},
    rank: 'a0',
    created_by: null,
    created_at: '',
    updated_at: '',
    ...overrides,
  };
}

export function node(overrides: Partial<OrbitNode> & Pick<OrbitNode, 'id' | 'kind'>): OrbitNode {
  return {
    workspace_id: 'ws',
    parent_id: null,
    name: overrides.id,
    description: '',
    color: null,
    icon: null,
    rank: 'a0',
    is_private: false,
    ancestor_ids: [],
    private_path: [],
    settings: {},
    created_by: null,
    created_at: '',
    updated_at: '',
    archived_at: null,
    deleted_at: null,
    deleted_by: null,
    delete_batch: null,
    version: 1,
    ...overrides,
  };
}

/** Thursday 8 October 2026, 11am in New York. */
export const NOW = new Date('2026-10-08T15:00:00Z');

export function context(overrides: Partial<EngineContext> = {}): EngineContext {
  const statuses = [
    status('s-todo', 'To do', 'todo', 'a0'),
    status('s-doing', 'In progress', 'active', 'a1'),
    status('s-done', 'Done', 'done', 'a2'),
  ];
  return emptyContext({
    tz: 'America/New_York',
    now: NOW,
    me: 'u-me',
    statuses: new Map(statuses.map((s) => [s.id, s])),
    members: new Map([
      ['u-me', { id: 'u-me', display_name: 'Alex Rivera', color: '#f00', avatar_url: null, email: 'alex@x.test' }],
      ['u-sam', { id: 'u-sam', display_name: 'Sam Lee', color: '#0f0', avatar_url: null, email: 'sam@x.test' }],
    ]),
    ...overrides,
  });
}
