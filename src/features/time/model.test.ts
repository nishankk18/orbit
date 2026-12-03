import { describe, expect, it } from 'vitest';

import { bucketByDay, entryMinutes, formatClock, manualRange, toCsv } from './model';

const TZ = 'America/New_York';

describe('time model', () => {
  it('formats a running clock', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(65_000)).toBe('1:05');
    expect(formatClock(3_725_000)).toBe('1:02:05');
  });

  it('counts running entries up to now', () => {
    const now = Date.parse('2026-11-17T15:30:00Z');
    expect(entryMinutes({ started_at: '2026-11-17T15:00:00Z', ended_at: null, minutes: null, billable: false }, now)).toBe(30);
    expect(entryMinutes({ started_at: '2026-11-17T10:00:00Z', ended_at: '2026-11-17T11:00:00Z', minutes: 60, billable: false }, now)).toBe(60);
  });

  it('buckets entries by the day they started in the viewer zone', () => {
    const entries = [
      // 01:00 UTC on the 17th is still the 16th in New York.
      { started_at: '2026-11-17T01:00:00Z', ended_at: '2026-11-17T02:00:00Z', minutes: 60, billable: true },
      { started_at: '2026-11-17T15:00:00Z', ended_at: '2026-11-17T15:30:00Z', minutes: 30, billable: false },
      { started_at: '2026-12-01T15:00:00Z', ended_at: '2026-12-01T15:30:00Z', minutes: 30, billable: false },
    ];
    const r = bucketByDay(entries, ['2026-11-16', '2026-11-17'], TZ, Date.now());
    expect(r.days.map((d) => [d.day, d.total, d.billable])).toEqual([
      ['2026-11-16', 60, 60],
      ['2026-11-17', 30, 0],
    ]);
    expect([r.total, r.billable]).toEqual([90, 60]);
  });

  it('places manual entries: ending now today, from 9:00 on other days', () => {
    const now = new Date('2026-11-17T18:00:00Z');
    expect(manualRange('2026-11-17', 90, TZ, now)).toEqual({ started_at: '2026-11-17T16:30:00.000Z', ended_at: '2026-11-17T18:00:00.000Z' });
    // 02:00 in New York: 3h "today" must not start yesterday.
    expect(manualRange('2026-11-17', 180, TZ, new Date('2026-11-17T07:00:00Z'))).toEqual({ started_at: '2026-11-17T05:00:00.000Z', ended_at: '2026-11-17T08:00:00.000Z' });
    expect(manualRange('2026-11-10', 30, TZ, now)).toEqual({ started_at: '2026-11-10T14:00:00.000Z', ended_at: '2026-11-10T14:30:00.000Z' });
  });

  it('exports spreadsheet-safe CSV', () => {
    const csv = toCsv(
      [{ person: 'Sam', taskRef: 'ORB-4', task: '=HYPERLINK("x")', list: 'Launch', started_at: '2026-11-17T15:00:00Z', ended_at: '2026-11-17T16:30:00Z', minutes: 90, billable: true, note: 'a, b' }],
      TZ,
    );
    const [header, row] = csv.split('\r\n');
    expect(header).toBe('Date,Person,Task ID,Task,List,Start,End,Minutes,Hours,Billable,Note');
    expect(row).toBe(`2026-11-17,Sam,ORB-4,"'=HYPERLINK(""x"")",Launch,2026-11-17 10:00,2026-11-17 11:30,90,1.50,Yes,"a, b"`);
  });
});
