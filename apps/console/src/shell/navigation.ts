// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  modules,
  moduleOn,
  permissions,
  readNavigation,
  resolveNavigation,
} from '@pixel-scientists/domain/platform';
import type { NavigationPage, Permission, ReadyModuleId } from '@pixel-scientists/domain/platform';
import { grantsNavigation } from '@pixel-scientists/grants/console';
import { consoleModules } from '../modules.ts';
import type { ConsoleModule } from '../modules.ts';
import { APPROVALS_PATH } from '../platform/approvals/paths.ts';
import { MY_TASKS_PATH } from '../platform/tasks/paths.ts';
import { AUDIT_LOG_PATH } from '../platform/audit-log/paths.ts';
import { DATA_PATH } from '../platform/data/paths.ts';
import { IMPORTS_PATH } from '../platform/imports/paths.ts';
import { QUESTION_BANK_PATH } from '../platform/questions/paths.ts';
import { RETENTION_PATH } from '../platform/retention/paths.ts';
import { SSO_PATH, SSO_SERVED } from '../platform/sso/paths.ts';
import { SUBJECT_ACCESS_PATH } from '../platform/subject-access/paths.ts';
import { EMERGENCY_ACCESS_PATH, TEAM_PATH, TEAMS_PATH } from '../platform/team/paths.ts';
import { hasPermission } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';

/** One page a menu link may lead to, and what a member needs to read it. */
export interface OpeningPage {
  /** A path inside the funder's address. */
  readonly to: string;
  /** Any one of these opens it. */
  readonly any: readonly Permission[];
  /** Needed beside the one in `any`, for a page that reads two things. */
  readonly also?: Permission;
  /** What the link is called when it leads here, where the page's own name says more than the tool's. */
  readonly label?: string;
}

export interface NavigationItem {
  /** Which page of the menu layout this is (navigation.ts in the domain), for the section it sits in. */
  page?: NavigationPage;
  /** The tool's own address, inside the funder's: where the link leads for a member who may read it. */
  to: string;
  label: string;
  /** The pages the link may lead to, in order: it leads to the first the member may read, and shows only when there is one. */
  opens: readonly OpeningPage[];
  /** The tool the page belongs to. The item is shown only while that tool is on for the funder. */
  module?: ReadyModuleId;
  /** For a page several tools share: shown while any of them is on. */
  anyModule?: readonly ReadyModuleId[];
}

/** A link as the menu shows it to one member. */
export interface MenuLink extends NavigationItem {
  /** The address every page of the tool starts with, when `to` is a page inside it. */
  readonly section: string;
}

/** What the navigation needs of a session. `modules` is what is switched on for the funder, once the server reports it. */
export type NavigationSession = Pick<SessionData, 'permissions' | 'navigation'> & {
  readonly modules?: readonly string[];
};

/**
 * The pages each tool's link may lead to, in the order its own tabs have
 * them. A permission that opens no page is in none of these: to approve a
 * payment run, say, a member also needs to read payments. Nor is a page that
 * only adds a record, since the list the record goes to would be closed to
 * them. menu-access.test.tsx opens every one of them, holding each
 * permission alone, against what the API's routes ask for.
 */
const toolPages: Readonly<Record<Exclude<ReadyModuleId, 'grants'>, readonly OpeningPage[]>> = {
  crm: [
    { to: '/crm', any: ['crm.records.read'] },
    { to: '/crm/duplicates', any: ['crm.duplicates.review'] },
    { to: '/crm/import', any: ['crm.imports.run'] },
    { to: '/crm/email-logging', any: ['crm.mail_log.manage'], label: 'CRM settings' },
  ],
  assure: [
    {
      to: '/assure',
      any: ['assure.screening.read', 'assure.checklists.complete', 'assure.visits.manage'],
    },
    { to: '/assure/shared-bank-details', any: ['assure.duplicates.review'] },
    { to: '/assure/checklists', any: ['assure.checklists.manage'] },
  ],
  forms: [
    { to: '/forms', any: ['forms.forms.manage'] },
    { to: '/forms', any: ['forms.retention.manage'], label: 'Forms settings' },
  ],
  privacy: [
    {
      to: '/privacy',
      any: [
        'privacy.overview.read',
        'privacy.requests.manage',
        'privacy.holds.manage',
        'privacy.breaches.manage',
        'privacy.dpias.manage',
        'privacy.processing.manage',
      ],
    },
  ],
  insight: [
    { to: '/insight', any: ['insight.reports.read', 'insight.publications.manage'] },
    { to: '/insight', any: ['insight.disclosure_rules.manage'], label: 'Reporting settings' },
  ],
  impact: [{ to: '/impact', any: ['impact.frameworks.read'] }],
  finance: [
    { to: '/payments', any: ['finance.payments.read'] },
    { to: '/payments/payees', any: ['finance.payees.read'] },
  ],
  governance: [
    {
      to: '/governance',
      any: [
        'governance.records.read',
        'governance.policies.read',
        'governance.incidents.read',
        'governance.interests.declare',
      ],
    },
    { to: '/governance/interests', any: ['governance.interests.read'] },
    { to: '/governance/policies', any: ['governance.policies.manage'] },
    { to: '/governance/trustees', any: ['governance.trustees.manage'] },
  ],
  engage: [
    { to: '/communications', any: ['engage.mailings.read'] },
    { to: '/communications/public-page', any: ['engage.page.manage'] },
  ],
  connect: [
    {
      to: '/integrations',
      any: ['connect.clients.read', 'connect.agents.authorise', 'connect.proposals.decide'],
    },
  ],
  dca: [{ to: '/activities', any: ['dca.records.read'] }],
  funds: [{ to: '/funds', any: ['funds.records.read'] }],
  people: [
    { to: '/recruitment', any: ['people.candidates.read'], also: 'people.vacancies.read' },
    { to: '/recruitment/vacancies', any: ['people.vacancies.read'] },
    { to: '/recruitment/interviews', any: ['people.candidates.read'] },
    { to: '/recruitment/scoring', any: ['people.panel.score'] },
  ],
  volunteers: [{ to: '/volunteers', any: ['volunteers.records.read'] }],
  field: [
    { to: '/field', any: ['field.work.use'] },
    { to: '/field/devices', any: ['field.settings.manage'] },
  ],
  finder: [{ to: '/bid-manager', any: ['finder.bids.read'] }],
  fundraising: [{ to: '/fundraising', any: ['fundraising.records.read'] }],
  cases: [
    { to: '/cases', any: ['cases.cases.read'] },
    { to: '/cases/referrals', any: ['cases.cases.write'] },
    { to: '/cases/look-up', any: ['cases.records.restrict'] },
    { to: '/cases/figures', any: ['cases.figures.read'] },
    { to: '/cases/settings/services', any: ['cases.settings.manage'] },
  ],
  membership: [
    { to: '/membership', any: ['membership.records.read'] },
    { to: '/membership/reviews', any: ['membership.development.read'] },
  ],
  atlas: [{ to: '/funding-map', any: ['atlas.map.read'] }],
  passport: [
    { to: '/organisation-profile', any: ['passport.profile.read', 'passport.received.read'] },
  ],
};

/** The menu page each tool's one link is. */
const modulePages: Readonly<Record<ReadyModuleId, NavigationPage>> = {
  grants: 'programmes',
  crm: 'crm',
  assure: 'assure',
  forms: 'forms',
  privacy: 'privacy',
  insight: 'insight',
  impact: 'impact',
  finance: 'payments',
  governance: 'governance',
  engage: 'engage',
  connect: 'connect',
  funds: 'funds',
  volunteers: 'volunteers',
  field: 'field',
  passport: 'passport',
  people: 'people',
  membership: 'membership',
  cases: 'cases',
  atlas: 'atlas',
  finder: 'finder',
  dca: 'activities',
  fundraising: 'fundraising',
};

/** A tool's one link. */
export function moduleItem({ id, path }: ConsoleModule): NavigationItem {
  if (id === 'grants') throw new Error('Grants has a link for each of its pages.');
  return {
    page: modulePages[id],
    to: path,
    label: modules[id].label,
    opens: toolPages[id],
    module: id,
  };
}

/** A link to one page, for whoever holds any of the permissions. */
function onePage(
  page: NavigationPage,
  to: string,
  label: string,
  ...any: Permission[]
): NavigationItem {
  return { page, to, label, opens: [{ to, any }] };
}

function sectionItems(entry: ConsoleModule): NavigationItem[] {
  return entry.load
    ? [moduleItem(entry)]
    : grantsNavigation.map(({ page, to, label, permission }) => ({
        ...onePage(page, to, label, permission),
        module: entry.id,
      }));
}

export const navigationItems: readonly NavigationItem[] = [
  ...consoleModules.flatMap(sectionItems),
  onePage('my_tasks', MY_TASKS_PATH, 'My tasks', 'platform.tasks.use'),
  onePage('approvals', APPROVALS_PATH, 'Approvals', 'platform.approvals.read'),
  {
    ...onePage('question_bank', QUESTION_BANK_PATH, 'Question bank', 'platform.questions.manage'),
    // Its questions go into the forms these two build.
    anyModule: ['grants', 'forms'],
  },
  {
    page: 'team',
    to: TEAM_PATH,
    label: 'Team',
    opens: [
      { to: TEAM_PATH, any: ['platform.members.manage'] },
      { to: TEAMS_PATH, any: ['platform.teams.manage'], label: 'Teams' },
      {
        to: EMERGENCY_ACCESS_PATH,
        any: ['platform.break_glass.use', 'platform.break_glass.review'],
        label: 'Emergency access',
      },
    ],
  },
  onePage(
    'data',
    DATA_PATH,
    'Data',
    'platform.warehouse.export',
    'platform.warehouse_feeds.manage',
    'grants.data.export',
  ),
  onePage('imports', IMPORTS_PATH, 'Bring data in', 'platform.imports.use'),
  onePage('audit_log', AUDIT_LOG_PATH, 'Audit log', 'platform.audit.read'),
  {
    page: 'settings',
    to: '/settings',
    label: 'Settings',
    opens: [
      { to: '/settings', any: ['platform.settings.manage'] },
      { to: '/settings/currencies', any: ['platform.rates.manage'] },
      ...(SSO_SERVED ? [{ to: SSO_PATH, any: ['platform.sso.manage'] } as const] : []),
      { to: RETENTION_PATH, any: ['platform.retention.manage'] },
      {
        to: SUBJECT_ACCESS_PATH,
        any: ['platform.subject_access.request', 'platform.erasure.request'],
      },
    ],
  },
];

const mayRead = (session: NavigationSession, { any, also }: OpeningPage): boolean =>
  any.some((name) => hasPermission(session, name)) &&
  (also === undefined || hasPermission(session, also));

/**
 * The links this session may use, each to the first page the member may
 * read: the tool is on for the funder (a session that does not say counts
 * as off, as `moduleOn` has it) and the member holds what the page asks
 * for. The server still checks every request.
 */
export function visibleItems(
  session: NavigationSession,
  items: readonly NavigationItem[] = navigationItems,
): MenuLink[] {
  return items.flatMap((item) => {
    const on = (id: ReadyModuleId) => moduleOn(id, session.modules?.includes(id));
    if (item.module !== undefined && !on(item.module)) return [];
    if (item.anyModule !== undefined && !item.anyModule.some(on)) return [];
    const first = item.opens.find((page) => mayRead(session, page));
    if (first === undefined) return [];
    return [
      {
        ...item,
        to: first.to,
        label: first.label ?? item.label,
        section: first.to.startsWith(`${item.to}/`) ? item.to : first.to,
      },
    ];
  });
}

/**
 * Console permissions that leave no trace of their tool on their own: the
 * exports have no screen in it, and a member who may only read responses
 * opens one from the record it belongs to, such as a volunteer's.
 */
const opensNoPage: ReadonlySet<Permission> = new Set<Permission>([
  'crm.records.export',
  'forms.responses.export',
  'forms.responses.read',
]);

/**
 * Whether the tool is on for the funder and the member holds any of its
 * console permissions. It is wider than the menu: a page inside the tool may
 * open for a member whom the menu gives no link, such as one who only adds
 * records, and every page says for itself what its reader is missing.
 */
export function hasTool(session: NavigationSession, id: ReadyModuleId): boolean {
  return (
    moduleOn(id, session.modules?.includes(id)) &&
    (Object.keys(permissions) as Permission[]).some(
      (name) =>
        name.startsWith(`${id}.`) &&
        permissions[name].app === 'console' &&
        !opensNoPage.has(name) &&
        hasPermission(session, name),
    )
  );
}

/** A menu section as the shell shows it: its name and the links in it this session may use. */
export interface NavigationGroup {
  readonly key: string;
  readonly name: string;
  readonly items: readonly MenuLink[];
}

/**
 * The links this session may use, in the funder's menu sections (its own
 * layout, or the shipped one), in section order. A link sits in its page's
 * section; one with no page sits in the first. Empty sections are left out.
 */
export function groupedItems(
  session: NavigationSession,
  items: readonly MenuLink[] = visibleItems(session),
): NavigationGroup[] {
  const sections = resolveNavigation(readNavigation(session.navigation));
  const first = sections[0]?.key;
  return sections
    .map((section) => ({
      key: section.key,
      name: section.name,
      items: items.filter((item) =>
        item.page === undefined
          ? section.key === first
          : (section.pages as readonly string[]).includes(item.page),
      ),
    }))
    .filter((section) => section.items.length > 0);
}
