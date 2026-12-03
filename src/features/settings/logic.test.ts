import { describe, expect, it } from 'vitest';

import {
  avatarPath,
  avatarPathFromUrl,
  capacitySummary,
  expiryLabel,
  filterZones,
  hoursInput,
  leaveError,
  normalizePrefix,
  parseEmails,
  prefixError,
  removeError,
  roleChangeError,
  weekOrder,
  zoneLabel,
  zoneOffset,
} from './logic';

describe('task ID prefix', () => {
  it('keeps letters and digits, upper case, six at most', () => {
    expect(normalizePrefix('orb-it 2026!')).toBe('ORBIT2');
    expect(normalizePrefix('')).toBe('');
  });

  it('explains what the database would reject', () => {
    expect(prefixError('ORB')).toBeNull();
    expect(prefixError('A1')).toBeNull();
    expect(prefixError('')).toBe('Enter a prefix.');
    expect(prefixError('1AB')).toBe('Start with a letter.');
    expect(prefixError('ABCDEFG')).toBe('Use up to 6 letters and digits.');
  });
});

describe('invite emails', () => {
  it('splits pasted lists and drops duplicates', () => {
    expect(parseEmails('a@x.co, B@x.co\nb@x.co; c@x.co  d@x.co')).toEqual({ valid: ['a@x.co', 'b@x.co', 'c@x.co', 'd@x.co'], invalid: [] });
  });

  it('reads "Name <email>" and reports what is not an address', () => {
    expect(parseEmails('Sam Lee <sam@x.co>, "Alex" <alex@x.co>, nope, jo@x')).toEqual({ valid: ['sam@x.co', 'alex@x.co'], invalid: ['nope', 'jo@x'] });
  });

  it('labels expiry', () => {
    const now = new Date('2026-10-08T12:00:00Z');
    expect(expiryLabel('2026-10-08T11:00:00Z', now)).toEqual({ label: 'Expired', expired: true });
    expect(expiryLabel('2026-10-08T20:00:00Z', now)).toEqual({ label: 'Expires in 8 hours', expired: false });
    expect(expiryLabel('2026-10-08T12:40:00Z', now).label).toBe('Expires within the hour');
    expect(expiryLabel('2026-10-09T13:00:00Z', now).label).toBe('Expires tomorrow');
    expect(expiryLabel('2026-10-22T12:00:00Z', now).label).toBe('Expires in 14 days');
  });

  it('says 14 days for an invite made a moment ago', () => {
    // The page's clock is a little ahead of the server's stamp.
    const now = new Date('2026-10-08T12:00:05Z');
    expect(expiryLabel('2026-10-22T12:00:00Z', now).label).toBe('Expires in 14 days');
    expect(expiryLabel('2026-10-12T02:00:00Z', now).label).toBe('Expires in 4 days');
  });
});

describe('roles', () => {
  it('mirrors set_member_role', () => {
    expect(roleChangeError('member', 'guest', 'member', 1)).toBe('Only admins can change roles.');
    expect(roleChangeError('admin', 'member', 'admin', 1)).toBeNull();
    expect(roleChangeError('admin', 'member', 'owner', 1)).toBe('Only an owner can change ownership.');
    expect(roleChangeError('admin', 'owner', 'member', 2)).toBe('Only an owner can change ownership.');
    expect(roleChangeError('owner', 'owner', 'admin', 1)).toMatch(/at least one owner/);
    expect(roleChangeError('owner', 'owner', 'admin', 2)).toBeNull();
    expect(roleChangeError('owner', 'member', 'owner', 1)).toBeNull();
    expect(roleChangeError('member', 'member', 'member', 1)).toBeNull();
  });

  it('mirrors remove_member', () => {
    expect(removeError('member', 'guest')).toBe('Only admins can remove people.');
    expect(removeError('admin', 'owner')).toMatch(/Owners cannot be removed/);
    expect(removeError('admin', 'member')).toBeNull();
    expect(leaveError('owner', 1)).toMatch(/only owner/);
    expect(leaveError('owner', 2)).toBeNull();
    expect(leaveError('member', 1)).toBeNull();
  });
});

describe('capacity', () => {
  it('summarises a standard week', () => {
    expect(capacitySummary({ '1': 480, '2': 480, '3': 480, '4': 480, '5': 480, '6': 0, '7': 0 })).toEqual({ total: 2400, label: '40h a week', detail: 'Mon–Fri, 8h a day' });
  });

  it('lists scattered days and uneven hours', () => {
    expect(capacitySummary({ '1': 240, '3': 240, '5': 120 })).toEqual({ total: 600, label: '10h a week', detail: 'Mon, Wed, Fri' });
    expect(capacitySummary({ '1': 60, '2': 60, '3': 60, '4': 60, '5': 60, '6': 60, '7': 60 }).detail).toBe('Every day, 1h a day');
    expect(capacitySummary({}).label).toBe('Not working');
    expect(capacitySummary(null).total).toBe(0);
  });

  it('follows the week start for ranges', () => {
    expect(weekOrder(7)).toEqual([7, 1, 2, 3, 4, 5, 6]);
    expect(capacitySummary({ '7': 300, '1': 300, '2': 300, '3': 300, '4': 300 }, 7).detail).toBe('Sun–Thu, 5h a day');
  });

  it('reads hours typed in a box', () => {
    expect(hoursInput('7.5')).toBe(450);
    expect(hoursInput('8h')).toBe(480);
    expect(hoursInput('6,5')).toBe(390);
    expect(hoursInput('')).toBe(0);
    expect(hoursInput('25')).toBeNull();
    expect(hoursInput('lots')).toBeNull();
  });
});

describe('time zones', () => {
  it('labels and filters zones', () => {
    const now = new Date('2026-10-08T12:00:00Z');
    expect(zoneOffset('America/New_York', now)).toBe('GMT-4');
    expect(zoneOffset('Not/AZone', now)).toBe('');
    expect(zoneLabel('America/Argentina/Buenos_Aires')).toBe('America / Argentina / Buenos Aires');
    const zones = ['America/New_York', 'Europe/London', 'Asia/Kolkata'];
    const offset = (z: string) => zoneOffset(z, now);
    expect(filterZones(zones, 'new york', offset)).toEqual(['America/New_York']);
    expect(filterZones(zones, 'gmt+5:30', offset)).toEqual(['Asia/Kolkata']);
    expect(filterZones(zones, '', offset)).toEqual(zones);
  });
});

describe('avatars', () => {
  it('stores each upload under a fresh name in my folder', () => {
    expect(avatarPath('u1', 'Me.JPG', 'image/jpeg', 42)).toBe('u1/42.jpg');
    expect(avatarPath('u1', 'blob', 'image/webp', 42)).toBe('u1/42.webp');
  });

  it('finds my old file from its public URL, and only mine', () => {
    expect(avatarPathFromUrl('http://127.0.0.1:54321/storage/v1/object/public/avatars/u1/42.jpg?t=1', 'u1')).toBe('u1/42.jpg');
    expect(avatarPathFromUrl('http://127.0.0.1:54321/storage/v1/object/public/avatars/u2/42.jpg', 'u1')).toBeNull();
    expect(avatarPathFromUrl('https://lh3.googleusercontent.com/a/photo', 'u1')).toBeNull();
    expect(avatarPathFromUrl(null, 'u1')).toBeNull();
  });
});
