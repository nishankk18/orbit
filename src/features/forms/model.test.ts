import { describe, expect, it } from 'vitest';

import type { CustomField } from '../../lib/types';
import { formableFields, questionsFor, toPayload, validateAnswers, type FormQuestionSetting } from './model';

const field = (id: string, type: CustomField['type'], scope_id: string | null = null, config: CustomField['config'] = {}) =>
  ({ id, type, scope_id, name: `Field ${id}`, config }) as CustomField;

const fields = [
  field('team', 'dropdown', 'space', { options: [{ id: 'o1', label: 'Design', color: '#000' }] }),
  field('budget', 'number'),
  field('mail', 'email', 'list'),
  field('who', 'people'),
  field('far', 'text', 'other-space'),
  field('stars', 'rating', null, { max: 3 }),
];

describe('formableFields', () => {
  it('keeps fields a stranger can answer that reach the list', () => {
    expect(formableFields(fields, ['space', 'list']).map((f) => f.id)).toEqual(['team', 'budget', 'mail', 'stars']);
  });
});

describe('questionsFor', () => {
  const settings: FormQuestionSetting[] = [
    { builtin: 'title', label: '', required: false },
    { field_id: 'team', label: 'Which team?', help: '  Pick one ' },
    { field_id: 'gone', label: 'Deleted field' },
    { field_id: 'stars', label: '' },
  ];
  it('fills labels, forces the title required and drops missing fields', () => {
    expect(questionsFor(settings, fields)).toEqual([
      { key: 'title', label: 'Title', help: undefined, required: true, type: 'title' },
      { key: 'team', label: 'Which team?', help: 'Pick one', required: false, type: 'dropdown', options: [{ id: 'o1', label: 'Design', color: '#000' }], max: undefined, currency: undefined },
      { key: 'stars', label: 'Field stars', help: undefined, required: false, type: 'rating', options: undefined, max: 3, currency: undefined },
    ]);
  });
});

describe('answers', () => {
  const qs = questionsFor(
    [
      { builtin: 'title', label: 'Title' },
      { builtin: 'priority', label: 'Priority' },
      { builtin: 'due', label: 'Due' },
      { field_id: 'budget', label: 'Budget', required: true },
      { field_id: 'mail', label: 'Email' },
    ],
    fields,
  );

  it('reports required and malformed answers', () => {
    expect(validateAnswers(qs, { title: '  ', mail: 'nope', due: '12/01/2026' })).toEqual({
      title: 'This question is required.',
      budget: 'This question is required.',
      mail: 'Enter a valid email address.',
      due: 'Enter a valid date.',
    });
    expect(validateAnswers(qs, { title: 'Hi', budget: 'abc' })).toEqual({ budget: 'Enter a number.' });
  });

  it('shapes a payload with numbers as numbers and blanks left out', () => {
    expect(validateAnswers(qs, { title: ' Hi ', budget: '12.5', priority: '2', due: '2026-12-01', mail: '' })).toEqual({});
    expect(toPayload(qs, { title: ' Hi ', budget: '12.5', priority: '2', due: '2026-12-01', mail: '' })).toEqual({ title: 'Hi', budget: 12.5, priority: 2, due: '2026-12-01' });
  });
});

describe('form responses in the inbox and activity feed', () => {
  it('names the form', async () => {
    const { buildSentence } = await import('../inbox/model');
    const { describeEvent } = await import('../task/activityText');
    const env = { actorName: () => 'Someone', statusName: () => undefined, tz: 'UTC', now: new Date() };
    expect(buildSentence({ kind: 'form', actor_id: null, data: { ref: 'ORB-7', title: 'New logo', changes: { form: 'Design requests' } } }, env).text).toBe('Someone submitted “Design requests”: ORB-7 New logo');
    const none = { get: () => undefined };
    expect(describeEvent({ verb: 'submitted', actor_id: null, changes: { form: 'Design requests' } }, { tz: 'UTC', statuses: none, people: none, lists: none, tags: none, fields: none })).toBe('recorded a response to the form “Design requests”');
  });
});
