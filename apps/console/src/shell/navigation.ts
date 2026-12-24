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
import { TEAM_PATH } from '../platform/team/paths.ts';
import { hasPermission } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';

export interface NavigationItem {
  /** Which page of the menu layout this is (navigation.ts in the domain), for the section it sits in. */
  page?: NavigationPage;
  /** A path inside the funder's address. */
  to: string;
  label: string;
  /** The permission that opens the page. Without it, or the one in `or`, the item is not shown. */
  permission: Permission;
  /** Other permissions that open the page, for a page with a part for each. */
  or?: Permission | readonly Permission[];
  /** The tool the page belongs to. The item is shown only while that tool is on for the funder. */
  module?: ReadyModuleId;
  /** For a page several tools share: shown while any of them is on. */
  anyModule?: readonly ReadyModuleId[];
}

/** What the navigation needs of a session. `modules` is what is switched on for the funder, once the server reports it. */
export type NavigationSession = Pick<SessionData, 'permissions' | 'navigation'> & {
  readonly modules?: readonly string[];
};

/**
 * Console permissions that open none of their tool's pages on their own: the
 * exports have no screen in the tool, and a member who may only read
 * responses opens one from the record it belongs to, such as a volunteer's.
 * A member who holds only these would follow the tool's link to a page that
 * is not there. Setting how long a form keeps its responses is not one of
 * them: Forms opens on that list for a member who holds nothing else there.
 */
const opensNoPage: ReadonlySet<Permission> = new Set<Permission>([
  'crm.records.export',
  'forms.responses.export',
  'forms.responses.read',
]);

/**
 * Console permissions that open only a setting of their tool: where sent
 * email is logged, how long a form keeps its responses, the rule that hides
 * small numbers. A member who holds nothing else in the tool sees its link
 * named for what it opens, "CRM settings", not for a tool they cannot use.
 */
const opensOnlySettings: ReadonlySet<Permission> = new Set<Permission>([
  'crm.mail_log.manage',
  'forms.retention.manage',
  'insight.disclosure_rules.manage',
]);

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

/** A tool's one link: shown to a member who holds any of the console permissions that open its pages. */
export function moduleItem({ id, path }: ConsoleModule): NavigationItem {
  const [permission, ...rest] = (Object.keys(permissions) as Permission[]).filter(
    (name) =>
      name.startsWith(`${id}.`) && permissions[name].app === 'console' && !opensNoPage.has(name),
  );
  if (permission === undefined) throw new Error(`The ${id} module has no console permission.`);
  return {
    page: modulePages[id],
    to: path,
    label: modules[id].label,
    permission,
    or: rest,
    module: id,
  };
}

function sectionItems(entry: ConsoleModule): NavigationItem[] {
  return entry.load
    ? [moduleItem(entry)]
    : grantsNavigation.map((item) => ({ ...item, module: entry.id }));
}

export const navigationItems: readonly NavigationItem[] = [
  ...consoleModules.flatMap(sectionItems),
  { page: 'my_tasks', to: MY_TASKS_PATH, label: 'My tasks', permission: 'platform.tasks.use' },
  {
    page: 'approvals',
    to: APPROVALS_PATH,
    label: 'Approvals',
    permission: 'platform.approvals.read',
  },
  {
    page: 'question_bank',
    to: QUESTION_BANK_PATH,
    label: 'Question bank',
    permission: 'platform.questions.manage',
    // Its questions go into the forms these two build.
    anyModule: ['grants', 'forms'],
  },
  { page: 'team', to: TEAM_PATH, label: 'Team', permission: 'platform.members.manage' },
  {
    page: 'data',
    to: DATA_PATH,
    label: 'Data',
    permission: 'platform.warehouse.export',
    or: 'grants.data.export',
  },
  { page: 'imports', to: IMPORTS_PATH, label: 'Bring data in', permission: 'platform.imports.use' },
  { page: 'audit_log', to: AUDIT_LOG_PATH, label: 'Audit log', permission: 'platform.audit.read' },
  { page: 'settings', to: '/settings', label: 'Settings', permission: 'platform.settings.manage' },
];

/**
 * The items this session may use: the tool is on for the funder (a session
 * that does not say counts as off, as `moduleOn` has it) and the member
 * holds the permission. The server still checks every request.
 */
export function visibleItems(
  session: NavigationSession,
  items: readonly NavigationItem[] = navigationItems,
): NavigationItem[] {
  return items.flatMap((item) => {
    const on = (id: ReadyModuleId) => moduleOn(id, session.modules?.includes(id));
    if (item.module !== undefined && !on(item.module)) return [];
    if (item.anyModule !== undefined && !item.anyModule.some(on)) return [];
    const held = [item.permission, ...[item.or ?? []].flat()].filter((name) =>
      hasPermission(session, name),
    );
    if (held.length === 0) return [];
    const settingsOnly =
      item.module !== undefined && held.every((name) => opensOnlySettings.has(name));
    return [settingsOnly ? { ...item, label: `${item.label} settings` } : item];
  });
}

/** A menu section as the shell shows it: its name and the links in it this session may use. */
export interface NavigationGroup {
  readonly key: string;
  readonly name: string;
  readonly items: readonly NavigationItem[];
}

/**
 * The links this session may use, in the funder's menu sections (its own
 * layout, or the shipped one), in section order. A link sits in its page's
 * section; one with no page sits in the first. Empty sections are left out.
 */
export function groupedItems(
  session: NavigationSession,
  items: readonly NavigationItem[] = visibleItems(session),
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
