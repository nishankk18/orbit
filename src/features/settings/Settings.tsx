/**
 * Settings: workspace sections (general, members, fields, tags, import and export) and the
 * person's own profile. A side nav on wide screens, scrolling tabs on phones; the section lives in
 * the URL (/settings/:section) so every section can be linked to.
 */
import { Bell, CreditCard, FileSpreadsheet, LayoutTemplate, Settings as SettingsIcon, Shapes, SlidersHorizontal, Tags, UserRound, Users, type LucideIcon } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, NavLink, useParams } from 'react-router-dom';

import { useWs } from '../../data/workspace';
import { NotificationsSection } from '../notifications/NotificationsSection';
import { cn } from '../../lib/cn';
import { useUi } from '../../stores/ui';
import { Spinner } from '../../ui/misc';
import { FieldsSection } from './FieldsSection';
import { GeneralSection } from './GeneralSection';
import { MembersSection } from './MembersSection';
import { ProfileSection } from './ProfileSection';
import { TagsSection } from './TagsSection';
import { TemplatesSection } from '../templates/TemplatesSection';

// The CSV parser only loads for the one section that needs it.
const ImportSection = lazy(() => import('./ImportSection'));
const BillingSection = lazy(() => import('../billing/BillingSection'));

type SectionId = 'general' | 'members' | 'fields' | 'tags' | 'templates' | 'import' | 'billing' | 'profile' | 'notifications';

const SECTIONS: { id: SectionId; label: string; icon: LucideIcon; group: 'Workspace' | 'Account' }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, group: 'Workspace' },
  { id: 'members', label: 'Members', icon: Users, group: 'Workspace' },
  { id: 'fields', label: 'Custom fields', icon: Shapes, group: 'Workspace' },
  { id: 'tags', label: 'Tags', icon: Tags, group: 'Workspace' },
  { id: 'templates', label: 'Templates', icon: LayoutTemplate, group: 'Workspace' },
  { id: 'import', label: 'Import & export', icon: FileSpreadsheet, group: 'Workspace' },
  { id: 'billing', label: 'Billing', icon: CreditCard, group: 'Workspace' },
  { id: 'profile', label: 'My profile', icon: UserRound, group: 'Account' },
  { id: 'notifications', label: 'Notifications', icon: Bell, group: 'Account' },
];

function SectionBody({ id }: { id: SectionId }) {
  switch (id) {
    case 'general':
      return <GeneralSection />;
    case 'members':
      return <MembersSection />;
    case 'fields':
      return <FieldsSection />;
    case 'tags':
      return <TagsSection />;
    case 'templates':
      return <TemplatesSection />;
    case 'import':
      return <ImportSection />;
    case 'billing':
      return <BillingSection />;
    case 'profile':
      return <ProfileSection />;
    case 'notifications':
      return <NotificationsSection />;
  }
}

export default function Settings() {
  const { section } = useParams();
  const { workspace } = useWs();
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const active = SECTIONS.find((s) => s.id === section);
  const activeTab = useRef<HTMLAnchorElement>(null);
  const base = `/w/${workspace.slug}/settings`;

  useEffect(() => {
    if (!active) return;
    document.title = `${active.label} · Settings · Orbit`;
    activeTab.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
    return () => {
      document.title = `${workspace.name} · Orbit`;
    };
  }, [active, workspace.name]);

  if (!active) return <Navigate to={`${base}/general`} replace />;

  // Layout follows this page's own width rather than the window's: with the app sidebar open, a
  // 1024px window leaves too little room for a side nav and a readable section beside it.
  return (
    <div className="@container/settings flex min-h-0 flex-1 flex-col">
      <header className={cn('flex items-center gap-2 border-b border-line py-3 pr-4 pl-12 md:pr-6', !sidebarCollapsed && 'md:pl-6')}>
        <SettingsIcon size={17} className="shrink-0 text-ink-3" />
        <h1 className="text-lg font-semibold tracking-tight">Settings</h1>
        <span className="hidden truncate text-[13px] text-ink-3 sm:inline">{workspace.name}</span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col @3xl/settings:flex-row">
        <nav aria-label="Settings sections" className="flex shrink-0 gap-1 overflow-x-auto border-b border-line px-3 py-1.5 @3xl/settings:hidden">
          {SECTIONS.map((s) => (
            <NavLink
              key={s.id}
              ref={s.id === active.id ? activeTab : undefined}
              to={`${base}/${s.id}`}
              className={({ isActive }) => cn('flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[13px] whitespace-nowrap', isActive ? 'bg-active font-medium text-ink' : 'text-ink-2 hover:bg-hover')}
            >
              <s.icon size={14} className="text-ink-3" />
              {s.label}
            </NavLink>
          ))}
        </nav>

        <nav aria-label="Settings sections" className="hidden w-56 shrink-0 overflow-y-auto border-r border-line px-3 py-4 @3xl/settings:block">
          {(['Workspace', 'Account'] as const).map((group) => (
            <div key={group} className="mb-4">
              <div className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">{group}</div>
              {SECTIONS.filter((s) => s.group === group).map((s) => (
                <NavLink
                  key={s.id}
                  to={`${base}/${s.id}`}
                  className={({ isActive }) => cn('flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[13px]', isActive ? 'bg-active font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink')}
                >
                  <s.icon size={15} className="shrink-0 text-ink-3" />
                  <span className="truncate">{s.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-6 @3xl/settings:px-8">
            <Suspense
              fallback={
                <div className="flex h-40 items-center justify-center">
                  <Spinner />
                </div>
              }
            >
              <SectionBody id={active.id} />
            </Suspense>
          </div>
        </div>
      </div>
    </div>
  );
}
