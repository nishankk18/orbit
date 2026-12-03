/**
 * Everything the view engine needs besides the tasks themselves. Built once per render from the
 * workspace's structure (statuses, members, fields, ...) and passed to every pure engine function,
 * so the engine never touches React, the network or the clock directly.
 */
import type { CustomField, ListGroup, OrbitNode, Profile, Status, StatusCategory, Tag, TaskRow } from '../lib/types';

export type EngineContext = {
  tz: string;
  now: Date;
  me: string | null;
  weekStart: number;
  statuses: Map<string, Status>;
  members: Map<string, Pick<Profile, 'id' | 'display_name' | 'color' | 'avatar_url' | 'email'>>;
  tags: Map<string, Tag>;
  groups: Map<string, ListGroup>;
  nodes: Map<string, OrbitNode>;
  fields: Map<string, CustomField>;
  /** Every task the client holds, by id: parents, relationship targets, rollup sources. */
  tasksById: Map<string, TaskRow>;
};

export const CATEGORY_ORDER: Record<StatusCategory, number> = { todo: 0, active: 1, done: 2, closed: 3 };

export function isDone(task: Pick<TaskRow, 'status_category'>): boolean {
  return task.status_category === 'done' || task.status_category === 'closed';
}

/** Status order: by category (to do → active → done → closed), then the scope's own order. */
export function statusSortKey(status: Status | undefined): string {
  if (!status) return '9';
  return `${CATEGORY_ORDER[status.category]}${status.rank}`;
}

export function memberName(ctx: EngineContext, id: string | null | undefined): string {
  if (!id) return '';
  return ctx.members.get(id)?.display_name || 'Former member';
}

export function emptyContext(overrides: Partial<EngineContext> = {}): EngineContext {
  return {
    tz: 'UTC',
    now: new Date(),
    me: null,
    weekStart: 1,
    statuses: new Map(),
    members: new Map(),
    tags: new Map(),
    groups: new Map(),
    nodes: new Map(),
    fields: new Map(),
    tasksById: new Map(),
    ...overrides,
  };
}
