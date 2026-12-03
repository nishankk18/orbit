import { describe, expect, it } from 'vitest';

import { batchMatches, batchTitle, daysLeft, describeRest, groupTrash, resolveBatch, type TrashNode, type TrashTask } from './batches';

function tnode(o: Partial<TrashNode> & Pick<TrashNode, 'id' | 'kind'>): TrashNode {
  return { name: o.id, color: null, icon: null, parent_id: null, ancestor_ids: [], deleted_at: '2026-10-05T10:00:00Z', deleted_by: 'u1', delete_batch: 'b-space', ...o };
}

let n = 0;
function ttask(o: Partial<TrashTask> & Pick<TrashTask, 'id'>): TrashTask {
  n += 1;
  return { title: o.id, list_id: 'list', parent_id: null, number: n, deleted_at: '2026-10-07T10:00:00Z', deleted_by: 'u2', delete_batch: 'b-tasks', ...o };
}

describe('groupTrash', () => {
  const space = tnode({ id: 'space', kind: 'space', name: 'Marketing' });
  const folder = tnode({ id: 'folder', kind: 'folder', parent_id: 'space', ancestor_ids: ['space'] });
  const list1 = tnode({ id: 'l1', kind: 'list', parent_id: 'folder', ancestor_ids: ['space', 'folder'] });
  const list2 = tnode({ id: 'l2', kind: 'list', parent_id: 'space', ancestor_ids: ['space'] });
  const lone = tnode({ id: 'lone', kind: 'list', name: 'Backlog', parent_id: 'live-space', ancestor_ids: ['live-space'], delete_batch: 'b-list', deleted_at: '2026-10-06T10:00:00Z' });

  it('lists only the top-level node of a batch and counts what was inside', () => {
    const batches = groupTrash([folder, list1, space, list2, lone], [], new Map([['b-space', 120], ['b-list', 3]]));
    expect(batches.map((b) => b.id)).toEqual(['b-list', 'b-space']);
    const big = batches[1]!;
    expect(big.nodes.map((x) => x.id)).toEqual(['space']);
    expect(big.nodeCounts).toEqual({ space: 1, folder: 1, list: 2, doc: 0 });
    expect(big.taskCount).toBe(120);
    expect(describeRest(big)).toBe('1 folder, 2 lists and 120 tasks');
    expect(batchTitle(big)).toBe('Marketing');
    expect(describeRest(batches[0]!)).toBe('3 tasks');
  });

  it('lists top-level tasks per batch and counts their subtasks', () => {
    const a = ttask({ id: 'a', title: 'Fix login' });
    const sub = ttask({ id: 'sub', parent_id: 'a' });
    const subsub = ttask({ id: 'subsub', parent_id: 'sub' });
    // A subtask whose parent is in a different batch stands on its own.
    const stray = ttask({ id: 'stray', parent_id: 'elsewhere', delete_batch: 'b-other', deleted_at: '2026-10-08T09:00:00Z' });
    const batches = groupTrash([], [subsub, sub, a, stray]);
    expect(batches.map((b) => b.id)).toEqual(['b-other', 'b-tasks']);
    const main = batches[1]!;
    expect(main.tasks.map((t) => t.id)).toEqual(['a']);
    expect(main.taskCount).toBe(3);
    expect(describeRest(main)).toBe('2 subtasks');
    expect(batchTitle(main)).toBe('Fix login');
    expect(describeRest(batches[0]!)).toBe('');
  });

  it('names multi-item batches by count', () => {
    const batches = groupTrash([], [ttask({ id: 'x' }), ttask({ id: 'y' }), ttask({ id: 'z' })]);
    expect(batchTitle(batches[0]!)).toBe('3 tasks');
    expect(batches[0]!.deletedBy).toBe('u2');
  });

  it('ignores rows without a batch', () => {
    expect(groupTrash([tnode({ id: 's', kind: 'space', delete_batch: null })], [ttask({ id: 't', delete_batch: null })])).toEqual([]);
  });
});

describe('retention', () => {
  it('counts down from thirty days', () => {
    const now = new Date('2026-10-08T12:00:00Z');
    expect(daysLeft('2026-10-08T11:00:00Z', now)).toBe(30);
    expect(daysLeft('2026-10-01T12:00:00Z', now)).toBe(23);
    expect(daysLeft('2026-08-01T12:00:00Z', now)).toBe(0);
  });

  it('never says more than thirty days, even for a deletion stamped after the clock it is read with', () => {
    const now = new Date('2026-10-08T12:00:00Z');
    expect(daysLeft('2026-10-08T12:00:30Z', now)).toBe(30);
    expect(daysLeft('2026-10-09T12:00:00Z', now)).toBe(30);
  });
});

describe('batchMatches', () => {
  it('matches names, titles and location', () => {
    const [batch] = groupTrash([], [ttask({ id: 't', title: 'Write the brief' })]);
    expect(batchMatches(batch!, '', () => '')).toBe(true);
    expect(batchMatches(batch!, 'BRIEF', () => '')).toBe(true);
    expect(batchMatches(batch!, 'roadmap', () => 'Product / Roadmap')).toBe(true);
    expect(batchMatches(batch!, 'nothing', () => 'Product / Roadmap')).toBe(false);
  });
});

describe('resolveBatch', () => {
  const live = (id: string, name: string, ancestors: string[] = []) => ({ id, name, ancestor_ids: ancestors, deleted_at: null, delete_batch: null });
  const gone = (id: string, name: string, batch: string, ancestors: string[] = []) => ({ id, name, ancestor_ids: ancestors, deleted_at: '2026-10-05T10:00:00Z', delete_batch: batch });
  const nodes = new Map(
    [live('space', 'Product'), live('folder', 'Web', ['space']), gone('old', 'Old folder', 'b-old', ['space']), gone('backlog', 'Backlog', 'b-list', ['space', 'old']), live('roadmap', 'Roadmap', ['space', 'folder'])].map((n) => [n.id, n]),
  );
  const viewer = { me: 'u1', isAdmin: false, workspaceName: 'Acme' };
  const canEdit = () => 3;

  it('names where a node was and blocks it while its parent is in another batch', () => {
    const [batch] = groupTrash([tnode({ id: 'backlog', kind: 'list', name: 'Backlog', parent_id: 'old', ancestor_ids: ['space', 'old'], delete_batch: 'b-list', deleted_by: 'u1' })], []);
    const info = resolveBatch(batch!, nodes, viewer, canEdit);
    expect(info.location).toBe('Product / Old folder');
    expect(info.blocked).toBe('“Old folder” is in Trash too. Restore it first.');
    expect(info).toMatchObject({ canRestore: true, canPurge: true });
  });

  it('does not block a node whose parent went in the same batch', () => {
    const [batch] = groupTrash([tnode({ id: 'old', kind: 'folder', name: 'Old folder', parent_id: 'space', ancestor_ids: ['space'], delete_batch: 'b-old' })], []);
    expect(resolveBatch(batch!, nodes, viewer, canEdit)).toMatchObject({ location: 'Product', blocked: null });
    const [space] = groupTrash([tnode({ id: 'gone-space', kind: 'space', delete_batch: 'b-space' })], []);
    expect(resolveBatch(space!, nodes, viewer, canEdit).location).toBe('Acme');
  });

  it('blocks tasks whose list is in Trash and names their list', () => {
    const [inGone] = groupTrash([], [ttask({ id: 't1', list_id: 'backlog' })]);
    expect(resolveBatch(inGone!, nodes, viewer, canEdit)).toMatchObject({ location: 'Product / Old folder / Backlog', blocked: 'Its list “Backlog” is in Trash. Restore the list first.' });
    const [inLive] = groupTrash([], [ttask({ id: 't2', list_id: 'roadmap', delete_batch: 'b2' })]);
    expect(resolveBatch(inLive!, nodes, viewer, canEdit)).toMatchObject({ location: 'Product / Web / Roadmap', blocked: null });
    const [spread] = groupTrash([], [ttask({ id: 't3', list_id: 'roadmap', delete_batch: 'b3' }), ttask({ id: 't4', list_id: 'elsewhere', delete_batch: 'b3' })]);
    expect(resolveBatch(spread!, nodes, viewer, canEdit).location).toBe('2 lists');
  });

  it('mirrors who may restore and purge', () => {
    const [batch] = groupTrash([], [ttask({ id: 't5', list_id: 'roadmap', delete_batch: 'b5', deleted_by: 'u2' })]);
    expect(resolveBatch(batch!, nodes, viewer, () => 2)).toMatchObject({ canRestore: false, canPurge: false });
    expect(resolveBatch(batch!, nodes, { ...viewer, isAdmin: true }, () => 4)).toMatchObject({ canRestore: true, canPurge: true });
    expect(resolveBatch(batch!, nodes, { ...viewer, me: 'u2' }, canEdit).canPurge).toBe(true);
  });
});
