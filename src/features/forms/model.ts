/**
 * Intake forms as pure functions: which questions a form can ask, how the builder's settings turn
 * into the questions the public page shows (the client twin of private.form_questions), and how
 * answers are checked and shaped for submit_form().
 */
import type { CustomField, FieldOption, FieldType } from '../../lib/types';

export type Builtin = 'title' | 'description' | 'due' | 'priority';

/** One question as stored in forms.fields. */
export type FormQuestionSetting = ({ builtin: Builtin; field_id?: never } | { field_id: string; builtin?: never }) & {
  label: string;
  required?: boolean;
  help?: string;
};

export type QuestionType = Builtin | FieldType;

/** A question as the public page renders it. key is the builtin name or the custom field id. */
export type Question = {
  key: string;
  label: string;
  help?: string;
  required: boolean;
  type: QuestionType;
  options?: Pick<FieldOption, 'id' | 'label' | 'color'>[];
  max?: number;
  currency?: string;
};

export type PublicForm = {
  name: string;
  description: string;
  workspace_name: string;
  workspace_color: string | null;
  workspace_logo: string | null;
  questions: Question[];
};

export const BUILTINS: { id: Builtin; label: string }[] = [
  { id: 'title', label: 'Title' },
  { id: 'description', label: 'Description' },
  { id: 'due', label: 'Due date' },
  { id: 'priority', label: 'Priority' },
];

/** Custom field types a stranger can answer. People, relationships and files need an account. */
export const FORM_FIELD_TYPES: ReadonlySet<FieldType> = new Set(['text', 'long_text', 'number', 'currency', 'percent', 'date', 'dropdown', 'labels', 'checkbox', 'rating', 'url', 'email', 'phone']);

export const DEFAULT_FIELDS: FormQuestionSetting[] = [
  { builtin: 'title', label: 'Title', required: true },
  { builtin: 'description', label: 'Details' },
];

/** Custom fields that apply to a list (workspace-wide or scoped to it or an ancestor) and fit a form. */
export function formableFields(fields: readonly CustomField[], listPath: readonly string[]): CustomField[] {
  const path = new Set(listPath);
  return fields.filter((f) => FORM_FIELD_TYPES.has(f.type) && (!f.scope_id || path.has(f.scope_id)));
}

export function settingKey(s: FormQuestionSetting): string {
  return s.builtin ?? s.field_id;
}

export function questionsFor(settings: readonly FormQuestionSetting[], fields: readonly CustomField[]): Question[] {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const out: Question[] = [];
  for (const s of settings) {
    const help = s.help?.trim() || undefined;
    if (s.builtin) {
      const label = s.label.trim() || BUILTINS.find((b) => b.id === s.builtin)?.label || s.builtin;
      out.push({ key: s.builtin, label, help, required: s.builtin === 'title' || !!s.required, type: s.builtin });
      continue;
    }
    const f = byId.get(s.field_id);
    if (!f) continue;
    out.push({
      key: f.id,
      label: s.label.trim() || f.name,
      help,
      required: !!s.required,
      type: f.type,
      options: f.type === 'dropdown' || f.type === 'labels' ? (f.config.options ?? []).map(({ id, label, color }) => ({ id, label, color })) : undefined,
      max: f.type === 'rating' ? (f.config.max ?? 5) : undefined,
      currency: f.type === 'currency' ? f.config.currency : undefined,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------------------------

/** What an input holds: text for most, ids for labels, a flag for checkboxes. */
export type Answer = string | string[] | boolean;
export type Answers = Record<string, Answer | undefined>;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const URL_RE = /^https?:\/\/\S+$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isBlank(a: Answer | undefined): boolean {
  return a === undefined || a === false || (typeof a === 'string' ? a.trim() === '' : Array.isArray(a) && a.length === 0);
}

const NUMERIC: ReadonlySet<QuestionType> = new Set(['number', 'currency', 'percent', 'rating', 'priority']);

/** A message per question key that needs fixing; empty when the answers can be sent. */
export function validateAnswers(questions: readonly Question[], answers: Answers): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const q of questions) {
    const a = answers[q.key];
    if (isBlank(a)) {
      if (q.required) errors[q.key] = q.type === 'checkbox' ? 'Tick this box to continue.' : 'This question is required.';
      continue;
    }
    const s = typeof a === 'string' ? a.trim() : '';
    if (q.type === 'email' && !EMAIL.test(s)) errors[q.key] = 'Enter a valid email address.';
    else if (q.type === 'url' && !URL_RE.test(s)) errors[q.key] = 'Enter a web address starting with http:// or https://.';
    else if ((q.type === 'due' || q.type === 'date') && !DAY.test(s)) errors[q.key] = 'Enter a valid date.';
    else if (NUMERIC.has(q.type) && !Number.isFinite(Number(s))) errors[q.key] = 'Enter a number.';
    else if (q.type === 'title' && s.length > 500) errors[q.key] = 'Keep this under 500 characters.';
    else if (s.length > 10000) errors[q.key] = 'Keep this under 10,000 characters.';
  }
  return errors;
}

/** The `values` object submit_form() expects: blanks left out, numbers as numbers. */
export function toPayload(questions: readonly Question[], answers: Answers): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const q of questions) {
    const a = answers[q.key];
    if (isBlank(a)) continue;
    out[q.key] = typeof a === 'string' ? (NUMERIC.has(q.type) ? Number(a) : a.trim()) : a;
  }
  return out;
}
