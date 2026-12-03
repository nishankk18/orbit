/**
 * Orbit's domain types. Rows come straight from Postgres (see supabase/migrations); tasks arrive
 * over the wire without their description (TaskRow) and are fetched whole only for the task panel.
 */
import type { Database, Json } from './database.types';

type Tables = Database['public']['Tables'];
type Row<T extends keyof Tables> = Tables[T]['Row'];

export type { Json };
export type WorkspaceRole = Database['public']['Enums']['workspace_role'];
export type NodeKind = Database['public']['Enums']['node_kind'];
export type StatusCategory = Database['public']['Enums']['status_category'];

export type Workspace = Row<'workspaces'>;
export type Member = Row<'workspace_members'> & { capacity: Capacity };
export type Profile = Row<'profiles'>;
export type AccessGrant = Row<'access_grants'>;
export type Invite = Omit<Row<'invites'>, 'token_hash'>;
export type Status = Row<'statuses'>;
export type ListGroup = Row<'list_groups'>;
export type Tag = Row<'tags'>;
export type Favorite = Row<'favorites'>;
export type Checklist = Row<'checklists'>;
export type ChecklistItem = Row<'checklist_items'>;
export type TaskRelation = Row<'task_relations'>;
export type Attachment = Row<'attachments'>;
export type Comment = Omit<Row<'comments'>, 'body'> & { body: RichDoc };
export type Reaction = Row<'comment_reactions'>;
export type ActivityEvent = Omit<Row<'events'>, 'changes'> & { changes: Record<string, unknown> };
export type Notification = Omit<Row<'notifications'>, 'data'> & { data: NotificationData };

/** Minutes of work per ISO weekday ("1" = Monday). */
export type Capacity = Record<string, number>;

export type NodeSettings = { own_statuses?: boolean; default_view?: string };
export type OrbitNode = Omit<Row<'nodes'>, 'settings'> & { settings: NodeSettings };

/** Tiptap/ProseMirror JSON. */
export type RichDoc = { type: string; content?: RichDoc[]; text?: string; attrs?: Record<string, unknown>; marks?: unknown[] };

export type Recurrence = {
  freq: 'day' | 'week' | 'month' | 'year';
  interval: number;
  /** ISO weekdays (1 = Monday) for weekly rules. */
  weekdays?: number[];
  /** Day of month for monthly rules; -1 is the last day. */
  monthday?: number;
  /** "The 2nd Tuesday": n is 1-4 or -1 (last). */
  nth?: { n: number; weekday: number };
  tz?: string;
  mode: 'on_complete' | 'on_schedule';
  until?: string;
  count?: number;
  spawned?: boolean;
};

type TaskDbRow = Row<'tasks'>;

/** A task as lists, boards and every other view hold it: everything but the description. */
export type TaskRow = Omit<TaskDbRow, 'description' | 'description_text' | 'search' | 'custom' | 'recurrence'> & {
  custom: CustomValues;
  recurrence: Recurrence | null;
};

export type Task = TaskRow & { description: RichDoc | null; description_text: string };

export type CustomValues = Record<string, unknown>;

export type FieldType =
  | 'text'
  | 'long_text'
  | 'number'
  | 'currency'
  | 'percent'
  | 'date'
  | 'dropdown'
  | 'labels'
  | 'people'
  | 'checkbox'
  | 'rating'
  | 'progress'
  | 'url'
  | 'email'
  | 'phone'
  | 'location'
  | 'formula'
  | 'relationship'
  | 'rollup'
  | 'files';

export type FieldOption = { id: string; label: string; color: string };

export type FieldConfig = {
  options?: FieldOption[];
  currency?: string;
  decimals?: number;
  max?: number;
  /** Formula source, with fields referenced as {field-id}. */
  expression?: string;
  format?: 'number' | 'currency' | 'percent' | 'text' | 'date';
  /** Relationship: the list whose tasks it links to (null = anywhere in the workspace). */
  list_id?: string | null;
  /** Rollup: which relationship field to follow, which field to read there, how to combine. */
  relationship_field?: string;
  target_field?: string;
  aggregate?: RollupAggregate;
};

export type RollupAggregate = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'percent_done' | 'list';

export type CustomField = Omit<Row<'custom_fields'>, 'type' | 'config'> & { type: FieldType; config: FieldConfig };

export type ViewType = 'list' | 'board' | 'table' | 'calendar' | 'gantt' | 'workload';

export type SavedView = Omit<Row<'views'>, 'type' | 'config'> & { type: ViewType; config: ViewConfig };

export type SortRule = { field: string; dir: 'asc' | 'desc' };

export type FilterRule = { kind: 'rule'; id: string; field: string; op: string; value?: unknown };
export type FilterGroup = { kind: 'group'; id: string; join: 'and' | 'or'; rules: (FilterRule | FilterGroup)[] };

export type ColumnSetting = { field: string; width?: number; hidden?: boolean };

export type ViewConfig = {
  v: 1;
  filter?: FilterGroup;
  sorts?: SortRule[];
  /** A field id, or 'none'. */
  groupBy?: string;
  columns?: ColumnSetting[];
  showSubtasks?: 'nested' | 'separate' | 'hidden';
  showClosed?: boolean;
  /** Calendar and Gantt: which dates to use. */
  dateField?: 'due_at' | 'start_at';
  calendarMode?: 'month' | 'week';
  ganttZoom?: 'day' | 'week' | 'month' | 'quarter';
  workloadMetric?: 'count' | 'estimate' | 'points';
  workloadSpan?: 'week' | 'two_weeks' | 'month';
  collapsedGroups?: string[];
  meMode?: boolean;
};

export type NotificationData = {
  title?: string;
  ref?: string;
  list_id?: string;
  changes?: Record<string, { from?: unknown; to?: unknown } | unknown>;
};

export const PRIORITIES = [
  { value: 1, label: 'Urgent', color: '#ef4444' },
  { value: 2, label: 'High', color: '#f59e0b' },
  { value: 3, label: 'Normal', color: '#3b82f6' },
  { value: 4, label: 'Low', color: '#94a3b8' },
] as const;

export const PERM = { view: 1, comment: 2, edit: 3, full: 4 } as const;
