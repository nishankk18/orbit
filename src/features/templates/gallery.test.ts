import { describe, expect, it } from 'vitest';

import { GALLERY, galleryPayload, samplePayload } from './gallery';

describe('galleryPayload', () => {
  it('builds every gallery template as a space, a folder and a list', () => {
    for (const { id } of GALLERY) {
      expect(galleryPayload(id, 'space').root.kind).toBe('space');
      const folder = galleryPayload(id, 'folder').root;
      expect(folder.kind).toBe('folder');
      expect(folder.children?.length).toBeGreaterThan(0);
      const list = galleryPayload(id, 'list').root;
      expect(list.kind).toBe('list');
      expect(list.tasks?.length).toBeGreaterThan(0);
    }
  });

  it('carries the space workflow and fields into a folder or list', () => {
    const list = galleryPayload('crm', 'list').root;
    expect(list.own_statuses).toBe(true);
    expect(list.statuses?.map((s) => s.name)).toContain('Won');
    // Every custom value refers to a field the template brings along.
    const keys = new Set(list.fields?.map((f) => f.key));
    for (const t of list.tasks ?? []) for (const k of Object.keys(t.custom ?? {})) expect(keys.has(k)).toBe(true);
    // The projects space uses the default workflow, so a list made from it inherits instead.
    expect(galleryPayload('projects', 'list').root.own_statuses).toBe(false);
  });
});

describe('samplePayload', () => {
  it('is a marked space with about a dozen tasks, subtasks and a comment', () => {
    const root = samplePayload('me').root;
    expect(root.sample).toBe(true);
    const tasks = root.children![0]!.tasks!;
    expect(tasks).toHaveLength(12);
    expect(tasks.some((t) => t.subtasks?.length)).toBe(true);
    expect(tasks.some((t) => t.comments?.length)).toBe(true);
    expect(tasks.filter((t) => t.assignees?.includes('me')).length).toBeGreaterThan(0);
  });
});
