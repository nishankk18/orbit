/**
 * Building blocks every settings section shares: the section header, bordered panels with
 * label/control rows, a read-only notice, a styled native select and copy-to-clipboard.
 */
import { Check, Copy, Info } from 'lucide-react';
import { useState, type ReactNode, type SelectHTMLAttributes } from 'react';
import { toast } from 'sonner';

import { cn } from '../../lib/cn';
import { IconButton } from '../../ui/Button';

export function SectionHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-[17px] font-semibold tracking-tight text-ink">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] text-ink-3">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, description, actions, children, tone, className }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; tone?: 'danger'; className?: string }) {
  return (
    // A container, so rows lay out by the panel's own width: beside the app sidebar and the settings
    // nav, a wide window can still leave a narrow panel.
    <section className={cn('@container mb-6 overflow-hidden rounded-xl border bg-panel', tone === 'danger' ? 'border-danger/40' : 'border-line', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            {title && <h3 className={cn('text-[13px] font-semibold', tone === 'danger' ? 'text-danger' : 'text-ink')}>{title}</h3>}
            {description && <p className="mt-0.5 text-xs text-ink-3">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {/* Wrapped, so the first row is a first child and does not add its top border to the header's. */}
      <div>{children}</div>
    </section>
  );
}

/** A labelled control: label on the left in a wide panel, above it in a narrow one. */
export function Row({ label, hint, htmlFor, children }: { label: ReactNode; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  // A label only when there is a control to point at: a bare <label> confuses screen readers.
  const name = htmlFor ? (
    <label htmlFor={htmlFor} className="block text-[13px] font-medium text-ink">
      {label}
    </label>
  ) : (
    <div className="text-[13px] font-medium text-ink">{label}</div>
  );
  return (
    <div className="grid gap-1.5 border-t border-line px-4 py-3.5 first:border-t-0 @lg:grid-cols-[minmax(0,200px)_minmax(0,1fr)] @lg:gap-6">
      <div className="min-w-0">
        {name}
        {hint && <p className="mt-0.5 text-xs text-ink-3">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Notice({ children, icon, tone = 'info' }: { children: ReactNode; icon?: ReactNode; tone?: 'info' | 'warn' | 'danger' }) {
  return (
    <div
      className={cn(
        'mb-5 flex items-start gap-2 rounded-lg px-3 py-2 text-xs',
        tone === 'info' && 'bg-subtle text-ink-2',
        tone === 'warn' && 'bg-warn-soft text-warn',
        tone === 'danger' && 'bg-danger-soft text-danger',
      )}
      role={tone === 'info' ? undefined : 'status'}
    >
      <span className="mt-px shrink-0">{icon ?? <Info size={13} />}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A native select (accessible and phone-friendly). Size is a prop: class overrides of height would lose to the base. */
export function Select({ className, children, size = 'md', ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { size?: 'sm' | 'md' }) {
  return (
    <select
      className={cn(
        'max-w-full min-w-0 border border-line bg-panel px-2 text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 disabled:opacity-60',
        size === 'sm' ? 'h-7 rounded-md text-xs' : 'h-8 rounded-lg text-[13px]',
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
}

/** Copies and says so; resolves to whether it worked, so a button only ticks when it did. */
export async function copyText(text: string, what = 'Link'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
    return true;
  } catch {
    toast.error('Could not copy. Select the text and copy it yourself.');
    return false;
  }
}

/** A read-only value (a link, a token) with a copy button that confirms itself. */
export function CopyField({ value, label = 'Copy link', what }: { value: string; label?: string; what?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-1 rounded-lg border border-line bg-subtle pl-2.5">
      <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} className="h-8 min-w-0 flex-1 bg-transparent font-mono text-[11px] text-ink-2 outline-none" />
      <IconButton
        label={label}
        onClick={() => {
          void copyText(value, what).then((ok) => {
            if (!ok) return;
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
      </IconButton>
    </div>
  );
}

export function RoleBadge({ role }: { role: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded px-1.5 text-[11px] font-medium capitalize',
        role === 'owner' ? 'bg-accent-soft text-accent-ink' : role === 'admin' ? 'bg-muted text-ink' : role === 'guest' ? 'bg-warn-soft text-warn' : 'bg-muted text-ink-2',
      )}
    >
      {role}
    </span>
  );
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
