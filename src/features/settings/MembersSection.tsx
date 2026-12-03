/**
 * Members: everyone in the workspace with their role and weekly capacity, plus pending invites.
 * Admins change roles, capacity and membership (optimistically, put back if refused); everyone
 * else reads the list, and may set their own capacity.
 */
import { Clock, Mail, RefreshCw, Search, UserMinus, UserPlus, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { useNow, useViewerTz } from '../../data/engine';
import { queryClient } from '../../data/queryClient';
import { createInvite, removeMember, revokeInvite, setMemberCapacity, setMemberRole } from '../../data/structure';
import { useInvites, useMembers, useProfiles, useWs, wsKeys } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { WEEKDAY_NAMES } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import type { Capacity, Invite, Member, Profile, WorkspaceRole } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Button, IconButton } from '../../ui/Button';
import { ConfirmDialog, Dialog } from '../../ui/Dialog';
import { EmptyState, Spinner } from '../../ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { Tooltip } from '../../ui/Tooltip';
import { InviteDialog } from './InviteDialog';
import { capacitySummary, DEFAULT_CAPACITY, expiryLabel, hoursInput, inviteLink, isAdminRole, minutesOn, removeError, roleChangeError, ROLES, weekOrder } from './logic';
import { CopyField, formatDate, Panel, RoleBadge, SectionHeader, Select } from './ui';

type Person = Member & { profile: Profile };

/** Change the cached members now; returns how to put them back. */
function patchMembers(ws: string, fn: (members: Member[]) => Member[]): () => void {
  const key = wsKeys.table(ws, 'workspace_members');
  const prev = queryClient.getQueryData<Member[]>(key);
  if (prev) queryClient.setQueryData(key, fn(prev));
  return () => {
    if (prev) queryClient.setQueryData(key, prev);
    // The snapshot may predate other changes made meanwhile: let the server settle it.
    void queryClient.invalidateQueries({ queryKey: key });
  };
}

const roleLabel = (r: WorkspaceRole) => ROLES.find((x) => x.id === r)?.label ?? r;

/**
 * Members with their profiles, by name. Like usePeople, except that the profiles query is keyed by
 * the member ids, so removing someone starts a fresh query; profiles cached under earlier keys
 * stand in meanwhile, so the table does not blank out and flash a spinner on every change.
 */
function useMemberPeople(ws: string): { people: Person[]; loading: boolean } {
  const members = useMembers(ws);
  const profiles = useProfiles(ws);
  const people = useMemo(() => {
    const byId = new Map<string, Profile>();
    for (const [, list] of queryClient.getQueriesData<Profile[]>({ queryKey: ['ws', ws, 'profiles'] })) for (const p of list ?? []) byId.set(p.id, p);
    for (const p of profiles.data ?? []) byId.set(p.id, p);
    return (members.data ?? [])
      .flatMap((m) => {
        const profile = byId.get(m.user_id);
        return profile ? [{ ...m, profile }] : [];
      })
      .sort((a, b) => a.profile.display_name.localeCompare(b.profile.display_name));
  }, [ws, members.data, profiles.data]);
  return { people, loading: members.isLoading || (profiles.isLoading && !people.length) };
}

// ---------------------------------------------------------------------------------------------
// Capacity
// ---------------------------------------------------------------------------------------------

function CapacityEditor({ person, weekStart, onDone }: { person: Person; weekStart: number; onDone: () => void }) {
  const { workspace } = useWs();
  const days = weekOrder(weekStart);
  const [hours, setHours] = useState<Record<string, string>>(() => Object.fromEntries(days.map((d) => [String(d), String(Math.round((minutesOn(person.capacity, d) / 60) * 100) / 100)])));
  const minutes = Object.fromEntries(days.map((d) => [String(d), hoursInput(hours[String(d)] ?? '')]));
  const invalid = Object.values(minutes).some((m) => m === null);
  const next: Capacity = Object.fromEntries(Object.entries(minutes).map(([d, m]) => [d, m ?? 0]));
  const summary = capacitySummary(next, weekStart);

  async function save() {
    if (invalid) return;
    onDone();
    // setMemberCapacity is optimistic itself, but its snapshot is taken after this one, so only
    // this one still holds the old hours. It reports a refusal (already toasted) by returning false.
    const undo = patchMembers(workspace.id, (list) => list.map((m) => (m.user_id === person.user_id ? { ...m, capacity: next } : m)));
    const ok = await setMemberCapacity(workspace.id, person.user_id, next).catch(() => false);
    if (!ok) undo();
  }

  return (
    <form
      className="w-64 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="mb-2 text-[13px] font-medium">Hours per day</div>
      <div className="space-y-1.5">
        {days.map((d) => {
          const bad = minutes[String(d)] === null;
          return (
            <label key={d} className="flex items-center gap-2 text-[13px]">
              <span className="flex-1 text-ink-2">{WEEKDAY_NAMES[d - 1]}</span>
              <input
                className={cn('h-7 w-16 rounded-md border bg-panel px-2 text-right text-[13px] outline-none focus:ring-2 focus:ring-accent/20', bad ? 'border-danger' : 'border-line focus:border-accent')}
                inputMode="decimal"
                aria-label={`Hours on ${WEEKDAY_NAMES[d - 1]}`}
                aria-invalid={bad}
                value={hours[String(d)] ?? ''}
                onChange={(e) => setHours({ ...hours, [String(d)]: e.target.value })}
              />
              <span className="w-3 text-xs text-ink-4">h</span>
            </label>
          );
        })}
      </div>
      <div className="mt-2 text-xs text-ink-3" aria-live="polite">
        {invalid ? <span className="text-danger">Use 0 to 24 hours a day.</span> : `${summary.label}`}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" variant="ghost" className="mr-auto" onClick={() => setHours(Object.fromEntries(days.map((d) => [String(d), String(minutesOn(DEFAULT_CAPACITY, d) / 60)])))}>
          Reset
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" type="submit" variant="primary" disabled={invalid}>
          Save
        </Button>
      </div>
    </form>
  );
}

function CapacityCell({ person, editable, weekStart }: { person: Person; editable: boolean; weekStart: number }) {
  const [open, setOpen] = useState(false);
  const s = capacitySummary(person.capacity, weekStart);
  const body = (
    <span className="min-w-0 text-left">
      <span className="block truncate text-[13px] text-ink">{s.label}</span>
      <span className="block truncate text-[11px] text-ink-3">{s.detail}</span>
    </span>
  );
  // The same icon and padding as the editable button, so read-only rows line up with my own.
  if (!editable)
    return (
      <div className="flex min-w-0 items-center gap-1.5 px-1.5 py-0.5">
        <Clock size={13} className="shrink-0 text-ink-4" />
        {body}
      </div>
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-hover" aria-label={`Weekly capacity of ${person.profile.display_name}: ${s.label}, ${s.detail}. Edit`}>
          <Clock size={13} className="shrink-0 text-ink-4" />
          {body}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="p-0">
        {open && <CapacityEditor person={person} weekStart={weekStart} onDone={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------------------------

function MemberRow({
  person,
  isMe,
  myRole,
  ownerCount,
  weekStart,
  onRole,
  onRemove,
}: {
  person: Person;
  isMe: boolean;
  myRole: WorkspaceRole;
  ownerCount: number;
  weekStart: number;
  onRole: (role: WorkspaceRole) => void;
  onRemove: () => void;
}) {
  const options = ROLES.map((r) => ({ ...r, error: roleChangeError(myRole, person.role, r.id, ownerCount) }));
  const changeable = options.some((o) => o.id !== person.role && !o.error);
  const why = options.find((o) => o.id !== person.role && o.error)?.error;
  const removeWhy = isMe ? null : removeError(myRole, person.role);
  const name = person.profile.display_name || person.profile.email || 'Unnamed';

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-2.5 @2xl:grid-cols-[minmax(0,1fr)_128px_150px_84px_32px]">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar person={person.profile} size="lg" tooltip={false} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-ink">{name}</span>
            {isMe && <span className="shrink-0 rounded bg-muted px-1 text-[10px] font-medium text-ink-3">You</span>}
          </div>
          <div className="truncate text-xs text-ink-3">{person.profile.email}</div>
        </div>
      </div>

      <div className="justify-self-end @2xl:justify-self-start">
        {changeable ? (
          <Select value={person.role} aria-label={`Role of ${name}`} onChange={(e) => onRole(e.target.value as WorkspaceRole)} size="sm" className="w-[118px]">
            {options.map((o) => (
              <option key={o.id} value={o.id} disabled={o.id !== person.role && !!o.error} title={o.error ?? o.hint}>
                {o.label}
              </option>
            ))}
          </Select>
        ) : (
          <Tooltip content={isAdminRole(myRole) ? why : null}>
            <span className="inline-flex" tabIndex={isAdminRole(myRole) && why ? 0 : undefined}>
              <RoleBadge role={person.role} />
            </span>
          </Tooltip>
        )}
      </div>

      <div className="col-span-2 flex min-w-0 items-center justify-between gap-2 pl-11 @2xl:col-span-1 @2xl:contents @2xl:pl-0">
        <div className="min-w-0">
          <CapacityCell person={person} editable={isAdminRole(myRole) || isMe} weekStart={weekStart} />
        </div>
        <div className="shrink-0 text-xs text-ink-3" title={new Date(person.joined_at).toLocaleString()}>
          <span className="@2xl:hidden">Joined </span>
          {formatDate(person.joined_at)}
        </div>
        <div className="flex shrink-0 justify-end">
          {isAdminRole(myRole) && !isMe && (
            <Tooltip content={removeWhy ?? `Remove ${name}`}>
              <span className="inline-flex" tabIndex={removeWhy ? 0 : undefined}>
                <IconButton label={`Remove ${name} from the workspace`} disabled={!!removeWhy} onClick={onRemove} className="hover:text-danger!">
                  <UserMinus size={14} />
                </IconButton>
              </span>
            </Tooltip>
          )}
        </div>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Pending invites
// ---------------------------------------------------------------------------------------------

function InvitesPanel({ names }: { names: Map<string, string> }) {
  const { workspace } = useWs();
  const invites = useInvites(workspace.id);
  const [busy, setBusy] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ email: string; link: string } | null>(null);
  const now = useNow();
  const list = invites.data ?? [];

  async function newLink(inv: Invite) {
    setBusy(inv.id);
    try {
      const grants = Array.isArray(inv.grants) ? (inv.grants as { node_id: string; perm: number }[]) : [];
      const { token, email } = await createInvite(workspace.id, inv.email, inv.role, grants);
      setFresh({ email, link: inviteLink(window.location.origin, token) });
    } catch {
      // createInvite has already said why.
    } finally {
      setBusy(null);
    }
  }

  async function revoke(inv: Invite) {
    const key = wsKeys.table(workspace.id, 'invites');
    const prev = queryClient.getQueryData<Invite[]>(key);
    if (prev) queryClient.setQueryData(key, prev.filter((i) => i.id !== inv.id));
    try {
      await revokeInvite(workspace.id, inv.id);
      toast.success(`Revoked the invite for ${inv.email}`);
    } catch {
      if (prev) queryClient.setQueryData(key, prev);
    }
  }

  if (invites.isLoading) return null;
  if (invites.error) {
    return (
      <Panel title="Pending invites">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px] text-ink-3">
          <span className="min-w-0 flex-1">Could not load pending invites. {errorMessage(invites.error)}</span>
          <Button size="sm" onClick={() => void invites.refetch()}>
            Try again
          </Button>
        </div>
      </Panel>
    );
  }
  if (!list.length) return null;

  return (
    <Panel title={`Pending invites (${list.length})`} description="Invites expire after 14 days. A new link replaces the old one.">
      <ul className="divide-y divide-line">
        {list.map((inv) => {
          const exp = expiryLabel(inv.expires_at, now);
          const shared = Array.isArray(inv.grants) ? inv.grants.length : 0;
          return (
            // A grid, not a wrapping flex row: the text column would rather shrink to nothing
            // than let the buttons wrap below it on a phone.
            <li key={inv.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3 py-2.5 @lg:grid-cols-[auto_minmax(0,1fr)_auto]">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-ink-3" aria-hidden>
                <Mail size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium">{inv.email}</span>
                  <RoleBadge role={inv.role} />
                </div>
                <div className="truncate text-xs text-ink-3">
                  Invited {formatDate(inv.created_at)}
                  {inv.invited_by && names.get(inv.invited_by) ? ` by ${names.get(inv.invited_by)}` : ''}
                  {inv.role === 'guest' && shared > 0 && ` · ${shared} shared ${shared === 1 ? 'item' : 'items'}`}
                  {' · '}
                  <span className={cn(exp.expired && 'text-danger')}>{exp.label}</span>
                </div>
              </div>
              <div className="col-span-2 -ml-2.5 flex shrink-0 items-center gap-1 pl-11 @lg:col-span-1 @lg:ml-0 @lg:pl-0">
                <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} loading={busy === inv.id} onClick={() => void newLink(inv)} aria-label={`New invite link for ${inv.email}`}>
                  New link
                </Button>
                <Button size="sm" variant="ghost" className="hover:text-danger!" onClick={() => void revoke(inv)} aria-label={`Revoke the invite for ${inv.email}`}>
                  Revoke
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {fresh && (
        <Dialog open onOpenChange={(o) => !o && setFresh(null)} title="New invite link" description={`For ${fresh.email}. The previous link no longer works.`} footer={<Button variant="primary" onClick={() => setFresh(null)}>Done</Button>}>
          <CopyField value={fresh.link} label={`Copy invite link for ${fresh.email}`} what="Invite link" />
          <p className="mt-3 text-xs text-ink-3">Copy it now: links are not shown again.</p>
        </Dialog>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------------------------

export function MembersSection() {
  const { workspace, role, me } = useWs();
  const ws = workspace.id;
  const members = useMembers(ws);
  const { people, loading } = useMemberPeople(ws);
  const { weekStart } = useViewerTz();
  const admin = isAdminRole(role);
  const [search, setSearch] = useState('');
  const [params, setParams] = useSearchParams();
  const [inviting, setInviting] = useState(0);
  // "Invite people" elsewhere in the app links straight to the dialog with ?invite, also while
  // this page is already open.
  const inviteKey = inviting || (admin && params.has('invite') ? -1 : 0);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [pendingRole, setPendingRole] = useState<{ person: Person; role: WorkspaceRole } | null>(null);

  const ownerCount = people.filter((p) => p.role === 'owner').length;
  const memberEmails = useMemo(() => new Set(people.map((p) => (p.profile.email ?? '').toLowerCase()).filter(Boolean)), [people]);
  const names = useMemo(() => new Map(people.map((p) => [p.user_id, p.profile.display_name])), [people]);
  const q = search.trim().toLowerCase();
  const shown = useMemo(() => {
    const list = q ? people.filter((p) => p.profile.display_name.toLowerCase().includes(q) || (p.profile.email ?? '').toLowerCase().includes(q) || p.role.includes(q)) : people;
    // Me first, then by name (already sorted by name).
    return [...list].sort((a, b) => (a.user_id === me ? -1 : b.user_id === me ? 1 : 0));
  }, [people, q, me]);
  const counts = useMemo(() => {
    const c: Record<WorkspaceRole, number> = { owner: 0, admin: 0, member: 0, guest: 0 };
    for (const p of people) c[p.role] += 1;
    return c;
  }, [people]);

  function requestRole(person: Person, next: WorkspaceRole) {
    if (next === person.role) return;
    const err = roleChangeError(role, person.role, next, ownerCount);
    if (err) return void toast.error(err);
    const losingAdmin = person.user_id === me && isAdminRole(role) && !isAdminRole(next);
    if (losingAdmin || next === 'guest') setPendingRole({ person, role: next });
    else void applyRole(person, next);
  }

  async function applyRole(person: Person, next: WorkspaceRole) {
    const undo = patchMembers(ws, (list) => list.map((m) => (m.user_id === person.user_id ? { ...m, role: next } : m)));
    try {
      await setMemberRole(ws, person.user_id, next);
      // My own role drives what the whole app lets me do.
      if (person.user_id === me) void queryClient.invalidateQueries({ queryKey: wsKeys.list() });
      toast.success(`${person.profile.display_name || person.profile.email} is now ${/^[aeiou]/i.test(roleLabel(next)) ? 'an' : 'a'} ${roleLabel(next).toLowerCase()}`);
    } catch {
      undo();
    }
  }

  async function remove(person: Person) {
    const undo = patchMembers(ws, (list) => list.filter((m) => m.user_id !== person.user_id));
    try {
      await removeMember(ws, person.user_id);
      toast.success(`Removed ${person.profile.display_name || person.profile.email}`);
    } catch {
      undo();
    }
  }

  const summary = [
    counts.owner + counts.admin + counts.member ? `${counts.owner + counts.admin + counts.member} ${counts.owner + counts.admin + counts.member === 1 ? 'member' : 'members'}` : null,
    counts.guest ? `${counts.guest} ${counts.guest === 1 ? 'guest' : 'guests'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div>
      <SectionHeader
        title="Members"
        description={admin ? 'Invite people, set what they can do and how much time they have each week.' : 'Everyone in this workspace. Only admins can invite people or change roles.'}
        actions={
          admin && (
            <Button variant="primary" icon={<UserPlus size={14} />} onClick={() => setInviting(Date.now())}>
              Invite people
            </Button>
          )
        }
      />

      {loading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : members.error ? (
        <EmptyState title="Could not load members" action={<Button onClick={() => void members.refetch()}>Try again</Button>} />
      ) : (
        <>
          <Panel
            title={summary || 'Members'}
            actions={
              people.length > 5 && (
                <label className="relative w-full sm:w-56">
                  <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-4" />
                  <input
                    type="search"
                    aria-label="Search members"
                    placeholder="Search people…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-7 w-full rounded-md border border-line bg-panel pr-2 pl-7 text-xs outline-none placeholder:text-ink-4 focus:border-accent focus:ring-2 focus:ring-accent/20"
                  />
                </label>
              )
            }
          >
            <div className="hidden grid-cols-[minmax(0,1fr)_128px_150px_84px_32px] gap-x-3 border-b border-line px-3 py-1.5 text-[11px] font-medium tracking-wide text-ink-4 uppercase @2xl:grid" aria-hidden>
              <span>Person</span>
              <span>Role</span>
              <span className="pl-1.5">Capacity</span>
              <span>Joined</span>
              <span />
            </div>
            {shown.length ? (
              <ul className="divide-y divide-line">
                {shown.map((p) => (
                  <MemberRow
                    key={p.user_id}
                    person={p}
                    isMe={p.user_id === me}
                    myRole={role}
                    ownerCount={ownerCount}
                    weekStart={weekStart}
                    onRole={(r) => requestRole(p, r)}
                    onRemove={() => setRemoving(p)}
                  />
                ))}
              </ul>
            ) : (
              <div className="flex flex-col items-center gap-1 px-4 py-8 text-center text-[13px] text-ink-3">
                <Users size={18} className="text-ink-4" />
                {q ? `Nobody matches “${search.trim()}”.` : 'Nobody here yet.'}
              </div>
            )}
          </Panel>

          {admin && <InvitesPanel names={names} />}
        </>
      )}

      {admin && inviteKey !== 0 && (
        <InviteDialog
          key={inviteKey}
          open
          onOpenChange={(o) => {
            if (o) return;
            setInviting(0);
            if (params.has('invite')) {
              setParams(
                (p) => {
                  p.delete('invite');
                  return p;
                },
                { replace: true },
              );
            }
          }}
          memberEmails={memberEmails}
        />
      )}

      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          danger
          title={`Remove ${removing.profile.display_name || removing.profile.email}?`}
          description="They lose access to this workspace right away. Their tasks, comments and history stay. You can invite them again later."
          confirmLabel="Remove"
          onConfirm={() => void remove(removing)}
        />
      )}

      {pendingRole && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPendingRole(null)}
          danger={pendingRole.person.user_id === me}
          title={pendingRole.person.user_id === me ? `Make yourself ${pendingRole.role === 'guest' ? 'a guest' : 'a member'}?` : `Make ${pendingRole.person.profile.display_name} a guest?`}
          description={
            pendingRole.person.user_id === me
              ? 'You will no longer be able to manage people or workspace settings. Only another admin can give that back.'
              : 'Guests only see the spaces, folders and lists shared with them. They lose access to everything else.'
          }
          confirmLabel={`Change to ${roleLabel(pendingRole.role).toLowerCase()}`}
          onConfirm={() => void applyRole(pendingRole.person, pendingRole.role)}
        />
      )}
    </div>
  );
}
