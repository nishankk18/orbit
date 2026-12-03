/**
 * The automation rule shapes (mirroring the automations migration), the plain-English sentence for
 * a rule, the starter templates and the check run before saving. No React.
 */
import { PRIORITIES, type Status } from '../../lib/types';

export type TriggerType = 'task_created' | 'status_changed' | 'assignee_added' | 'priority_changed' | 'due_date_arrives';
/** status_id / done narrow status_changed, user_id narrows assignee_added, priority narrows priority_changed. */
export type AutomationTrigger = { type: TriggerType; status_id?: string; done?: boolean; user_id?: string; priority?: number };

export type ConditionField = 'status' | 'priority' | 'assignee' | 'tag' | 'due' | 'subtask';
export type AutomationCondition = { field: ConditionField; op: string; value?: string };

export type ActionType = 'set_status' | 'set_priority' | 'add_assignee' | 'remove_assignee' | 'set_due' | 'move_to_list' | 'add_comment' | 'add_tag' | 'create_subtask';
export type AutomationAction = {
  type: ActionType;
  status_id?: string;
  priority?: number;
  user_id?: string;
  days?: number;
  list_id?: string;
  text?: string;
  tag_id?: string;
  title?: string;
};

export type Draft = { name: string; trigger: AutomationTrigger; conditions: AutomationCondition[]; actions: AutomationAction[] };

export const TRIGGERS: { value: TriggerType; label: string }[] = [
  { value: 'task_created', label: 'a task is created' },
  { value: 'status_changed', label: 'the status changes' },
  { value: 'assignee_added', label: 'someone is assigned' },
  { value: 'priority_changed', label: 'the priority changes' },
  { value: 'due_date_arrives', label: 'the due date arrives' },
];

export const CONDITION_FIELDS: { value: ConditionField; label: string; ops: { value: string; label: string; needsValue: boolean }[] }[] = [
  { value: 'status', label: 'status', ops: [{ value: 'is', label: 'is', needsValue: true }, { value: 'is_not', label: 'is not', needsValue: true }] },
  { value: 'priority', label: 'priority', ops: [{ value: 'is', label: 'is', needsValue: true }, { value: 'is_not', label: 'is not', needsValue: true }] },
  {
    value: 'assignee',
    label: 'assignees',
    ops: [
      { value: 'includes', label: 'include', needsValue: true },
      { value: 'excludes', label: 'do not include', needsValue: true },
      { value: 'empty', label: 'are empty', needsValue: false },
      { value: 'not_empty', label: 'are not empty', needsValue: false },
    ],
  },
  { value: 'tag', label: 'tags', ops: [{ value: 'includes', label: 'include', needsValue: true }, { value: 'excludes', label: 'do not include', needsValue: true }] },
  { value: 'due', label: 'due date', ops: [{ value: 'not_empty', label: 'is set', needsValue: false }, { value: 'empty', label: 'is not set', needsValue: false }] },
  { value: 'subtask', label: 'task', ops: [{ value: 'is', label: 'is a subtask', needsValue: false }, { value: 'is_not', label: 'is not a subtask', needsValue: false }] },
];

export const ACTIONS: { value: ActionType; label: string }[] = [
  { value: 'set_status', label: 'set status to' },
  { value: 'set_priority', label: 'set priority to' },
  { value: 'add_assignee', label: 'assign' },
  { value: 'remove_assignee', label: 'unassign' },
  { value: 'set_due', label: 'set due date to' },
  { value: 'move_to_list', label: 'move to list' },
  { value: 'add_comment', label: 'add a comment' },
  { value: 'add_tag', label: 'add tag' },
  { value: 'create_subtask', label: 'create a subtask' },
];

export const PRIORITY_OPTIONS = [{ value: 0, label: 'No priority' }, ...PRIORITIES.map((p) => ({ value: p.value, label: p.label }))];

export function blankAction(type: ActionType): AutomationAction {
  if (type === 'set_due') return { type, days: 1 };
  if (type === 'set_priority') return { type, priority: 1 };
  if (type === 'add_comment') return { type, text: '' };
  if (type === 'create_subtask') return { type, title: '' };
  return { type };
}

export function blankCondition(field: ConditionField): AutomationCondition {
  return { field, op: CONDITION_FIELDS.find((f) => f.value === field)!.ops[0]!.value };
}

export const emptyDraft = (): Draft => ({ name: '', trigger: { type: 'task_created' }, conditions: [], actions: [blankAction('add_assignee')] });

export type Names = {
  status(id?: string): string;
  person(id?: string): string;
  tag(id?: string): string;
  list(id?: string): string;
};

const priorityName = (p?: number | string) => PRIORITY_OPTIONS.find((o) => String(o.value) === String(p))?.label ?? 'a priority';
const days = (n = 0) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `${n} days later`);

export function describeTrigger(t: AutomationTrigger, n: Names): string {
  switch (t.type) {
    case 'task_created':
      return 'a task is created';
    case 'status_changed':
      return t.done ? 'a task is marked done' : t.status_id ? `the status changes to ${n.status(t.status_id)}` : 'the status changes';
    case 'assignee_added':
      return t.user_id ? `${n.person(t.user_id)} is assigned` : 'someone is assigned';
    case 'priority_changed':
      return t.priority != null ? `the priority changes to ${priorityName(t.priority)}` : 'the priority changes';
    case 'due_date_arrives':
      return 'the due date arrives';
  }
}

export function describeCondition(c: AutomationCondition, n: Names): string {
  const field = CONDITION_FIELDS.find((f) => f.value === c.field);
  const op = field?.ops.find((o) => o.value === c.op);
  if (!field || !op) return 'a condition';
  const value = !op.needsValue ? '' : c.field === 'status' ? n.status(c.value) : c.field === 'priority' ? priorityName(c.value) : c.field === 'assignee' ? n.person(c.value) : n.tag(c.value);
  return c.field === 'subtask' ? `the task ${op.label}` : `${field.label} ${op.label}${value ? ' ' + value : ''}`;
}

export function describeAction(a: AutomationAction, n: Names): string {
  switch (a.type) {
    case 'set_status':
      return `set status to ${n.status(a.status_id)}`;
    case 'set_priority':
      return `set priority to ${priorityName(a.priority)}`;
    case 'add_assignee':
      return `assign ${n.person(a.user_id)}`;
    case 'remove_assignee':
      return `unassign ${n.person(a.user_id)}`;
    case 'set_due':
      return `set the due date to ${days(a.days)}`;
    case 'move_to_list':
      return `move it to ${n.list(a.list_id)}`;
    case 'add_comment':
      return `comment “${(a.text ?? '').length > 40 ? a.text!.slice(0, 40) + '…' : a.text}”`;
    case 'add_tag':
      return `add the tag ${n.tag(a.tag_id)}`;
    case 'create_subtask':
      return `create the subtask “${a.title}”`;
  }
}

/** "When a task is created and priority is Urgent, assign Sam and set the due date to tomorrow." */
export function describe(d: Pick<Draft, 'trigger' | 'conditions' | 'actions'>, n: Names): string {
  const conds = d.conditions.map((c) => describeCondition(c, n));
  const acts = d.actions.map((a) => describeAction(a, n));
  const join = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const sentence = `When ${describeTrigger(d.trigger, n)}${conds.length ? ` and ${join(conds)}` : ''}, ${join(acts)}`;
  // A quoted comment that ends its own sentence already ends this one.
  return /[.!?]”$/.test(sentence) ? sentence : `${sentence}.`;
}

/** What still needs filling in before the rule can be saved, in plain English, or null. */
export function problem(d: Draft): string | null {
  if (!d.name.trim()) return 'Give the automation a name.';
  if (d.trigger.type === 'status_changed' && !d.trigger.done && d.trigger.status_id === '') return 'Choose the status that starts this automation.';
  for (const c of d.conditions) {
    const op = CONDITION_FIELDS.find((f) => f.value === c.field)?.ops.find((o) => o.value === c.op);
    if (!op || (op.needsValue && !c.value)) return `Finish the condition on ${c.field === 'due' ? 'the due date' : c.field}.`;
  }
  if (!d.actions.length) return 'Add at least one action.';
  for (const a of d.actions) {
    if ((a.type === 'set_status' && !a.status_id) || ((a.type === 'add_assignee' || a.type === 'remove_assignee') && !a.user_id) || (a.type === 'move_to_list' && !a.list_id) || (a.type === 'add_tag' && !a.tag_id))
      return `Finish the “${ACTIONS.find((x) => x.value === a.type)!.label}” action.`;
    if (a.type === 'add_comment' && !a.text?.trim()) return 'Write the comment to add.';
    if (a.type === 'create_subtask' && !a.title?.trim()) return 'Name the subtask to create.';
    if (a.type === 'set_due' && !(Number.isInteger(a.days) && a.days! >= 0 && a.days! <= 3650)) return 'Set the due date between 0 and 3650 days ahead.';
  }
  return null;
}

export type Preset = { id: string; title: string; draft: Draft };

/** Starter rules. Blanks the scope cannot fill (a status called Review, say) are left for the person. */
export function presets(me: string, statuses: Status[]): Preset[] {
  const review = statuses.find((s) => /review/i.test(s.name));
  const active = statuses.find((s) => s.category === 'active');
  return [
    {
      id: 'assign-me',
      title: 'Assign new tasks to me',
      draft: { name: 'Assign new tasks to me', trigger: { type: 'task_created' }, conditions: [], actions: [{ type: 'add_assignee', user_id: me }] },
    },
    {
      id: 'done-check',
      title: 'When a task is done, remind about subtasks',
      draft: {
        name: 'Check subtasks when done',
        trigger: { type: 'status_changed', done: true },
        conditions: [],
        actions: [{ type: 'add_comment', text: 'Marked done. Check that every subtask is finished too.' }],
      },
    },
    {
      id: 'review',
      title: 'When moved to review, assign a reviewer',
      draft: {
        name: 'Assign a reviewer',
        trigger: { type: 'status_changed', status_id: review?.id ?? '' },
        conditions: [],
        actions: [{ type: 'add_assignee' }, { type: 'add_comment', text: 'Ready for review.' }],
      },
    },
    {
      id: 'due-urgent',
      title: 'When the due date arrives, make it urgent',
      draft: { name: 'Escalate on the due date', trigger: { type: 'due_date_arrives' }, conditions: [], actions: [{ type: 'set_priority', priority: 1 }] },
    },
    {
      id: 'assigned-start',
      title: 'When someone is assigned, start the work',
      draft: {
        name: 'Start work when assigned',
        trigger: { type: 'assignee_added' },
        conditions: [{ field: 'status', op: 'is_not', value: active?.id }].filter((c) => c.value) as AutomationCondition[],
        actions: active ? [{ type: 'set_status', status_id: active.id }] : [{ type: 'set_status' }],
      },
    },
    {
      id: 'urgent-due',
      title: 'Urgent tasks are due tomorrow',
      draft: {
        name: 'Urgent tasks are due tomorrow',
        trigger: { type: 'priority_changed', priority: 1 },
        conditions: [{ field: 'due', op: 'empty' }],
        actions: [{ type: 'set_due', days: 1 }],
      },
    },
  ];
}
