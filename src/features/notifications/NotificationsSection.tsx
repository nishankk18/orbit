/**
 * Settings > Notifications: which notifications reach my Inbox in this workspace, the daily email
 * digest, and what I have muted. Every change saves at once.
 */
import { BellOff, X } from 'lucide-react';
import { Link } from 'react-router-dom';

import { savePrefs, setMuted, useNotificationPrefs } from '../../data/notificationPrefs';
import { useMyProfile } from '../../data/session';
import { useTree, useWs } from '../../data/workspace';
import { errorMessage } from '../../lib/errors';
import { Button, IconButton } from '../../ui/Button';
import { EmptyState, Spinner, Switch } from '../../ui/misc';
import { Panel, Row, SectionHeader } from '../settings/ui';
import { TYPE_GROUPS, typeOn } from './prefs';

export function NotificationsSection() {
  const { workspace } = useWs();
  const ws = workspace.id;
  const prefs = useNotificationPrefs(ws);
  const tz = useMyProfile().data?.timezone;
  const tree = useTree(ws);

  if (prefs.isPending) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (prefs.isError) {
    return (
      <EmptyState
        title="Couldn’t load your notification settings"
        action={
          <Button size="sm" onClick={() => void prefs.refetch()}>
            Try again
          </Button>
        }
      >
        {errorMessage(prefs.error)}
      </EmptyState>
    );
  }
  const p = prefs.data;
  const nodeName = (id: string) => tree.byId.get(id)?.name;
  const mutedNodes = p.muted_node_ids.filter((id) => nodeName(id));

  return (
    <div>
      <SectionHeader title="Notifications" description={`What reaches your Inbox and email in ${workspace.name}. Only you see these settings.`} />

      {TYPE_GROUPS.map((g) => (
        <Panel key={g.title} title={g.title} description={g.description}>
          {g.types.map((t) => (
            <Row key={t.kind} label={t.label} hint={t.hint}>
              <Switch label={t.label} checked={typeOn(p, t.kind)} onChange={(on) => void savePrefs(ws, { types: { ...p.types, [t.kind]: on } })} />
            </Row>
          ))}
        </Panel>
      ))}

      <Panel title="Email" description={`Sent around 8am in your time zone${tz ? ` (${tz})` : ''}, only on days with something to report.`}>
        <Row label="Daily digest" hint="Tasks due today, overdue tasks and tasks newly assigned to you.">
          <Switch label="Daily digest" checked={p.digest} onChange={(on) => void savePrefs(ws, { digest: on })} />
        </Row>
        <Row label="Mentions in the digest" hint="Unread @mentions and comments assigned to you.">
          {/* Shown off while the digest is off, so turning it on turns the digest on too. */}
          <Switch label="Mentions in the digest" checked={p.digest && p.email_mentions} onChange={(on) => void savePrefs(ws, on ? { digest: true, email_mentions: true } : { email_mentions: false })} />
        </Row>
        <p className="border-t border-line px-4 py-2.5 text-xs text-ink-3">
          Change your time zone in{' '}
          <Link to={`/w/${workspace.slug}/settings/profile`} className="text-accent hover:underline">
            My profile
          </Link>
          .
        </p>
      </Panel>

      <Panel title="Muted" description="Activity in muted places and tasks stays out of your Inbox. Use “Mute notifications” in a space, folder, list or task menu.">
        {mutedNodes.length + p.muted_task_ids.length === 0 ? (
          <div className="flex items-center gap-2 px-4 py-3.5 text-[13px] text-ink-3">
            <BellOff size={14} aria-hidden />
            Nothing is muted.
          </div>
        ) : (
          <ul>
            {mutedNodes.map((id) => (
              <MutedRow key={id} label={nodeName(id)!} onUnmute={() => void setMuted(ws, { type: 'node', id }, false)} />
            ))}
            {p.muted_task_ids.length > 0 && <MutedRow label={p.muted_task_ids.length === 1 ? '1 task' : `${p.muted_task_ids.length} tasks`} onUnmute={() => void savePrefs(ws, { muted_task_ids: [] })} />}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function MutedRow({ label, onUnmute }: { label: string; onUnmute: () => void }) {
  return (
    <li className="flex items-center gap-2 border-t border-line px-4 py-2 text-[13px] first:border-t-0">
      <BellOff size={14} aria-hidden className="shrink-0 text-ink-3" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <IconButton label={`Unmute ${label}`} onClick={onUnmute}>
        <X size={14} />
      </IconButton>
    </li>
  );
}
