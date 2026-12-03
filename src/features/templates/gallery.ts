/**
 * Built-in templates (the gallery) and the onboarding sample project, in the same payload shape
 * save_template() writes, so instantiate_template() builds both. Dates are offsets in seconds from
 * the day the template is used (see the templates migration for the full shape).
 */
import type { TemplateKind } from '../../data/templates';
import type { FieldConfig, FieldType, RichDoc, StatusCategory } from '../../lib/types';

export type TemplateTask = {
  title: string;
  status?: string;
  priority?: number;
  start?: number;
  due?: number;
  description?: RichDoc;
  description_text?: string;
  group?: string;
  tags?: string[];
  custom?: Record<string, unknown>;
  assignees?: string[];
  checklists?: { name: string; items: { title: string }[] }[];
  comments?: string[];
  subtasks?: TemplateTask[];
};

export type TemplateNode = {
  kind: TemplateKind;
  name: string;
  description?: string;
  color?: string | null;
  icon?: string | null;
  own_statuses?: boolean;
  sample?: boolean;
  statuses?: { name: string; color: string; category: StatusCategory }[];
  fields?: { key: string; type: FieldType; name: string; config?: FieldConfig }[];
  groups?: { key: string; name: string; color: string }[];
  tasks?: TemplateTask[];
  children?: TemplateNode[];
};

export type TemplatePayload = { v: 1; root: TemplateNode };

export type GalleryId = 'projects' | 'software' | 'marketing' | 'crm';

const day = (n: number) => n * 86_400;

const text = (t: string) => ({ description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }, description_text: t });

const SPACES: Record<GalleryId, TemplateNode> = {
  projects: {
    kind: 'space',
    name: 'Projects',
    color: '#6366f1',
    icon: 'rocket',
    fields: [
      { key: 'effort', type: 'dropdown', name: 'Effort', config: { options: [{ id: 's', label: 'Small', color: '#22c55e' }, { id: 'm', label: 'Medium', color: '#f59e0b' }, { id: 'l', label: 'Large', color: '#ef4444' }] } },
      { key: 'impact', type: 'rating', name: 'Impact', config: { max: 5 } },
    ],
    children: [
      {
        kind: 'list',
        name: 'Roadmap',
        tasks: [
          { title: 'Define goals for the quarter', status: 'In progress', start: day(-2), due: day(3), priority: 2, custom: { effort: 'm', impact: 5 } },
          { title: 'Kick-off meeting with the team', status: 'Done', due: day(-1), priority: 3, custom: { effort: 's' } },
          { title: 'Draft the project plan', status: 'To do', start: day(1), due: day(7), priority: 2, custom: { effort: 'l', impact: 4 } },
          { title: 'Share plan with stakeholders', status: 'To do', start: day(8), due: day(10), priority: 3, custom: { effort: 's', impact: 3 } },
        ],
      },
      { kind: 'list', name: 'Bugs', tasks: [{ title: 'Example: login button misaligned on mobile', status: 'To do', due: day(2), priority: 1, custom: { effort: 's' } }] },
    ],
  },
  software: {
    kind: 'space',
    name: 'Engineering',
    color: '#0ea5e9',
    icon: 'code',
    statuses: [
      { name: 'Backlog', color: '#94a3b8', category: 'todo' },
      { name: 'Ready', color: '#64748b', category: 'todo' },
      { name: 'In progress', color: '#3b82f6', category: 'active' },
      { name: 'Code review', color: '#a855f7', category: 'active' },
      { name: 'QA', color: '#f59e0b', category: 'active' },
      { name: 'Done', color: '#22c55e', category: 'done' },
    ],
    fields: [
      { key: 'type', type: 'dropdown', name: 'Type', config: { options: [{ id: 'feature', label: 'Feature', color: '#6366f1' }, { id: 'bug', label: 'Bug', color: '#ef4444' }, { id: 'chore', label: 'Chore', color: '#64748b' }] } },
      { key: 'component', type: 'labels', name: 'Component', config: { options: [{ id: 'web', label: 'Web', color: '#0ea5e9' }, { id: 'api', label: 'API', color: '#8b5cf6' }, { id: 'mobile', label: 'Mobile', color: '#ec4899' }] } },
      { key: 'pr', type: 'url', name: 'Pull request' },
    ],
    children: [
      {
        kind: 'list',
        name: 'Sprint 1',
        tasks: [
          { title: 'Set up CI pipeline', status: 'Done', due: day(-2), priority: 2, custom: { type: 'chore', component: ['api'] } },
          { title: 'User profile page', status: 'Code review', start: day(-3), due: day(1), priority: 2, custom: { type: 'feature', component: ['web'] } },
          { title: 'Push notifications', status: 'In progress', start: day(-1), due: day(5), priority: 3, custom: { type: 'feature', component: ['mobile', 'api'] } },
          { title: 'Crash when uploading large images', status: 'Ready', due: day(3), priority: 1, custom: { type: 'bug', component: ['mobile'] } },
        ],
      },
      { kind: 'list', name: 'Backlog', tasks: [{ title: 'Dark mode', status: 'Backlog', priority: 4, custom: { type: 'feature', component: ['web', 'mobile'] } }] },
    ],
  },
  marketing: {
    kind: 'space',
    name: 'Marketing',
    color: '#ec4899',
    icon: 'megaphone',
    statuses: [
      { name: 'Not started', color: '#c4c4c4', category: 'todo' },
      { name: 'Working on it', color: '#fdab3d', category: 'active' },
      { name: 'Stuck', color: '#e2445c', category: 'active' },
      { name: 'Done', color: '#00c875', category: 'done' },
    ],
    fields: [
      { key: 'budget', type: 'currency', name: 'Budget', config: { currency: 'USD', decimals: 0 } },
      { key: 'progress', type: 'progress', name: 'Progress' },
      { key: 'channel', type: 'labels', name: 'Channel', config: { options: [{ id: 'email', label: 'Email', color: '#6366f1' }, { id: 'social', label: 'Social', color: '#ec4899' }, { id: 'paid', label: 'Paid', color: '#f59e0b' }, { id: 'events', label: 'Events', color: '#10b981' }] } },
    ],
    children: [
      {
        kind: 'list',
        name: 'Campaigns',
        groups: [
          { key: 'now', name: 'This month', color: '#579bfc' },
          { key: 'next', name: 'Next month', color: '#a25ddc' },
        ],
        tasks: [
          { title: 'Spring newsletter', status: 'Working on it', start: day(-3), due: day(4), group: 'now', custom: { budget: 500, progress: 50, channel: ['email'] } },
          { title: 'Social launch teaser', status: 'Not started', start: day(2), due: day(6), group: 'now', custom: { budget: 1200, progress: 0, channel: ['social', 'paid'] } },
          { title: 'Partner webinar', status: 'Not started', start: day(20), due: day(25), group: 'next', custom: { budget: 3000, progress: 0, channel: ['events'] } },
        ],
      },
      { kind: 'list', name: 'Content calendar', tasks: [{ title: 'Blog: 5 lessons from our launch', status: 'Working on it', due: day(5) }] },
    ],
  },
  crm: {
    kind: 'space',
    name: 'Sales',
    color: '#10b981',
    icon: 'briefcase',
    statuses: [
      { name: 'Lead', color: '#94a3b8', category: 'todo' },
      { name: 'Qualified', color: '#0ea5e9', category: 'active' },
      { name: 'Proposal', color: '#a855f7', category: 'active' },
      { name: 'Negotiation', color: '#f59e0b', category: 'active' },
      { name: 'Won', color: '#22c55e', category: 'done' },
      { name: 'Lost', color: '#ef4444', category: 'closed' },
    ],
    fields: [
      { key: 'company', type: 'text', name: 'Company' },
      { key: 'value', type: 'currency', name: 'Deal value', config: { currency: 'USD', decimals: 0 } },
      { key: 'probability', type: 'percent', name: 'Probability', config: { decimals: 0 } },
      { key: 'email', type: 'email', name: 'Contact email' },
      { key: 'phone', type: 'phone', name: 'Phone' },
      // instantiate_template() points {key} references at the new field ids.
      { key: 'weighted', type: 'formula', name: 'Weighted value', config: { expression: 'ROUND({value} * {probability} / 100)', format: 'currency', currency: 'USD', decimals: 0 } },
    ],
    children: [
      {
        kind: 'list',
        name: 'Pipeline',
        tasks: [
          { title: 'Northwind: annual plan', status: 'Proposal', due: day(7), custom: { company: 'Northwind', value: 24000, probability: 60 } },
          { title: 'Contoso: pilot', status: 'Qualified', due: day(14), custom: { company: 'Contoso', value: 8000, probability: 30 } },
          { title: 'Fabrikam: expansion', status: 'Negotiation', due: day(3), custom: { company: 'Fabrikam', value: 52000, probability: 80 } },
          { title: 'Initech: intro call', status: 'Lead', due: day(2), custom: { company: 'Initech', value: 5000, probability: 10 } },
        ],
      },
    ],
  },
};

export const GALLERY: { id: GalleryId; name: string; description: string; emoji: string }[] = [
  { id: 'projects', name: 'Project management', description: 'Roadmap, tasks and bugs with effort and impact.', emoji: '🚀' },
  { id: 'software', name: 'Software development', description: 'Backlog, sprints, code review and QA.', emoji: '🧑‍💻' },
  { id: 'marketing', name: 'Marketing', description: 'Campaign boards with budgets, channels and a content calendar.', emoji: '📣' },
  { id: 'crm', name: 'Sales CRM', description: 'A deal pipeline with values, probability and weighted forecast.', emoji: '💼' },
];

/**
 * A gallery template shaped as the kind being created: the space itself, a folder holding its
 * lists, or its first list. Folders and lists carry the space's workflow and fields with them.
 */
export function galleryPayload(id: GalleryId, kind: TemplateKind): TemplatePayload {
  const space = SPACES[id];
  if (kind === 'space') return { v: 1, root: space };
  const carried = { statuses: space.statuses, own_statuses: !!space.statuses, fields: space.fields };
  if (kind === 'folder') return { v: 1, root: { kind: 'folder', name: space.name, ...carried, children: space.children } };
  const first = space.children![0]!;
  return { v: 1, root: { ...first, ...carried, name: first.name } };
}

/**
 * The onboarding sample project: a small website relaunch with realistic dates around today,
 * subtasks, a checklist and a comment. Tasks marked `mine` are assigned to whoever adds it, so
 * Home has something to show.
 */
export function samplePayload(me: string): TemplatePayload {
  const mine = [me];
  return {
    v: 1,
    root: {
      kind: 'space',
      name: 'Sample project',
      description: 'An example to explore. Remove it from Home or Settings → Templates when you are done.',
      color: '#14b8a6',
      icon: 'globe',
      sample: true,
      fields: [{ key: 'area', type: 'dropdown', name: 'Area', config: { options: [{ id: 'design', label: 'Design', color: '#ec4899' }, { id: 'content', label: 'Content', color: '#f59e0b' }, { id: 'dev', label: 'Development', color: '#3b82f6' }] } }],
      children: [
        {
          kind: 'list',
          name: 'Website relaunch',
          groups: [
            { key: 'plan', name: 'Plan', color: '#579bfc' },
            { key: 'build', name: 'Build', color: '#a25ddc' },
            { key: 'launch', name: 'Launch', color: '#00c875' },
          ],
          tasks: [
            { title: 'Agree goals and success metrics', status: 'Done', due: day(-6), priority: 2, group: 'plan', assignees: mine, custom: { area: 'content' } },
            { title: 'Audit the current site', status: 'Done', start: day(-6), due: day(-3), priority: 3, group: 'plan', custom: { area: 'content' }, tags: ['research'] },
            {
              title: 'Write the new sitemap',
              status: 'In review',
              start: day(-3),
              due: day(0),
              priority: 2,
              group: 'plan',
              assignees: mine,
              custom: { area: 'content' },
              ...text('Group pages by what visitors come to do, not by our org chart.'),
              comments: ['First draft is in. Could you check whether Pricing should sit under Product?'],
            },
            {
              title: 'Homepage design',
              status: 'In progress',
              start: day(-2),
              due: day(2),
              priority: 1,
              group: 'build',
              assignees: mine,
              custom: { area: 'design' },
              tags: ['design'],
              subtasks: [
                { title: 'Hero section', status: 'Done', due: day(-1) },
                { title: 'Feature grid', status: 'In progress', due: day(1) },
                { title: 'Footer and legal links', status: 'To do', due: day(2) },
              ],
            },
            { title: 'Pick a photography style', status: 'To do', due: day(3), priority: 3, group: 'build', custom: { area: 'design' }, tags: ['design'] },
            { title: 'Rewrite product page copy', status: 'In progress', start: day(-1), due: day(4), priority: 2, group: 'build', custom: { area: 'content' } },
            {
              title: 'Build page templates',
              status: 'To do',
              start: day(2),
              due: day(8),
              priority: 2,
              group: 'build',
              custom: { area: 'dev' },
              subtasks: [
                { title: 'Landing page template', status: 'To do', due: day(5) },
                { title: 'Blog post template', status: 'To do', due: day(7) },
              ],
            },
            { title: 'Set up redirects from old URLs', status: 'To do', due: day(9), priority: 2, group: 'build', custom: { area: 'dev' } },
            { title: 'Accessibility review', status: 'To do', due: day(10), priority: 2, group: 'launch', custom: { area: 'dev' }, checklists: [{ name: 'Checks', items: [{ title: 'Colour contrast' }, { title: 'Keyboard navigation' }, { title: 'Alt text on images' }] }] },
            { title: 'Analytics and goal tracking', status: 'To do', due: day(11), priority: 3, group: 'launch', custom: { area: 'dev' } },
            {
              title: 'Launch checklist',
              status: 'To do',
              due: day(14),
              priority: 1,
              group: 'launch',
              assignees: mine,
              checklists: [{ name: 'Launch day', items: [{ title: 'Final content freeze' }, { title: 'Switch DNS' }, { title: 'Smoke-test every page' }, { title: 'Tell the team' }] }],
            },
            { title: 'Announce the new site', status: 'To do', due: day(15), priority: 3, group: 'launch', custom: { area: 'content' }, tags: ['launch'] },
          ],
        },
      ],
    },
  };
}
