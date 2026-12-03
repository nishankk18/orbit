/**
 * My profile: name, photo, colour, time zone, week start and theme. The profile is shared by every
 * workspace I belong to, so saving refreshes my profile everywhere it is cached.
 */
import { Command } from 'cmdk';
import { Camera, Check, ChevronsUpDown, Monitor, Moon, Sun, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { useNow } from '../../data/engine';
import { queryClient } from '../../data/queryClient';
import { useMyProfile, useUserId } from '../../data/session';
import { browserTimeZone, formatTime, isValidTimeZone } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import type { Profile } from '../../lib/types';
import { useUi, type Theme } from '../../stores/ui';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Input } from '../../ui/Input';
import { Segmented, Spinner, Swatches } from '../../ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { AVATAR_MAX_BYTES, AVATAR_TYPES, avatarPath, avatarPathFromUrl, filterZones, timeZones, zoneLabel, zoneOffset } from './logic';
import { Panel, Row, SectionHeader } from './ui';
import { DeleteAccountPanel, PasswordPanel } from '../account/AccountPanels';

type ProfilePatch = Partial<Pick<Profile, 'display_name' | 'avatar_url' | 'color' | 'timezone' | 'week_start'>>;

/** Optimistic: my profile changes at once, and is put back if the server says no. */
async function saveProfile(uid: string, patch: ProfilePatch): Promise<boolean> {
  const key = ['profile', uid];
  const prev = queryClient.getQueryData<Profile>(key);
  if (prev) queryClient.setQueryData(key, { ...prev, ...patch });
  const { error } = await supabase.from('profiles').update(patch).eq('id', uid);
  if (error) {
    if (prev) queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error));
    return false;
  }
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['profile'] }),
    // Every workspace's people list includes me.
    queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'ws' && q.queryKey[2] === 'profiles' }),
  ]);
  return true;
}

/** The zone list, mounted only while the picker is open: offsets for ~400 zones are not free. */
function TimeZoneList({ value, onPick }: { value: string; onPick: (tz: string) => void }) {
  const [search, setSearch] = useState('');
  const now = useNow();
  const zones = useMemo(() => timeZones(), []);
  const offsets = useMemo(() => new Map(zones.map((z) => [z, zoneOffset(z, now)])), [zones, now]);
  const shown = useMemo(() => filterZones(zones, search, (z) => offsets.get(z) ?? ''), [zones, search, offsets]);
  const browser = browserTimeZone();
  return (
    <Command shouldFilter={false} loop>
      <Command.Input autoFocus value={search} onValueChange={setSearch} aria-label="Search time zones" placeholder="Search by city or offset (GMT+2)…" className="h-9 w-full border-b border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-ink-4" />
      <Command.List className="max-h-80 overflow-y-auto p-1">
        {!search && browser !== value && (
          <Command.Item value={`browser:${browser}`} onSelect={() => onPick(browser)} className="flex h-9 items-center gap-2 rounded-md px-2 text-[13px] outline-none data-[selected=true]:bg-hover">
            <Monitor size={14} className="shrink-0 text-ink-3" />
            <span className="min-w-0 flex-1 truncate">Use this device's zone ({zoneLabel(browser)})</span>
          </Command.Item>
        )}
        {shown.length === 0 && <div className="px-2 py-3 text-xs text-ink-3">No time zone matches “{search}”</div>}
        {shown.map((z) => (
          <Command.Item key={z} value={z} onSelect={() => onPick(z)} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] outline-none data-[selected=true]:bg-hover">
            <span className="min-w-0 flex-1 truncate">{zoneLabel(z)}</span>
            <span className="shrink-0 text-xs text-ink-4">{offsets.get(z)}</span>
            <span className="flex size-4 shrink-0 items-center justify-center">{z === value && <Check size={13} className="text-accent" aria-label="Current" />}</span>
          </Command.Item>
        ))}
      </Command.List>
    </Command>
  );
}

function TimeZonePicker({ value, now, onChange }: { value: string; now: Date; onChange: (tz: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" id="tz" className="flex h-8 w-full max-w-sm items-center gap-2 rounded-lg border border-line bg-panel px-2.5 text-left text-[13px] hover:bg-hover" aria-label={`Time zone: ${zoneLabel(value)}`}>
          <span className="min-w-0 flex-1 truncate">{zoneLabel(value)}</span>
          <span className="shrink-0 text-xs text-ink-4">{zoneOffset(value, now)}</span>
          <ChevronsUpDown size={13} className="shrink-0 text-ink-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(360px,calc(100vw-32px))] p-0">
        <TimeZoneList
          value={value}
          onPick={(tz) => {
            onChange(tz);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function ProfileSection() {
  const uid = useUserId();
  const profile = useMyProfile();
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const now = useNow();
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<ProfilePatch>({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  if (profile.isLoading || !uid) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (!profile.data) {
    return (
      <div className="py-10 text-center text-[13px] text-ink-3">
        Could not load your profile. <button className="text-accent-ink hover:underline" onClick={() => void profile.refetch()}>Try again</button>
      </div>
    );
  }

  const p = profile.data;
  const current = { ...p, ...draft };
  const nameError = !current.display_name.trim() ? 'Enter your name.' : null;
  const dirty = (Object.keys(draft) as (keyof ProfilePatch)[]).some((k) => (k === 'display_name' ? draft[k]?.trim() : draft[k]) !== p[k]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!uid || !dirty || nameError) return;
    const patch: ProfilePatch = {};
    if (draft.display_name !== undefined && draft.display_name.trim() !== p.display_name) patch.display_name = draft.display_name.trim();
    if (draft.color !== undefined && draft.color !== p.color) patch.color = draft.color;
    if (draft.timezone !== undefined && draft.timezone !== p.timezone) patch.timezone = draft.timezone;
    if (draft.week_start !== undefined && draft.week_start !== p.week_start) patch.week_start = draft.week_start;
    setSaving(true);
    const ok = await saveProfile(uid, patch);
    setSaving(false);
    if (ok) {
      setDraft({});
      toast.success('Profile saved');
    }
  }

  async function upload(file: File) {
    if (!uid) return;
    if (!AVATAR_TYPES.includes(file.type)) return void toast.error('Choose a PNG, JPEG, WebP or GIF image.');
    if (file.size > AVATAR_MAX_BYTES) return void toast.error('Choose an image smaller than 5 MB.');
    setUploading(true);
    const path = avatarPath(uid, file.name, file.type);
    const { error } = await supabase.storage.from('avatars').upload(path, file, { contentType: file.type, upsert: true, cacheControl: '31536000' });
    if (error) {
      setUploading(false);
      return void toast.error(errorMessage(error, 'Could not upload that image.'));
    }
    const url = supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
    const old = avatarPathFromUrl(p.avatar_url, uid);
    const ok = await saveProfile(uid, { avatar_url: url });
    setUploading(false);
    // Clean up whichever file is no longer used.
    const unused = ok ? old : path;
    if (unused) void supabase.storage.from('avatars').remove([unused]);
    if (ok) toast.success('Photo updated');
  }

  async function removePhoto() {
    if (!uid) return;
    const old = avatarPathFromUrl(p.avatar_url, uid);
    setUploading(true);
    const ok = await saveProfile(uid, { avatar_url: null });
    setUploading(false);
    if (ok && old) void supabase.storage.from('avatars').remove([old]);
  }

  const themes: { value: Theme; label: React.ReactNode }[] = [
    { value: 'light', label: <span className="flex items-center gap-1"><Sun size={12} /> Light</span> },
    { value: 'dark', label: <span className="flex items-center gap-1"><Moon size={12} /> Dark</span> },
    { value: 'system', label: <span className="flex items-center gap-1"><Monitor size={12} /> System</span> },
  ];

  return (
    <div>
      <SectionHeader title="My profile" description="How you appear to others, and how Orbit shows dates and times to you. Shared across all your workspaces." />

      <form onSubmit={(e) => void save(e)}>
        <Panel>
          <Row label="Photo" hint="PNG, JPEG, WebP or GIF, up to 5 MB.">
            <div className="flex flex-wrap items-center gap-3">
              <Avatar person={{ ...p, display_name: current.display_name || p.display_name, color: current.color }} size="xl" tooltip={false} />
              <input
                ref={fileInput}
                type="file"
                accept={AVATAR_TYPES.join(',')}
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void upload(file);
                }}
              />
              <Button icon={<Camera size={14} />} loading={uploading} onClick={() => fileInput.current?.click()}>
                {p.avatar_url ? 'Change photo' : 'Upload photo'}
              </Button>
              {p.avatar_url && (
                <Button variant="ghost" icon={<Trash2 size={14} />} disabled={uploading} onClick={() => void removePhoto()}>
                  Remove
                </Button>
              )}
            </div>
          </Row>
          <Row label="Name" htmlFor="profile-name">
            <Input id="profile-name" value={current.display_name} maxLength={80} autoComplete="name" aria-invalid={!!nameError} onChange={(e) => setDraft({ ...draft, display_name: e.target.value })} />
            {nameError && <p className="mt-1 text-xs text-danger">{nameError}</p>}
          </Row>
          <Row label="Email" hint="The address you sign in with.">
            <div className="flex h-8 items-center truncate text-[13px] text-ink-2">{p.email ?? '—'}</div>
          </Row>
          <Row label="Colour" hint="Shown behind your initials when you have no photo.">
            <div role="group" aria-label="Profile colour" className="w-fit">
              <Swatches value={current.color} onChange={(color) => setDraft({ ...draft, color })} />
            </div>
          </Row>
          <Row label="Time zone" htmlFor="tz" hint={isValidTimeZone(current.timezone) ? `Due times, due-soon reminders and your 8am email digest use it. It is ${formatTime(now.toISOString(), current.timezone)} there now.` : 'Due times, due-soon reminders and your 8am email digest use it.'}>
            <TimeZonePicker value={current.timezone} now={now} onChange={(timezone) => setDraft({ ...draft, timezone })} />
          </Row>
          <Row label="Week starts on" hint="For calendars, date pickers and workload.">
            <div role="group" aria-label="Week starts on">
              <Segmented
                value={String(current.week_start) as '1' | '7'}
                onChange={(v) => setDraft({ ...draft, week_start: Number(v) })}
                options={[
                  { value: '1', label: 'Monday' },
                  { value: '7', label: 'Sunday' },
                ]}
              />
            </div>
          </Row>
          <div className="flex items-center justify-end gap-2 border-t border-line bg-subtle px-4 py-2.5">
            {dirty && (
              <Button variant="ghost" onClick={() => setDraft({})}>
                Discard
              </Button>
            )}
            <Button type="submit" variant="primary" loading={saving} disabled={!dirty || !!nameError}>
              Save changes
            </Button>
          </div>
        </Panel>
      </form>

      <Panel title="Appearance" description="Applies on this device right away.">
        <Row label="Theme">
          <div role="group" aria-label="Theme">
            <Segmented value={theme} onChange={setTheme} options={themes} />
          </div>
        </Row>
      </Panel>

      <PasswordPanel />
      <DeleteAccountPanel />
    </div>
  );
}
