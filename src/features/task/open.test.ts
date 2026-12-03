import { describe, expect, it } from 'vitest';

import { formatTaskRef, pageTaskRef, parseTaskRef, refMatchesTask, taskPath } from './open';

describe('parseTaskRef', () => {
  it('reads a prefixed number, whatever the prefix', () => {
    expect(parseTaskRef('ORB-123')).toEqual({ number: 123 });
    expect(parseTaskRef('orb-7')).toEqual({ number: 7 });
    expect(parseTaskRef('OLD2-42')).toEqual({ number: 42 });
  });

  it('reads a bare number', () => {
    expect(parseTaskRef('15')).toEqual({ number: 15 });
  });

  it('reads a uuid, normalised to lower case', () => {
    expect(parseTaskRef('3F2504E0-4F89-41D3-9A0C-0305E82C3301')).toEqual({ id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' });
  });

  it('rejects anything else', () => {
    expect(parseTaskRef('')).toBeNull();
    expect(parseTaskRef(undefined)).toBeNull();
    expect(parseTaskRef('ORB-0')).toBeNull();
    expect(parseTaskRef('ORB-')).toBeNull();
    expect(parseTaskRef('-12')).toBeNull();
    expect(parseTaskRef('ORB-12-3')).toBeNull();
    expect(parseTaskRef('hello')).toBeNull();
  });
});

describe('task references', () => {
  it('formats a ref, with a placeholder while the number is being assigned', () => {
    expect(formatTaskRef('ORB', 12)).toBe('ORB-12');
    expect(formatTaskRef('ORB', 0)).toBe('ORB-…');
  });

  it('links by number, or by id before a number exists', () => {
    expect(taskPath('acme', 'ORB', 12, 'x')).toBe('/w/acme/t/ORB-12');
    expect(taskPath('acme', 'ORB', 0, 'abc')).toBe('/w/acme/t/abc');
  });
});

describe('the task page under the panel', () => {
  it('reads the reference of a full task page only', () => {
    expect(pageTaskRef('/w/acme/t/ORB-12')).toBe('ORB-12');
    expect(pageTaskRef('/w/acme/t/ORB-12/')).toBe('ORB-12');
    expect(pageTaskRef('/w/acme/t/3f2504e0-4f89-41d3-9a0c-0305e82c3301')).toBe('3f2504e0-4f89-41d3-9a0c-0305e82c3301');
    expect(pageTaskRef('/w/acme/n/list-1')).toBeNull();
    expect(pageTaskRef('/w/acme/t/ORB-12/extra')).toBeNull();
    expect(pageTaskRef('/w/acme/home')).toBeNull();
  });

  it('matches a page reference to a task by id or by number', () => {
    const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(refMatchesTask('ORB-12', { id, number: 12 })).toBe(true);
    expect(refMatchesTask('12', { id, number: 12 })).toBe(true);
    expect(refMatchesTask('ORB-13', { id, number: 12 })).toBe(false);
    expect(refMatchesTask(id.toUpperCase(), { id })).toBe(true);
    expect(refMatchesTask('ORB-12', { id })).toBe(false);
    expect(refMatchesTask('ORB-12', { id, number: 0 })).toBe(false);
    expect(refMatchesTask('nonsense', { id, number: 12 })).toBe(false);
  });
});
