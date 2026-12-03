import { DatabaseBackup, Lock, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';

import { DocPage, usePageMeta } from './Layout';

const HIGHLIGHTS = [
  { icon: ShieldCheck, title: 'Permissions in the database', body: 'Every read and write is checked by row-level security in Postgres, not just hidden in the app.' },
  { icon: Lock, title: 'Encrypted in transit and at rest', body: 'TLS for every connection. Our database provider encrypts stored data and files.' },
  { icon: DatabaseBackup, title: 'Daily backups', body: 'Managed backups by our database provider, plus a 30-day trash for deleted work.' },
];

export default function Security() {
  usePageMeta('Security · Orbit', 'How Orbit protects your data: row-level security, encryption in transit, managed backups and responsible disclosure.');
  return (
    <DocPage eyebrow="Trust" title="Security at Orbit" intro={<p>Your team’s plans are some of your most sensitive data. This page explains how we protect them.</p>}>
      <div className="grid gap-4 sm:grid-cols-3">
        {HIGHLIGHTS.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-xl border border-line bg-panel p-4 shadow-card">
            <Icon size={18} className="text-accent" aria-hidden />
            <h3 className="!mt-3 text-[14px]">{title}</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-3">{body}</p>
          </div>
        ))}
      </div>

      <h2>Access control</h2>
      <p>
        Orbit enforces permissions with <strong>row-level security</strong> in Postgres. Each query only returns the workspaces, spaces, lists and tasks the signed-in person is allowed to see, so a bug in the app cannot show one customer’s data to another. Live updates use private channels that are authorised the same way.
      </p>
      <ul>
        <li>
          Roles: owner, admin, member and guest. Guests only see what has been shared with them, with view, comment, edit or full access.
        </li>
        <li>
          Private spaces, folders and lists are visible only to the people they are shared with.
        </li>
        <li>
          Sign-in by one-time email link, password or Google. Invite links are stored as hashes and can be revoked.
        </li>
      </ul>
      <p>Our permission rules are covered by automated tests for every role, run on every change.</p>

      <h2>Encryption</h2>
      <p>All traffic to Orbit uses HTTPS (TLS 1.2 or later). Data and uploaded files are stored with our infrastructure provider, [Database provider], which encrypts them at rest.</p>

      <h2>Backups and recovery</h2>
      <p>Our database provider takes automatic daily backups [and point-in-time recovery for the last N days]. Deleted tasks and lists go to a trash where they can be restored for 30 days, and most changes can be undone right away.</p>

      <h2>Application security</h2>
      <ul>
        <li>A strict Content Security Policy and other security headers on every page.</li>
        <li>Task writes go through a single validated database function, so values are checked by type on the server.</li>
        <li>Dependencies are kept up to date, and changes are reviewed and tested before release.</li>
      </ul>

      <h2>Responsible disclosure</h2>
      <p>
        If you believe you have found a security issue, please email <strong>[security@your-domain]</strong> with the steps to reproduce it. We will acknowledge your report within [3] business days and keep you updated. Please give us reasonable time to fix the issue before sharing it publicly, and do not access other people’s data or
        disrupt the service while testing. We will not take legal action against good-faith research that follows these guidelines.
      </p>

      <h2>Questions</h2>
      <p>
        For security questionnaires or more detail, contact [security@your-domain]. See also our <Link to="/privacy">privacy policy</Link>.
      </p>
    </DocPage>
  );
}
