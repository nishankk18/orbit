/**
 * The form a visitor fills in. Used by the public page and, with no `onSubmit`, as the builder's
 * preview. Native inputs throughout: they work with any keyboard, screen reader and phone.
 */
import { CheckCircle2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { cn } from '../../lib/cn';
import { PRIORITIES } from '../../lib/types';
import { Button } from '../../ui/Button';
import { Input, Textarea } from '../../ui/Input';
import { toPayload, validateAnswers, type Answer, type Answers, type Question } from './model';

const selectClass = 'h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 pointer-coarse:text-base';

function Control({ q, id, value, invalid, onChange }: { q: Question; id: string; value: Answer | undefined; invalid: boolean; onChange: (v: Answer) => void }) {
  const text = typeof value === 'string' ? value : '';
  const common = { id, 'aria-invalid': invalid || undefined, 'aria-describedby': `${id}-note`, className: cn(invalid && 'border-danger') };
  switch (q.type) {
    case 'description':
    case 'long_text':
      return <Textarea {...common} rows={4} maxLength={10000} value={text} onChange={(e) => onChange(e.target.value)} />;
    case 'due':
    case 'date':
      return <Input {...common} type="date" value={text} onChange={(e) => onChange(e.target.value)} className={cn('sm:w-48', common.className)} />;
    case 'number':
    case 'currency':
    case 'percent':
      return (
        <div className="flex items-center gap-2">
          <Input {...common} type="number" step="any" inputMode="decimal" value={text} onChange={(e) => onChange(e.target.value)} className={cn('sm:w-48', common.className)} />
          {(q.type === 'percent' || q.currency) && <span className="text-[13px] text-ink-3">{q.type === 'percent' ? '%' : q.currency}</span>}
        </div>
      );
    case 'priority':
    case 'dropdown':
    case 'rating': {
      const options =
        q.type === 'priority'
          ? PRIORITIES.map((p) => ({ id: String(p.value), label: p.label }))
          : q.type === 'rating'
            ? Array.from({ length: q.max ?? 5 }, (_, i) => ({ id: String(i + 1), label: `${i + 1} of ${q.max ?? 5}` }))
            : (q.options ?? []);
      return (
        <select {...common} className={cn(selectClass, 'sm:w-64', common.className)} value={text} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    case 'labels': {
      const picked = Array.isArray(value) ? value : [];
      return (
        <div role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-note`} className="flex flex-wrap gap-x-4 gap-y-2 pt-0.5">
          {(q.options ?? []).map((o, i) => (
            <label key={o.id} className="flex items-center gap-2 text-[13px]">
              {/* The first box carries the question's id so a missing answer can take focus. */}
              <input id={i === 0 ? id : undefined} aria-invalid={invalid || undefined} type="checkbox" className="size-4 accent-[var(--accent)]" checked={picked.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...picked, o.id] : picked.filter((x) => x !== o.id))} />
              {o.label}
            </label>
          ))}
        </div>
      );
    }
    case 'checkbox':
      return (
        <label className="flex items-center gap-2 text-[13px]">
          <input {...common} type="checkbox" className="size-4 accent-[var(--accent)]" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          Yes
        </label>
      );
    default:
      return (
        <Input
          {...common}
          type={q.type === 'email' ? 'email' : q.type === 'url' ? 'url' : q.type === 'phone' ? 'tel' : 'text'}
          maxLength={q.type === 'title' ? 500 : 10000}
          value={text}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

export function FormView({
  name,
  description,
  questions,
  onSubmit,
  successMessage,
}: {
  name: string;
  description?: string;
  questions: readonly Question[];
  /** Absent in the builder's preview, where Submit only checks the answers. */
  onSubmit?: (values: Record<string, unknown>, honeypot: string) => Promise<string | null>;
  successMessage?: string;
}) {
  const [answers, setAnswers] = useState<Answers>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [honeypot, setHoneypot] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validateAnswers(questions, answers);
    setErrors(found);
    setServerError(null);
    const first = questions.find((q) => found[q.key]);
    if (first) {
      document.getElementById(`q-${first.key}`)?.focus();
      return;
    }
    if (!onSubmit) {
      setSent(successMessage || 'Thanks! Your response was sent.');
      return;
    }
    setBusy(true);
    try {
      const message = await onSubmit(toPayload(questions, answers), honeypot);
      setSent(message || successMessage || 'Thanks! Your response was sent.');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (sent !== null) {
    return (
      <div className="flex flex-col items-center py-6 text-center" role="status">
        <CheckCircle2 size={36} className="text-ok" />
        <h2 className="mt-3 text-[15px] font-semibold">Response sent</h2>
        <p className="mt-1 max-w-sm text-[13px] whitespace-pre-line text-ink-2">{sent}</p>
        <Button
          className="mt-5"
          onClick={() => {
            setAnswers({});
            setErrors({});
            setSent(null);
          }}
        >
          Send another response
        </Button>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={submit} className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">{name}</h1>
        {description && <p className="mt-1 text-[13px] whitespace-pre-line text-ink-2">{description}</p>}
      </div>
      {questions.map((q) => {
        const id = `q-${q.key}`;
        return (
          <div key={q.key}>
            <label id={`${id}-label`} htmlFor={q.type === 'labels' ? undefined : id} className="mb-1 block text-[13px] font-medium text-ink">
              {q.label}
              {q.required ? (
                <span className="ml-0.5 text-danger" aria-hidden>
                  *
                </span>
              ) : (
                <span className="ml-1.5 text-xs font-normal text-ink-4">Optional</span>
              )}
            </label>
            <Control q={q} id={id} value={answers[q.key]} invalid={!!errors[q.key]} onChange={(v) => {
                setAnswers((a) => ({ ...a, [q.key]: v }));
                if (errors[q.key]) setErrors(({ [q.key]: _, ...rest }) => rest);
              }}
            />
            <p id={`${id}-note`} className={cn('mt-1 text-xs', errors[q.key] ? 'text-danger' : 'text-ink-3', !errors[q.key] && !q.help && 'sr-only')}>
              {errors[q.key] ?? q.help ?? (q.required ? 'Required' : '')}
            </p>
          </div>
        );
      })}
      {/* Bots fill every field; people never see this one. */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" name="website" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
        </label>
      </div>
      {serverError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {serverError}
        </p>
      )}
      <Button type="submit" variant="primary" loading={busy} className="w-full sm:w-auto">
        Submit
      </Button>
    </form>
  );
}
