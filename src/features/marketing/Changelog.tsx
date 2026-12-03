import { DocPage, usePageMeta } from './Layout';

/** Newest first. Add an entry here with each release. */
const ENTRIES: { date: string; title: string; items: string[] }[] = [
  {
    date: '2026-11-17',
    title: 'A new home for Orbit on the web',
    items: ['Public pricing: Free, Pro and Business, billed exactly per seat with free guests', 'New security, privacy and terms pages', 'Links to the terms and privacy policy from the sign-in page'],
  },
  {
    date: '2026-10-20',
    title: 'Faster everywhere',
    items: ['Lists with 10,000 tasks scroll smoothly', 'Command palette (Cmd+K) for tasks, places and actions', 'Quick add understands dates, people, priorities and tags in plain English', 'Bulk edit any selection of tasks, with Undo'],
  },
  {
    date: '2026-09-29',
    title: 'Views for every way of working',
    items: ['Calendar with month and week views and drag to reschedule', 'Gantt timeline with dependencies you draw by dragging', 'Workload view against each person’s capacity', 'Table view with spreadsheet-style editing and totals'],
  },
  {
    date: '2026-09-01',
    title: 'Orbit 1.0',
    items: ['Spaces, folders and lists with statuses per space', 'List and Board views with custom fields, formulas and rollups', 'Guests who see only what you share with them', 'Home, Inbox, recurring tasks and a 30-day trash'],
  },
];

const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export default function Changelog() {
  usePageMeta('Changelog · Orbit', 'New features and improvements in Orbit.');
  return (
    <DocPage eyebrow="Product" title="Changelog" intro={<p>What is new in Orbit.</p>}>
      <ol className="!mt-2 !list-none !pl-0">
        {ENTRIES.map((e) => (
          <li key={e.date} className="!mt-0 grid gap-2 border-t border-line py-8 sm:grid-cols-[160px_1fr]">
            <time dateTime={e.date} className="text-[13px] text-ink-3">
              {fmt(e.date)}
            </time>
            <div>
              <h2 className="!mt-0 !text-lg">{e.title}</h2>
              <ul className="mt-3">
                {e.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </DocPage>
  );
}
