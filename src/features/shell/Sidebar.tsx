import {
  Check,
  ChevronsUpDown,
  House,
  Inbox,
  Keyboard,
  Layers,
  LogOut,
  Monitor,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Star,
  Sun,
  Timer,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';

import { useUnreadCount } from '../../data/inbox';
import { signOut, useMyProfile } from '../../data/session';
import { useFavorites, useMyWorkspaces, useTree, useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { inkOn } from '../../lib/contrast';
import { useUi, type Theme } from '../../stores/ui';
import { Avatar } from '../../ui/Avatar';
import { IconButton } from '../../ui/Button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../../ui/Menu';
import { Kbd } from '../../ui/misc';
import { NodeIcon } from '../nodes/NodeIcon';
import { useNodeDialogs } from '../nodes/dialogs';
import { rememberWorkspace } from '../auth/guards';
import { SidebarTree } from './SidebarTree';
import { TimerPill } from '../time/TimerPill';

function NavItem({ to, icon, children, badge, end }: { to: string; icon: ReactNode; children: ReactNode; badge?: number; end?: boolean }) {
  const setMobileNav = useUi((s) => s.setMobileNav);
  return (
    <NavLink
      to={to}
      end={end}
      onClick={() => setMobileNav(false)}
      className={({ isActive }) =>
        cn('flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[13px] pointer-coarse:h-9', isActive ? 'bg-active font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink')
      }
    >
      <span className="flex size-4 items-center justify-center text-ink-3">{icon}</span>
      <span className="flex-1 truncate">{children}</span>
      {!!badge && <span className="min-w-[18px] rounded-full bg-accent px-1.5 text-center text-[10px] leading-[18px] font-semibold text-white">{badge > 99 ? '99+' : badge}</span>}
    </NavLink>
  );
}

function WorkspaceSwitcher() {
  const { workspace, role } = useWs();
  const workspaces = useMyWorkspaces().data ?? [];
  const navigate = useNavigate();
  return (
    <Menu>
      <MenuTrigger asChild>
        <button className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-left hover:bg-hover">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-bold" style={{ background: workspace.color, color: inkOn(workspace.color) }}>
            {workspace.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{workspace.name}</span>
          <ChevronsUpDown size={14} className="shrink-0 text-ink-4" />
        </button>
      </MenuTrigger>
      <MenuContent className="w-64">
        <MenuLabel>Workspaces</MenuLabel>
        {workspaces.map((w) => (
          <MenuItem
            key={w.id}
            icon={<span className="flex size-4 items-center justify-center rounded text-[9px] font-bold" style={{ background: w.color, color: inkOn(w.color) }}>{w.name.slice(0, 1).toUpperCase()}</span>}
            onSelect={() => {
              rememberWorkspace(w.slug);
              navigate(`/w/${w.slug}/home`);
            }}
          >
            <span className="flex items-center gap-2">
              {w.name}
              {w.id === workspace.id && <Check size={13} className="text-accent" />}
            </span>
          </MenuItem>
        ))}
        <MenuSeparator />
        {(role === 'owner' || role === 'admin') && (
          <MenuItem icon={<UserPlus size={14} />} onSelect={() => navigate(`/w/${workspace.slug}/settings/members?invite=1`)}>
            Invite people
          </MenuItem>
        )}
        <MenuItem icon={<Settings size={14} />} onSelect={() => navigate(`/w/${workspace.slug}/settings`)}>
          Workspace settings
        </MenuItem>
        <MenuItem icon={<Plus size={14} />} onSelect={() => navigate('/onboarding')}>
          Create a workspace
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function UserMenu() {
  const profile = useMyProfile().data;
  const { workspace } = useWs();
  const navigate = useNavigate();
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const setShortcuts = useUi((s) => s.setShortcuts);
  const themes: { id: Theme; label: string; icon: ReactNode }[] = [
    { id: 'light', label: 'Light', icon: <Sun size={14} /> },
    { id: 'dark', label: 'Dark', icon: <Moon size={14} /> },
    { id: 'system', label: 'System', icon: <Monitor size={14} /> },
  ];
  return (
    <Menu>
      <MenuTrigger asChild>
        <button className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 hover:bg-hover" aria-label={`Account: ${profile?.display_name ?? ''}`}>
          <Avatar person={profile ? { ...profile } : undefined} size="md" tooltip={false} />
          <span className="min-w-0 flex-1 truncate text-left text-[13px] text-ink-2">{profile?.display_name}</span>
        </button>
      </MenuTrigger>
      <MenuContent side="top" className="w-60">
        <div className="px-2 py-1.5">
          <div className="truncate text-[13px] font-medium">{profile?.display_name}</div>
          <div className="truncate text-xs text-ink-3">{profile?.email}</div>
        </div>
        <MenuSeparator />
        <MenuItem icon={<Settings size={14} />} onSelect={() => navigate(`/w/${workspace.slug}/settings/profile`)}>
          Profile & preferences
        </MenuItem>
        <MenuItem icon={<Keyboard size={14} />} shortcut="?" onSelect={() => setShortcuts(true)}>
          Keyboard shortcuts
        </MenuItem>
        <MenuSeparator />
        <MenuLabel>Theme</MenuLabel>
        {themes.map((t) => (
          <MenuItem key={t.id} icon={t.icon} onSelect={() => setTheme(t.id)}>
            <span className="flex items-center gap-2">
              {t.label} {theme === t.id && <Check size={13} className="text-accent" />}
            </span>
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem icon={<LogOut size={14} />} onSelect={() => void signOut().then(() => navigate('/signin'))}>
          Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function Sidebar() {
  const { workspace, role } = useWs();
  const tree = useTree(workspace.id);
  const favorites = useFavorites(workspace.id).data ?? [];
  const unread = useUnreadCount(workspace.id).data ?? 0;
  const setPalette = useUi((s) => s.setPalette);
  const toggleSidebar = useUi((s) => s.toggleSidebar);
  const show = useNodeDialogs((s) => s.show);
  const base = `/w/${workspace.slug}`;
  const favNodes = favorites.filter((f) => f.target_type === 'node').map((f) => tree.byId.get(f.target_id)).filter((n) => !!n);

  return (
    <nav className="flex h-full flex-col bg-sidebar" aria-label="Workspace">
      <div className="flex items-center gap-1 px-2 pt-2">
        <WorkspaceSwitcher />
        <IconButton label="Collapse sidebar" onClick={toggleSidebar} className="hidden md:inline-flex">
          <PanelLeftClose size={16} />
        </IconButton>
      </div>
      <div className="px-2 pt-1 pb-2">
        <button onClick={() => setPalette(true)} className="flex h-8 w-full items-center gap-2 rounded-lg border border-line bg-panel px-2 text-[13px] text-ink-3 shadow-card hover:text-ink-2">
          <Search size={14} />
          <span className="flex-1 text-left">Search</span>
          <Kbd className="pointer-coarse:hidden">⌘K</Kbd>
        </button>
      </div>
      <TimerPill />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <div className="space-y-px">
          <NavItem to={`${base}/home`} icon={<House size={15} />}>
            Home
          </NavItem>
          <NavItem to={`${base}/inbox`} icon={<Inbox size={15} />} badge={unread}>
            Inbox
          </NavItem>
          <NavItem to={`${base}/everything`} icon={<Layers size={15} />}>
            Everything
          </NavItem>
          <NavItem to={`${base}/timesheet`} icon={<Timer size={15} />}>
            Timesheet
          </NavItem>
        </div>

        {favNodes.length > 0 && (
          <div className="mt-5">
            <div className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
              <Star size={11} /> Favorites
            </div>
            <div className="space-y-px">
              {favNodes.map((n) => (
                <NavItem key={n.id} to={`${base}/n/${n.id}`} icon={<NodeIcon node={n} size="sm" />}>
                  {n.name}
                </NavItem>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5">
          <div className="group mb-1 flex items-center justify-between px-2">
            <span className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{role === 'guest' ? 'Shared with you' : 'Spaces'}</span>
            {role !== 'guest' && (
              <button aria-label="New space" className="rounded p-0.5 text-ink-3 hover:bg-hover hover:text-ink" onClick={() => show({ type: 'create', kind: 'space', parentId: null })}>
                <Plus size={14} />
              </button>
            )}
          </div>
          {tree.loading ? (
            <div className="space-y-1.5 px-2 pt-1">
              {[70, 55, 62].map((w) => (
                <div key={w} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
              ))}
            </div>
          ) : tree.roots.length ? (
            <SidebarTree tree={tree} />
          ) : (
            <p className="px-2 text-xs text-ink-4">{role === 'guest' ? 'Nothing has been shared with you yet.' : 'No spaces yet.'}</p>
          )}
        </div>
      </div>
      <div className="space-y-px border-t border-line px-2 py-2">
        <NavItem to={`${base}/trash`} icon={<Trash2 size={15} />}>
          Trash
        </NavItem>
        <NavItem to={`${base}/settings`} icon={<Settings size={15} />}>
          Settings
        </NavItem>
        <div className="flex items-center pt-1">
          <UserMenu />
        </div>
      </div>
    </nav>
  );
}
