/**
 * "Mute notifications" for the node menu and the task menu. Muting quiets activity on tasks you
 * follow; assignments, mentions and replies still come through.
 */
import { Bell, BellOff } from 'lucide-react';

import { setMuted, useNotificationPrefs } from '../../data/notificationPrefs';
import { MenuItem } from '../../ui/Menu';

export function MuteMenuItem({ workspaceId, target, ancestorIds = [] }: { workspaceId: string; target: { type: 'node' | 'task'; id: string }; ancestorIds?: readonly string[] }) {
  const prefs = useNotificationPrefs(workspaceId).data;
  const list = target.type === 'node' ? prefs?.muted_node_ids : prefs?.muted_task_ids;
  const muted = !!list?.includes(target.id);
  // Muted through a parent: unmuting here would do nothing, so say where it comes from instead.
  const inherited = !muted && ancestorIds.some((id) => prefs?.muted_node_ids.includes(id));

  if (inherited) {
    return (
      <MenuItem disabled icon={<BellOff size={14} />}>
        Muted by a parent
      </MenuItem>
    );
  }
  return (
    <MenuItem disabled={!prefs} icon={muted ? <Bell size={14} /> : <BellOff size={14} />} onSelect={() => void setMuted(workspaceId, target, !muted)}>
      {muted ? 'Unmute notifications' : 'Mute notifications'}
    </MenuItem>
  );
}
