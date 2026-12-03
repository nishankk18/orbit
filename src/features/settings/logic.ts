/**
 * The rules behind Settings, kept pure so they are tested: task ID prefixes, invite emails,
 * weekly capacity, who may change whose role, and time zone labels. Role rules mirror
 * set_member_role() and remove_member() so the UI can explain a refusal before asking the server.
 */
import { weekdayShort } from '../../lib/dates';
import type { Capacity, WorkspaceRole } from '../../lib/types';

// ---------------------------------------------------------------------------------------------
// Task ID prefix
// ---------------------------------------------------------------------------------------------

export const PREFIX_MAX = 6;

/** What the field shows while typing: upper case letters and digits, at most six. */
export function normalizePrefix(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, PREFIX_MAX);
}

/** Why a prefix cannot be saved (the database wants a letter first), or null. */
export function prefixError(prefix: string): string | null {
  if (!prefix) return 'Enter a prefix.';
  if (!/^[A-Z]/.test(prefix)) return 'Start with a letter.';
  if (!/^[A-Z][A-Z0-9]{0,5}$/.test(prefix)) return 'Use up to 6 letters and digits.';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------------------------

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function isEmail(text: string): boolean {
  return EMAIL_RE.test(text);
}

/** Addresses pasted any way people paste them: commas, spaces, new lines, "Name <a@b.co>". */
export function parseEmails(text: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const segment of text.split(/[,;\n]+/)) {
    const angled = [...segment.matchAll(/<([^>]+)>/g)].map((m) => m[1]!);
    tokens.push(...(angled.length ? angled : segment.split(/\s+/)));
  }
  const cleaned = tokens.map((t) => t.replace(/^[<("']+|[>)"'.]+$/g, '').trim()).filter(Boolean);
  for (const t of cleaned) {
    const email = t.toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    (isEmail(email) ? valid : invalid).push(isEmail(email) ? email : t);
  }
  return { valid, invalid };
}

export function inviteLink(origin: string, token: string): string {
  return `${origin}/invite/${token}`;
}

/**
 * "Expires in 3 days", "Expires in 5 hours", "Expired". Rounded, not floored: an invite made a
 * moment ago expires in 14 days, not 13.
 */
export function expiryLabel(expiresAt: string, now: Date): { label: string; expired: boolean } {
  const ms = new Date(expiresAt).getTime() - now.getTime();
  if (ms <= 0) return { label: 'Expired', expired: true };
  const hours = ms / 3_600_000;
  if (hours < 1) return { label: 'Expires within the hour', expired: false };
  if (hours < 23.5) return { label: `Expires in ${Math.round(hours)} ${Math.round(hours) === 1 ? 'hour' : 'hours'}`, expired: false };
  const days = Math.round(ms / 86_400_000);
  return { label: days === 1 ? 'Expires tomorrow' : `Expires in ${days} days`, expired: false };
}

// ---------------------------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------------------------

export const ROLES: { id: WorkspaceRole; label: string; hint: string }[] = [
  { id: 'owner', label: 'Owner', hint: 'Everything, including billing and other owners' },
  { id: 'admin', label: 'Admin', hint: 'Manages people, settings and every space' },
  { id: 'member', label: 'Member', hint: 'Sees and edits everything that is not private' },
  { id: 'guest', label: 'Guest', hint: 'Only sees what is shared with them' },
];

export const isAdminRole = (role: WorkspaceRole | undefined): boolean => role === 'owner' || role === 'admin';

/** Why `me` cannot move someone from `from` to `to`, or null when allowed. */
export function roleChangeError(myRole: WorkspaceRole, from: WorkspaceRole, to: WorkspaceRole, ownerCount: number): string | null {
  if (from === to) return null;
  if (!isAdminRole(myRole)) return 'Only admins can change roles.';
  if ((from === 'owner' || to === 'owner') && myRole !== 'owner') return 'Only an owner can change ownership.';
  if (from === 'owner' && ownerCount <= 1) return 'A workspace needs at least one owner. Make someone else an owner first.';
  return null;
}

/** Why `me` cannot remove this person, or null. Leaving yourself is handled by leaveError. */
export function removeError(myRole: WorkspaceRole, theirRole: WorkspaceRole): string | null {
  if (!isAdminRole(myRole)) return 'Only admins can remove people.';
  if (theirRole === 'owner') return 'Owners cannot be removed. Change their role first.';
  return null;
}

export function leaveError(myRole: WorkspaceRole, ownerCount: number): string | null {
  if (myRole === 'owner' && ownerCount <= 1) return 'You are the only owner. Make someone else an owner before you leave.';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Capacity
// ---------------------------------------------------------------------------------------------

export const DEFAULT_CAPACITY: Capacity = { '1': 480, '2': 480, '3': 480, '4': 480, '5': 480, '6': 0, '7': 0 };

export function minutesOn(capacity: Capacity | null | undefined, isoDay: number): number {
  const v = Number(capacity?.[String(isoDay)] ?? 0);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function hours(min: number): string {
  const h = Math.round((min / 60) * 10) / 10;
  return `${h}h`;
}

/** Weekdays in the order the viewer's week starts. */
export function weekOrder(weekStart: number): number[] {
  return Array.from({ length: 7 }, (_, i) => ((weekStart - 1 + i) % 7) + 1);
}

/** "40h a week · Mon–Fri, 8h a day", "12h a week · Mon, Wed, Fri", "Not working". */
export function capacitySummary(capacity: Capacity | null | undefined, weekStart = 1): { total: number; label: string; detail: string } {
  const order = weekOrder(weekStart);
  const working = order.filter((d) => minutesOn(capacity, d) > 0);
  const total = working.reduce((s, d) => s + minutesOn(capacity, d), 0);
  if (!working.length) return { total: 0, label: 'Not working', detail: 'No hours set' };
  const positions = working.map((d) => order.indexOf(d));
  const contiguous = positions.every((p, i) => i === 0 || p === positions[i - 1]! + 1);
  const days =
    working.length === 7 ? 'Every day' : contiguous && working.length > 2 ? `${weekdayShort(working[0]!)}–${weekdayShort(working[working.length - 1]!)}` : working.map(weekdayShort).join(', ');
  const uniform = working.every((d) => minutesOn(capacity, d) === minutesOn(capacity, working[0]!));
  return { total, label: `${hours(total)} a week`, detail: uniform ? `${days}, ${hours(minutesOn(capacity, working[0]!))} a day` : days };
}

/** Hours typed in a box ("7.5", "8h", "") as minutes, clamped to a day. */
export function hoursInput(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/h(ours?|rs?)?$/, '').trim().replace(',', '.');
  if (!t) return 0;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 24) return null;
  return Math.round(n * 60);
}

// ---------------------------------------------------------------------------------------------
// Time zones
// ---------------------------------------------------------------------------------------------

export function timeZones(): string[] {
  try {
    const zones = Intl.supportedValuesOf('timeZone');
    return zones.includes('UTC') ? zones : ['UTC', ...zones];
  } catch {
    return ['UTC'];
  }
}

/** "GMT-4" for a zone right now. */
export function zoneOffset(tz: string, now: Date): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(now).find((p) => p.type === 'timeZoneName');
    return part?.value ?? '';
  } catch {
    return '';
  }
}

export function zoneLabel(tz: string): string {
  return tz.replace(/_/g, ' ').replace(/\//g, ' / ');
}

/** Zones whose name or offset contains every word typed ("new york", "gmt+5", "london"). */
export function filterZones(zones: readonly string[], query: string, offsetOf: (tz: string) => string): string[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...zones];
  return zones.filter((z) => {
    const hay = `${z.replace(/[_/]/g, ' ')} ${offsetOf(z)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// ---------------------------------------------------------------------------------------------
// Avatars
// ---------------------------------------------------------------------------------------------

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** Where an avatar lives in the public bucket: "<uid>/<timestamp>.<ext>", so caches never go stale. */
export function avatarPath(uid: string, fileName: string, mime: string, now = Date.now()): string {
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(fileName)?.[1]?.toLowerCase();
  const fromMime = mime.split('/')[1]?.replace('jpeg', 'jpg');
  return `${uid}/${now}.${fromName ?? fromMime ?? 'png'}`;
}

/** The storage path of an avatar URL in our bucket, so the old file can be removed. */
export function avatarPathFromUrl(url: string | null | undefined, uid: string): string | null {
  if (!url) return null;
  const m = /\/storage\/v1\/object\/public\/avatars\/(.+)$/.exec(url.split('?')[0]!);
  const path = m ? decodeURIComponent(m[1]!) : null;
  return path && path.startsWith(`${uid}/`) ? path : null;
}
