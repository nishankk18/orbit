// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildRowModel } from '../../../engine/pipeline';
import type { Member, Profile, SavedView, TaskRow, ViewConfig, WorkspaceRole } from '../../../lib/types';
import { context, task } from '../../../test/fixtures';
import { TooltipProvider } from '../../../ui/Tooltip';
import type { FieldEnv } from '../../fields/env';
import type { ViewProps } from '../types';
import { DEFAULT_CAPACITY } from './compute';
import WorkloadView from './WorkloadView';

type Query<T> = { data: T | undefined; isLoading: boolean; isError: boolean; refetch: () => Promise<unknown> };

const mocks = vi.hoisted(() => ({
  updateTasks: vi.fn(async () => true),
  setMemberCapacity: vi.fn(async () => undefined),
  open: vi.fn(),
  env: null as unknown as FieldEnv,
  perm: 4,
  role: 'owner' as WorkspaceRole,
  members: null as unknown as Query<Member[]>,
  profiles: null as unknown as Query<Profile[]>,
  people: [] as (Member & { profile: Profile })[],
}));

vi.mock('../../../lib/supabase', () => ({ supabase: {}, db: {} }));
vi.mock('../../../data/mutations', () => ({ updateTasks: mocks.updateTasks, createTasks: vi.fn(), trashTasks: vi.fn(), duplicateTask: vi.fn() }));
vi.mock('../../../data/structure', () => ({ setMemberCapacity: mocks.setMemberCapacity }));
vi.mock('../../task/open', () => ({ useOpenTask: () => mocks.open }));
vi.mock('../../fields/env', () => ({ useFieldEnv: () => mocks.env }));
vi.mock('../../../data/workspace', () => ({
  useWs: () => ({ workspace: { id: 'ws', slug: 'acme', task_prefix: 'ORB' }, me: 'u-me', role: mocks.role }),
  useMembers: () => mocks.members,
  useProfiles: () => mocks.profiles,
  usePeople: () => mocks.people,
  wsKeys: { table: (ws: string, table: string) => ['ws', ws, table] },
}));

const profile = (id: string, display_name: string): Profile => ({ id, display_name, color: '#888', avatar_url: null, email: `${id}@x.test` }) as unknown as Profile;
const member = (user_id: string, role: WorkspaceRole): Member => ({ workspace_id: 'ws', user_id, role, capacity: DEFAULT_CAPACITY, invited_by: null, joined_at: '' }) as Member;

const PROFILES = [profile('u-me', 'Alex Rivera'), profile('u-sam', 'Sam Lee'), profile('u-jordan', 'Jordan Park'), profile('u-casey', 'Casey Guest')];
const MEMBERS = [member('u-me', 'owner'), member('u-sam', 'member'), member('u-jordan', 'member'), member('u-casey', 'guest')];

const day = (key: string) => `${key}T00:00:00.000Z`;

// Fixtures' "now" is Thursday 8 October 2026, so the default span is Monday 5 to Sunday 18 October.
const parent = task({ id: 'p', title: 'Launch', assignee_ids: ['u-jordan'], status_id: 's-done', status_category: 'done', due_at: day('2026-10-08'), estimate_min: 600 });
const tasks: TaskRow[] = [
  task({ id: 'a', title: 'Write spec', assignee_ids: ['u-sam'], due_at: day('2026-10-08'), estimate_min: 240 }),
  task({ id: 'b', title: 'Pair on review', assignee_ids: ['u-sam', 'u-me'], start_at: day('2026-10-05'), due_at: day('2026-10-07'), estimate_min: 360 }),
  task({ id: 'c', title: 'Someday', estimate_min: 60 }),
  parent,
  task({ id: 'd', title: 'Press kit', parent_id: 'p', assignee_ids: ['u-me'], due_at: day('2026-10-09'), estimate_min: 120 }),
  task({ id: 'e', title: 'Guest notes', assignee_ids: ['u-casey'], due_at: day('2026-10-08'), estimate_min: 60 }),
];
const ctx = context({ tasksById: new Map(tasks.map((t) => [t.id, t])) });

const view: SavedView = {
  id: 'workload-test',
  workspace_id: 'ws',
  node_id: 'list-a',
  scope: 'node',
  type: 'workload',
  name: 'Workload',
  config: { v: 1 },
  is_private: false,
  owner_id: null,
  rank: 'a0',
  created_at: '',
  updated_at: '',
};

function renderView(config: ViewConfig = { v: 1 }, overrides: Partial<ViewProps> = {}) {
  const model = buildRowModel(tasks, config, ctx);
  const props: ViewProps = { view, config, setConfig: vi.fn(), model, tasks, ctx, fields: [], listIds: ['list-a'], node: null, defaultListId: 'list-a', loading: false, canEdit: true, ...overrides };
  return {
    props,
    ...render(
      <MemoryRouter>
        <TooltipProvider>
          <WorkloadView {...props} />
        </TooltipProvider>
      </MemoryRouter>,
    ),
  };
}

const ok = <T,>(data: T): Query<T> => ({ data, isLoading: false, isError: false, refetch: vi.fn(async () => undefined) });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // jsdom has no layout; give scroll containers a size so the virtualiser renders rows.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1200 });
  HTMLElement.prototype.scrollIntoView ??= () => undefined;
  globalThis.CSS ??= { escape: (s: string) => s } as unknown as typeof CSS;
  mocks.env = {
    wsId: 'ws',
    slug: 'acme',
    prefix: 'ORB',
    me: 'u-me',
    role: 'owner',
    tz: 'America/New_York',
    weekStart: 1,
    tree: { byId: new Map() } as unknown as FieldEnv['tree'],
    people: PROFILES,
    peopleById: new Map(PROFILES.map((p) => [p.id, p])),
    statusesForList: () => [...ctx.statuses.values()],
    statusById: ctx.statuses,
    tagsForList: () => [],
    tagById: new Map(),
    groupsForList: () => [],
    createTagIn: async () => null,
    canEdit: true,
    perm: () => mocks.perm,
  };
});

beforeEach(() => {
  mocks.perm = 4;
  mocks.role = 'owner';
  mocks.members = ok(MEMBERS);
  mocks.profiles = ok(PROFILES);
  const byId = new Map(PROFILES.map((p) => [p.id, p]));
  mocks.people = MEMBERS.map((m) => ({ ...m, profile: byId.get(m.user_id)! })).sort((a, b) => a.profile.display_name.localeCompare(b.profile.display_name));
  localStorage.clear();
  vi.clearAllMocks();
});

afterEach(cleanup);

const rowNames = () => screen.getAllByRole('rowheader').map((el) => (el.getAttribute('aria-label') ?? el.querySelector('button')?.getAttribute('aria-label') ?? '').split(':')[0]);
const cell = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}:`) });

describe('WorkloadView', () => {
  it('has a row per member, guests after them only when they have work here, plus Unassigned', () => {
    renderView();
    expect(rowNames()).toEqual(['Alex Rivera (you)', 'Jordan Park', 'Sam Lee', 'Casey Guest (guest)', 'Unassigned']);
    expect(screen.getByRole('heading', { name: 'Oct 5 – 18, 2026' })).toBeTruthy();
    expect(screen.getAllByRole('columnheader')).toHaveLength(1 + 14 + 1);
    expect(screen.getByRole('columnheader', { name: '4 people' })).toBeTruthy();
  });

  // Regression: a guest's tasks used to vanish from the workload altogether (no row, not Unassigned).
  it('keeps a guest’s work in sight, without offering them more', async () => {
    renderView();
    expect(cell('Casey Guest, Thu, Oct 8').getAttribute('aria-label')).toBe('Casey Guest, Thu, Oct 8: 1 hour of 8 hours (13%), 1 task');
    fireEvent.click(cell('Casey Guest, Thu, Oct 8'));
    const dialog = await screen.findByRole('dialog', { name: 'Casey Guest, Thu, Oct 8' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reassign Guest notes' }));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['ARAlex Rivera (you)', 'JPJordan Park', 'SLSam Lee']);
    fireEvent.click(options[2]!);
    expect(mocks.updateTasks).toHaveBeenCalledWith(['e'], { assignee_ids_add: ['u-sam'], assignee_ids_remove: ['u-casey'] }, { undo: 'Reassigned to Sam Lee' });
  });

  it('has no guest row when the guest has nothing here', () => {
    renderView({ v: 1 }, { model: buildRowModel(tasks.filter((t) => t.id !== 'e'), { v: 1 }, ctx) });
    expect(rowNames()).toEqual(['Alex Rivera (you)', 'Jordan Park', 'Sam Lee', 'Unassigned']);
    expect(screen.getByRole('columnheader', { name: '3 people' })).toBeTruthy();
  });

  // Regression: work still assigned to someone who left the workspace used to vanish too.
  it('shows work left on a former member, unmeasured, so it can be handed on', async () => {
    const orphan = task({ id: 'f', title: 'Left behind', assignee_ids: ['u-gone'], due_at: day('2026-10-06'), estimate_min: 90 });
    const all = [...tasks, orphan];
    renderView({ v: 1 }, { tasks: all, model: buildRowModel(all, { v: 1 }, ctx) });
    expect(rowNames()).toEqual(['Alex Rivera (you)', 'Jordan Park', 'Sam Lee', 'Casey Guest (guest)', 'Former member', 'Unassigned']);
    expect(cell('Former member, Tue, Oct 6').getAttribute('aria-label')).toBe('Former member, Tue, Oct 6: 1.5 hours, 1 task');
    expect(cell('Former member, Wed, Oct 7').getAttribute('aria-label')).toBe('Former member, Wed, Oct 7: nothing');
    fireEvent.click(cell('Former member, Tue, Oct 6'));
    const dialog = await screen.findByRole('dialog', { name: 'Former member, Tue, Oct 6' });
    expect(within(dialog).queryByText('Day off')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reassign Left behind' }));
    fireEvent.click((await screen.findAllByRole('option'))[1]!);
    expect(mocks.updateTasks).toHaveBeenCalledWith(['f'], { assignee_ids_add: ['u-jordan'], assignee_ids_remove: ['u-gone'] }, { undo: 'Reassigned to Jordan Park' });
  });

  it('shows each day’s load against capacity, and splits shared tasks', () => {
    renderView();
    expect(cell('Sam Lee, Thu, Oct 8').getAttribute('aria-label')).toBe('Sam Lee, Thu, Oct 8: 4 hours of 8 hours (50%), 1 task');
    // Six hours over three days, shared by two people: an hour a day each.
    expect(cell('Alex Rivera, Mon, Oct 5').getAttribute('aria-label')).toBe('Alex Rivera, Mon, Oct 5: 1 hour of 8 hours (13%), 1 task');
    expect(cell('Sam Lee, Sat, Oct 10').getAttribute('aria-label')).toBe('Sam Lee, Sat, Oct 10: day off');
    expect(cell('Sam Lee, unscheduled').getAttribute('aria-label')).toBe('Sam Lee, unscheduled: nothing');
    expect(cell('Unassigned, unscheduled').getAttribute('aria-label')).toBe('Unassigned, unscheduled: 1 task, 1 hour');
  });

  it('leaves out a parent that is only there for its subtask', () => {
    renderView();
    // The finished "Launch" is Jordan's, but only shows in the list as context for "Press kit".
    expect(cell('Jordan Park, Thu, Oct 8').getAttribute('aria-label')).toBe('Jordan Park, Thu, Oct 8: no work, 8 hours free');
    expect(cell('Alex Rivera, Fri, Oct 9').getAttribute('aria-label')).toBe('Alex Rivera, Fri, Oct 9: 2 hours of 8 hours (25%), 1 task');
  });

  it('lists a day’s tasks, opens one, and hands one to someone else', async () => {
    renderView();
    fireEvent.click(cell('Sam Lee, Thu, Oct 8'));
    const dialog = await screen.findByRole('dialog', { name: 'Sam Lee, Thu, Oct 8' });
    // The day's load in the header, and the task's share of it.
    expect(within(dialog).getAllByText('4h')).toHaveLength(2);
    expect(within(dialog).getByText('50%')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Reassign Write spec' }));
    // Guests have no row here, so work is never handed to them.
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['ARAlex Rivera (you)', 'JPJordan Park', 'SLSam Lee']);
    fireEvent.click(options[1]!);
    expect(mocks.updateTasks).toHaveBeenCalledWith(['a'], { assignee_ids_add: ['u-jordan'], assignee_ids_remove: ['u-sam'] }, { undo: 'Reassigned to Jordan Park' });

    fireEvent.click(within(screen.getByRole('dialog', { name: 'Sam Lee, Thu, Oct 8' })).getByRole('button', { name: 'Write spec' }));
    expect(mocks.open).toHaveBeenCalledWith('a');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('assigns unassigned work without removing anyone', async () => {
    renderView();
    fireEvent.click(cell('Unassigned, unscheduled'));
    const dialog = await screen.findByRole('dialog', { name: 'Unassigned, unscheduled' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign Someday' }));
    fireEvent.click((await screen.findAllByRole('option'))[2]!);
    expect(mocks.updateTasks).toHaveBeenCalledWith(['c'], { assignee_ids_add: ['u-sam'] }, { undo: 'Assigned to Sam Lee' });
  });

  it('hides reassigning from people who cannot edit the task', async () => {
    mocks.perm = 2;
    renderView();
    fireEvent.click(cell('Sam Lee, Thu, Oct 8'));
    const dialog = await screen.findByRole('dialog', { name: 'Sam Lee, Thu, Oct 8' });
    expect(within(dialog).queryByRole('button', { name: /Reassign/ })).toBeNull();
  });

  it('moves between cells with the keyboard', async () => {
    renderView();
    // Today's cell in the first row is the one Tab lands on.
    const start = cell('Alex Rivera, Thu, Oct 8');
    expect(start.tabIndex).toBe(0);
    act(() => start.focus());
    fireEvent.keyDown(start, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Alex Rivera, Fri, Oct 9:/));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Jordan Park, Fri, Oct 9:/));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Jordan Park: .*Edit working hours$/));
    fireEvent.keyDown(document.activeElement!, { key: 'End', ctrlKey: true });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Unassigned, unscheduled: 1 task, 1 hour'));
    expect((document.activeElement as HTMLElement).tabIndex).toBe(0);
    expect(start.tabIndex).toBe(-1);
  });

  it('hides people with nothing to do when asked, and remembers it per view', () => {
    renderView();
    fireEvent.click(screen.getByRole('switch', { name: 'Only people with work' }));
    expect(rowNames()).toEqual(['Alex Rivera (you)', 'Sam Lee', 'Casey Guest (guest)', 'Unassigned']);
    expect(screen.getByRole('columnheader', { name: '3 of 4 people' })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('orbit.set.workload.onlyWithWork') ?? '[]')).toEqual(['workload-test']);
  });

  it('pages through spans', () => {
    const { props } = renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Next two weeks' }));
    expect(screen.getByRole('heading', { name: 'Oct 19 – Nov 1, 2026' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Previous two weeks' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous two weeks' }));
    expect(screen.getByRole('heading', { name: 'Sep 21 – Oct 4, 2026' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByRole('heading', { name: 'Oct 5 – 18, 2026' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(props.setConfig).toHaveBeenCalledWith({ v: 1, workloadSpan: 'week' });
  });

  it('measures points against the per-day preference', () => {
    tasks[0] = { ...tasks[0]!, points: 3 };
    try {
      renderView({ v: 1, workloadMetric: 'points' });
      expect(cell('Sam Lee, Thu, Oct 8').getAttribute('aria-label')).toBe('Sam Lee, Thu, Oct 8: 3 points of 2 points (150%), 1 task');
      expect(screen.getByRole('button', { name: 'Capacity: 2 points per day' })).toBeTruthy();
    } finally {
      tasks[0] = { ...tasks[0]!, points: null };
    }
  });

  it('lets an admin change someone’s working hours', async () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: /^Sam Lee: .*Edit working hours$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Sam Lee’s working hours' });
    fireEvent.change(within(dialog).getByLabelText('Monday'), { target: { value: '6' } });
    fireEvent.change(within(dialog).getByLabelText('Friday'), { target: { value: '4h30m' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mocks.setMemberCapacity).toHaveBeenCalledWith('ws', 'u-sam', { '1': 360, '2': 480, '3': 480, '4': 480, '5': 270, '6': 0, '7': 0 }));
  });

  it('refuses hours that do not fit in a day', async () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: /^Sam Lee: .*Edit working hours$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Sam Lee’s working hours' });
    fireEvent.change(within(dialog).getByLabelText('Monday'), { target: { value: '30' } });
    expect(within(dialog).getByRole('alert').textContent).toMatch(/between 0 and 24/);
    expect((within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows members other people’s hours without letting them change them', async () => {
    mocks.role = 'member';
    renderView();
    fireEvent.click(screen.getByRole('button', { name: /^Sam Lee: .*View working hours$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Sam Lee’s working hours' });
    expect(within(dialog).getByText('Only admins can change this.')).toBeTruthy();
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    // Their own hours are theirs to change.
    expect(screen.getByRole('button', { name: /^Alex Rivera \(you\): .*Edit working hours$/ })).toBeTruthy();
  });

  it('waits for the team, and offers a retry when it cannot load', () => {
    mocks.members = { data: undefined, isLoading: true, isError: false, refetch: vi.fn() };
    const { unmount } = renderView();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    unmount();

    mocks.members = { data: undefined, isLoading: false, isError: true, refetch: vi.fn(async () => undefined) };
    renderView();
    expect(screen.getByText('Couldn’t load your team')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.members.refetch).toHaveBeenCalled();
  });

  it('does not spin forever when profiles fail to load', () => {
    mocks.people = [];
    mocks.profiles = { data: undefined, isLoading: false, isError: true, refetch: vi.fn(async () => undefined) };
    renderView();
    expect(screen.getByText('Couldn’t load your team')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.profiles.refetch).toHaveBeenCalled();
  });

  it('says so when filters leave nobody with work', () => {
    localStorage.setItem('orbit.set.workload.onlyWithWork', JSON.stringify(['workload-test']));
    renderView({ v: 1, filter: { kind: 'group', id: 'g', join: 'and', rules: [{ kind: 'rule', id: 'r', field: 'title', op: 'contains', value: 'nothing matches this' }] } });
    expect(screen.getByText('No work scheduled')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show everyone' }));
    expect(rowNames()).toHaveLength(4);
    expect(screen.getByText('No tasks match the current search and filters.')).toBeTruthy();
  });
});
