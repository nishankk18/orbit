import { describe as suite, expect, it } from 'vitest';

import type { Status } from '../../lib/types';
import { describe, emptyDraft, presets, problem, type Names } from './model';

const names: Names = {
  status: (id) => (id === 's-review' ? 'In review' : 'a status'),
  person: (id) => (id === 'me' ? 'you' : 'Sam'),
  tag: () => 'bug',
  list: () => 'Archive',
};

const statuses = [
  { id: 's-todo', name: 'To do', category: 'todo' },
  { id: 's-active', name: 'In progress', category: 'active' },
  { id: 's-review', name: 'In review', category: 'active' },
] as Status[];

suite('describe', () => {
  it('reads as one sentence', () => {
    expect(
      describe(
        {
          trigger: { type: 'status_changed', status_id: 's-review' },
          conditions: [{ field: 'priority', op: 'is', value: '1' }, { field: 'subtask', op: 'is_not' }],
          actions: [{ type: 'add_assignee', user_id: 'sam' }, { type: 'set_due', days: 1 }, { type: 'add_tag', tag_id: 't' }],
        },
        names,
      ),
    ).toBe('When the status changes to In review and priority is Urgent and the task is not a subtask, assign Sam, set the due date to tomorrow and add the tag bug.');
  });

  it('does not double the full stop after a quoted comment', () => {
    expect(describe({ trigger: { type: 'task_created' }, conditions: [], actions: [{ type: 'add_comment', text: 'Hi.' }] }, names)).toBe('When a task is created, comment “Hi.”');
  });

  it('names done and due triggers', () => {
    expect(describe({ trigger: { type: 'status_changed', done: true }, conditions: [], actions: [{ type: 'move_to_list', list_id: 'l' }] }, names)).toBe('When a task is marked done, move it to Archive.');
    expect(describe({ trigger: { type: 'due_date_arrives' }, conditions: [{ field: 'due', op: 'not_empty' }], actions: [{ type: 'set_priority', priority: 0 }] }, names)).toBe(
      'When the due date arrives and due date is set, set priority to No priority.',
    );
  });
});

suite('problem', () => {
  it('asks for a name, then for each blank', () => {
    const d = emptyDraft();
    expect(problem(d)).toBe('Give the automation a name.');
    d.name = 'x';
    expect(problem(d)).toBe('Finish the “assign” action.');
    d.actions = [{ type: 'add_assignee', user_id: 'u' }];
    expect(problem(d)).toBeNull();
    d.conditions = [{ field: 'tag', op: 'includes' }];
    expect(problem(d)).toBe('Finish the condition on tag.');
    d.conditions = [];
    d.actions = [{ type: 'set_due', days: -1 }];
    expect(problem(d)).toBe('Set the due date between 0 and 3650 days ahead.');
    d.actions = [];
    expect(problem(d)).toBe('Add at least one action.');
  });
});

suite('presets', () => {
  it('offers six, filling what the scope can', () => {
    const list = presets('me', statuses);
    expect(list).toHaveLength(6);
    expect(list.find((p) => p.id === 'review')!.draft.trigger.status_id).toBe('s-review');
    expect(list.find((p) => p.id === 'assigned-start')!.draft.actions[0]).toEqual({ type: 'set_status', status_id: 's-active' });
    expect(problem(list.find((p) => p.id === 'assign-me')!.draft)).toBeNull();
    // The reviewer is the person's choice.
    expect(problem(list.find((p) => p.id === 'review')!.draft)).toBe('Finish the “assign” action.');
  });

  it('leaves the review status blank when the scope has none', () => {
    const draft = presets('me', statuses.slice(0, 2)).find((p) => p.id === 'review')!.draft;
    expect(problem({ ...draft, actions: [{ type: 'add_comment', text: 'x' }] })).toBe('Choose the status that starts this automation.');
  });
});
