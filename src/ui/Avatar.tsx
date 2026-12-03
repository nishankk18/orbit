import { cn } from '../lib/cn';
import { inkOn } from '../lib/contrast';
import { Tooltip } from './Tooltip';

export type AvatarPerson = { id: string; display_name: string; color?: string | null; avatar_url?: string | null };

const SIZES = { xs: 'size-4 text-[8px]', sm: 'size-5 text-[9px]', md: 'size-6 text-[10px]', lg: 'size-8 text-xs', xl: 'size-12 text-base' };

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0]![0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : '')).toUpperCase();
}

export function Avatar({ person, size = 'md', ring, className, tooltip = true }: { person: AvatarPerson | undefined; size?: keyof typeof SIZES; ring?: boolean; className?: string; tooltip?: boolean }) {
  const name = person?.display_name || 'Unknown';
  const body = person?.avatar_url ? (
    <img src={person.avatar_url} alt={name} className={cn('shrink-0 rounded-full object-cover', SIZES[size], ring && 'ring-2 ring-panel', className)} />
  ) : (
    // An image of the person, named by their full name. The initials are drawn as CSS content, not
    // DOM text, so a control showing an avatar is not "labelled" by the two letters (WCAG 2.5.3).
    <span
      role="img"
      aria-label={name}
      data-initials={initials(name)}
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none before:content-[attr(data-initials)]', SIZES[size], ring && 'ring-2 ring-panel', className)}
      style={{ background: person?.color ?? '#94a3b8', color: inkOn(person?.color ?? '#94a3b8') }}
    />
  );
  return tooltip ? <Tooltip content={name}>{body}</Tooltip> : body;
}

export function AvatarStack({ people, max = 3, size = 'md' }: { people: (AvatarPerson | undefined)[]; max?: number; size?: keyof typeof SIZES }) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <span className="flex items-center -space-x-1.5">
      {shown.map((p, i) => (
        <Avatar key={p?.id ?? i} person={p} size={size} ring />
      ))}
      {extra > 0 && <span className={cn('inline-flex items-center justify-center rounded-full bg-muted font-semibold text-ink-2 ring-2 ring-panel', SIZES[size])}>+{extra}</span>}
    </span>
  );
}
