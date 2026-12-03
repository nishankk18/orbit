/**
 * Notification types, their defaults and what counts as important. The defaults mirror
 * private.notify_default() in supabase/migrations/20261117100100_notifications.sql: field changes on
 * followed tasks are opt-in, everything else is on.
 */
import type { NotificationPrefs } from '../../data/notificationPrefs';

export type TypeOption = { kind: string; label: string; hint: string };

export const TYPE_GROUPS: { title: string; description: string; types: TypeOption[] }[] = [
  {
    title: 'For you',
    description: 'Things addressed to you. These still reach you from muted tasks and places.',
    types: [
      { kind: 'assigned', label: 'Assigned to you', hint: 'Someone assigns you a task.' },
      { kind: 'mention', label: 'Mentions', hint: 'Someone @mentions you in a comment.' },
      { kind: 'comment_assigned', label: 'Comments assigned to you', hint: 'Someone gives you a comment to act on.' },
      { kind: 'reply', label: 'Replies', hint: 'Someone replies to your comment.' },
      { kind: 'due_soon', label: 'Due soon', hint: 'A task assigned to you is due within 24 hours.' },
      { kind: 'form', label: 'Form responses', hint: 'Someone answers a form that assigns you, or a form you made that assigns nobody.' },
    ],
  },
  {
    title: 'Tasks you follow',
    description: 'You follow tasks you create, comment on or are added to as a watcher.',
    types: [
      { kind: 'comment', label: 'New comments', hint: 'Someone comments on a task you follow.' },
      { kind: 'status', label: 'Status changes', hint: 'A task you follow moves to another status.' },
      { kind: 'due_date', label: 'Due date changes', hint: 'A task you follow gets a new due date.' },
      { kind: 'priority', label: 'Priority changes', hint: 'A task you follow gets a new priority.' },
    ],
  },
];

const OFF_BY_DEFAULT = new Set(['status', 'due_date', 'priority']);

export function typeOn(prefs: Pick<NotificationPrefs, 'types'>, kind: string): boolean {
  const v = prefs.types[kind];
  return typeof v === 'boolean' ? v : !OFF_BY_DEFAULT.has(kind);
}
