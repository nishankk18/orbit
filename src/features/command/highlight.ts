/**
 * The pure half of quick add: cutting the typed text into plain and recognised runs (for the live
 * highlight), describing each recognised token as a chip, and the keys parseQuickAdd's ignore set
 * uses so a clicked chip stays plain text.
 */
import { formatMinutes, formatTaskDate } from '../../lib/dates';
import type { QuickAddResult, QuickAddToken, TokenKind } from '../../lib/nlp';
import { describeRecurrence } from '../../lib/recurrence';
import { PRIORITIES, type RichDoc } from '../../lib/types';

export type Segment = { start: number; text: string; token?: QuickAddToken };

/**
 * Split the input into consecutive runs covering every character exactly once, so a mirror of
 * the text can sit under the field and line up with it. Tokens that overlap an earlier one or
 * fall outside the text are left as plain text rather than trusted.
 */
export function segmentInput(input: string, tokens: readonly QuickAddToken[]): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  const sorted = [...tokens].sort((a, b) => a.start - b.start);
  for (const token of sorted) {
    if (token.start < at || token.end <= token.start || token.end > input.length) continue;
    if (token.start > at) out.push({ start: at, text: input.slice(at, token.start) });
    out.push({ start: token.start, text: input.slice(token.start, token.end), token });
    at = token.end;
  }
  if (at < input.length) out.push({ start: at, text: input.slice(at) });
  return out;
}

/** The key parseQuickAdd's ignore set compares against (it lowercases and trims the token text). */
export function ignoreKey(text: string): string {
  return text.trim().toLowerCase();
}

/** Whether an ignored token's text is still in the input (otherwise its "restore" chip goes away). */
export function stillTyped(input: string, key: string): boolean {
  return !!key && input.toLowerCase().includes(key);
}

export type TokenChip = {
  /** Unique within one parse; also the ignore key's source. */
  id: string;
  key: string;
  kind: TokenKind;
  /** Exactly what was typed. */
  text: string;
  label: string;
  /** Secondary text, such as when a repeating task first falls due. */
  detail?: string;
  /** A tag that does not exist yet and will be created. */
  isNew?: boolean;
  priority?: number;
};

export const TOKEN_NOUN: Record<TokenKind, string> = {
  date: 'Due date',
  start: 'Start date',
  priority: 'Priority',
  assignee: 'Assignee',
  tag: 'Tag',
  estimate: 'Estimate',
  recurrence: 'Repeats',
};

export function tokenChips(result: QuickAddResult, opts: { tz: string; now?: Date }): TokenChip[] {
  const fmt = (iso: string | undefined, allDay: boolean | undefined) => (iso ? formatTaskDate(iso, allDay ?? true, opts.tz, opts.now) : '');
  const hasStart = result.tokens.some((t) => t.kind === 'start');
  const hasDate = result.tokens.some((t) => t.kind === 'date' || t.kind === 'start');
  const newTags = new Set(result.newTags.map((t) => t.toLowerCase()));
  return result.tokens.map((token) => {
    const base = { id: `${token.kind}:${token.start}`, key: ignoreKey(token.text), kind: token.kind, text: token.text };
    switch (token.kind) {
      case 'date': {
        // A range ("from monday to friday") is one token that sets both dates.
        const range = !hasStart && result.startAt && result.dueAt;
        const label = range ? `${fmt(result.startAt, result.startAllDay)} – ${fmt(result.dueAt, result.dueAllDay)}` : fmt(result.dueAt, result.dueAllDay);
        return { ...base, label: label || token.text };
      }
      case 'start':
        return { ...base, label: `Starts ${fmt(result.startAt, result.startAllDay) || token.text}` };
      case 'priority': {
        const p = PRIORITIES.find((x) => x.value === result.priority);
        return { ...base, label: p?.label ?? token.label, priority: result.priority };
      }
      case 'tag':
        return { ...base, label: token.label, isNew: newTags.has(token.label.toLowerCase()) };
      case 'estimate':
        return { ...base, label: formatMinutes(result.estimateMin) || token.text };
      case 'recurrence': {
        const label = result.recurrence ? describeRecurrence(result.recurrence) : token.text;
        // With no date typed, the task starts on the rule's first occurrence: say when that is.
        const detail = !hasDate && result.dueAt ? `from ${fmt(result.dueAt, result.dueAllDay)}` : undefined;
        return { ...base, label, detail };
      }
      default:
        return { ...base, label: token.label };
    }
  });
}

/** A plain-text description as the rich-text document the task panel edits (one paragraph per line). */
export function descriptionDoc(text: string): { description: RichDoc; description_text: string } | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '').split('\n');
  while (lines.length && !lines[0]!.trim()) lines.shift();
  if (!lines.length) return null;
  return {
    description: {
      type: 'doc',
      content: lines.map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
    },
    description_text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}
