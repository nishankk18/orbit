-- The same cases as src/lib/recurrence.test.ts: the database and the app must agree.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

select is(private.next_occurrence(c.rec::jsonb, c.base::timestamptz, c.all_day), c.expected::timestamptz, c.name)
from (values
  ('daily', '{"freq": "day", "interval": 1}', '2026-10-08T00:00:00Z', true, '2026-10-09T00:00:00Z'),
  ('every 3 days', '{"freq": "day", "interval": 3}', '2026-10-30T00:00:00Z', true, '2026-11-02T00:00:00Z'),
  ('weekly', '{"freq": "week", "interval": 1}', '2026-10-08T00:00:00Z', true, '2026-10-15T00:00:00Z'),
  ('mon and thu from a monday', '{"freq": "week", "interval": 1, "weekdays": [1, 4]}', '2026-10-05T00:00:00Z', true, '2026-10-08T00:00:00Z'),
  ('mon and thu from a thursday', '{"freq": "week", "interval": 1, "weekdays": [1, 4]}', '2026-10-08T00:00:00Z', true, '2026-10-12T00:00:00Z'),
  ('every other week on monday', '{"freq": "week", "interval": 2, "weekdays": [1]}', '2026-10-05T00:00:00Z', true, '2026-10-19T00:00:00Z'),
  ('monthly on the 31st clamps', '{"freq": "month", "interval": 1, "monthday": 31}', '2026-01-31T00:00:00Z', true, '2026-02-28T00:00:00Z'),
  ('monthly on the 31st recovers', '{"freq": "month", "interval": 1, "monthday": 31}', '2026-02-28T00:00:00Z', true, '2026-03-31T00:00:00Z'),
  ('monthly on the last day', '{"freq": "month", "interval": 1, "monthday": -1}', '2026-04-30T00:00:00Z', true, '2026-05-31T00:00:00Z'),
  ('second tuesday', '{"freq": "month", "interval": 1, "nth": {"n": 2, "weekday": 2}}', '2026-10-13T00:00:00Z', true, '2026-11-10T00:00:00Z'),
  ('last friday', '{"freq": "month", "interval": 1, "nth": {"n": -1, "weekday": 5}}', '2026-10-30T00:00:00Z', true, '2026-11-27T00:00:00Z'),
  ('yearly from a leap day', '{"freq": "year", "interval": 1}', '2028-02-29T00:00:00Z', true, '2029-02-28T00:00:00Z'),
  ('9am across DST', '{"freq": "week", "interval": 1, "tz": "America/New_York"}', '2026-10-30T13:00:00Z', false, '2026-11-06T14:00:00Z'),
  ('9am Sydney across DST', '{"freq": "day", "interval": 1, "tz": "Australia/Sydney"}', '2026-10-02T23:00:00Z', false, '2026-10-03T22:00:00Z')
) as c(name, rec, base, all_day, expected);

select * from finish();
rollback;
