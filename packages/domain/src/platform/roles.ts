// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Roles are bundles of permissions, held here as data (ADR 0016). A
// membership stores role names; code turns them into permissions with
// permissionsFor() and never checks a role name itself. Teams (ADR 0037)
// give reach to records, never a permission.

import { z } from 'zod';

import { offeredPermission, type App, type Permission } from './access.ts';
import { moduleReady, type ModuleId } from './modules.ts';

/**
 * The shipped roles. A role that belongs to one tool names it as its `tool`,
 * so it is offered to nobody until that tool is finished (modules.ts).
 */
export const roles = {
  tenant_admin: {
    label: 'Administrator',
    app: 'console',
    permissions: [
      'platform.files.download',
      'platform.settings.manage',
      'platform.members.manage',
      'platform.audit.read',
      'platform.warehouse.export',
      'platform.warehouse_feeds.manage',
      'platform.audit.export',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'platform.questions.manage',
      'platform.approvals.read',
      'platform.approvals.decide',
      'grants.documents.manage',
      'grants.history.load',
      'grants.variations.exceed',
      'platform.imports.use',
      'platform.rates.manage',
      'platform.retention.manage',
      'platform.subject_access.request',
      'platform.erasure.request',
      'platform.sso.manage',
      'platform.teams.manage',
      'platform.break_glass.review',
      'grants.data.export',
      'grants.applications.export',
      'crm.records.export',
      'crm.mail_log.manage',
      'forms.responses.export',
      'forms.retention.manage',
      'privacy.overview.read',
      'privacy.requests.manage',
      'privacy.requests.export',
      'privacy.requests.erase',
      'privacy.holds.manage',
      'privacy.breaches.manage',
      'privacy.dpias.manage',
      'privacy.processing.manage',
      'insight.disclosure_rules.manage',
      'governance.records.read',
      'governance.boards.manage',
      'governance.meetings.manage',
      'governance.delegations.manage',
      'governance.interests.read',
      'governance.interests.manage',
      'funds.records.read',
      'funds.funds.manage',
      'funds.uses.manage',
      'funds.moves.request',
      'governance.interests.declare',
      'governance.settings.manage',
      'governance.risks.manage',
      'governance.policies.read',
      'governance.policies.manage',
      'governance.incidents.read',
      'governance.incidents.manage',
      'governance.trustees.manage',
      'dca.records.read',
      'dca.projects.manage',
      'dca.buying.manage',
      'dca.settings.manage',
      'fundraising.records.read',
      'fundraising.gifts.manage',
      'fundraising.campaigns.manage',
      'fundraising.settings.manage',
      'connect.clients.read',
      'connect.clients.manage',
      'connect.agents.authorise',
      'connect.proposals.decide',
      'volunteers.records.read',
      'volunteers.records.manage',
      'volunteers.roles.manage',
      'volunteers.expenses.check',
      'volunteers.expenses.approve',
      'volunteers.settings.manage',
      'field.settings.manage',
      'passport.profile.read',
      'passport.profile.manage',
      'passport.shares.approve',
      'passport.settings.manage',
      'passport.requests.manage',
      'passport.received.read',
      'people.vacancies.read',
      'people.vacancies.manage',
      'people.vacancies.approve',
      'people.candidates.read',
      'people.candidates.manage',
      'people.panel.score',
      'people.settings.manage',
      'membership.records.read',
      'membership.records.manage',
      'membership.applications.decide',
      'membership.money.manage',
      'membership.events.manage',
      'membership.development.read',
      'membership.development.manage',
      'membership.settings.manage',
      'cases.figures.read',
      'cases.settings.manage',
      'atlas.map.read',
      'atlas.gaps.manage',
      'atlas.matches.manage',
      'atlas.settings.manage',
      'finder.bids.read',
      'finder.bids.manage',
      'finder.settings.manage',
    ],
  },
  programme_manager: {
    label: 'Programme manager',
    app: 'console',
    permissions: [
      'platform.files.download',
      'party.records.read',
      'grants.programmes.manage',
      'grants.applications.read',
      'grants.progress.read',
      'grants.applications.triage',
      'grants.applications.message',
      'grants.applications.export',
      'grants.reviews.assign',
      'grants.decisions.record',
      'grants.decisions.release',
      'grants.payments.request',
      'grants.variations.approve',
      'grants.programmes.approve',
      'grants.stage_moves.approve',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'platform.questions.manage',
      'grants.documents.manage',
      'platform.approvals.read',
      'platform.approvals.decide',
      'party.records.manage',
      'grants.adjustments.manage',
      'grants.applications.assist',
      'crm.records.read',
      'crm.records.manage',
      'crm.duplicates.review',
      'crm.parties.merge',
      'crm.lists.manage',
      'crm.segments.manage',
      'crm.imports.run',
      'platform.imports.use',
      'assure.lookup.read',
      'assure.screening.read',
      'assure.visits.manage',
      'forms.forms.manage',
      'forms.forms.publish',
      'forms.responses.read',
      'forms.responses.export',
      'forms.responses.manage',
      'insight.reports.read',
      'impact.frameworks.read',
      'impact.frameworks.manage',
      'impact.results.manage',
      'governance.records.read',
      'governance.meetings.manage',
      'governance.interests.read',
      'funds.records.read',
      'funds.uses.manage',
      'dca.records.read',
      'dca.projects.manage',
      'dca.buying.manage',
      'fundraising.records.read',
      'fundraising.gifts.manage',
      'fundraising.campaigns.manage',
      'engage.mailings.read',
      'engage.mailings.manage',
      'engage.mailings.send',
      'engage.service.manage',
      'engage.stories.manage',
      'engage.events.manage',
      'engage.page.manage',
      'connect.agents.authorise',
      'connect.proposals.decide',
      'field.work.use',
      'field.sends.oversee',
      'governance.policies.read',
      'governance.interests.declare',
      'governance.risks.manage',
      'governance.policies.manage',
      'passport.profile.read',
      'passport.requests.manage',
      'passport.received.read',
      'people.panel.score',
      'atlas.map.read',
      'atlas.gaps.manage',
      'atlas.matches.manage',
    ],
  },
  reviewer: {
    label: 'Reviewer',
    app: 'console',
    permissions: [
      'platform.files.download',
      'grants.reviews.score',
      'platform.search.use',
      'governance.policies.read',
      'governance.interests.declare',
      'people.panel.score',
    ],
  },
  due_diligence_officer: {
    label: 'Due diligence officer',
    app: 'console',
    permissions: [
      'platform.files.download',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'assure.lookup.read',
      'assure.lookup.run',
      'assure.lookup.link',
      'assure.screening.read',
      'assure.screening.run',
      'assure.screening.decide',
      'assure.duplicates.review',
      'assure.checklists.manage',
      'assure.checklists.complete',
      'assure.visits.manage',
      'connect.agents.authorise',
      'connect.proposals.decide',
      'field.work.use',
      'field.sends.oversee',
      'governance.policies.read',
      'governance.interests.declare',
      'governance.incidents.read',
      'governance.incidents.manage',
      'passport.requests.manage',
      'passport.received.read',
    ],
  },
  /**
   * Answers people's requests about their own data from start to finish, and
   * handles breaches (ADR 0032, amended 28 December 2026). The three platform
   * and party permissions are what a request needs: finding the person and
   * downloading their export. Never for anyone who assesses or decides, so it
   * opens no application, review or decision.
   */
  data_protection_lead: {
    label: 'Data protection lead',
    app: 'console',
    permissions: [
      'grants.monitoring.disclose',
      'privacy.overview.read',
      'privacy.requests.manage',
      'privacy.requests.export',
      'privacy.requests.erase',
      'privacy.breaches.manage',
      'party.records.read',
      'platform.search.use',
      'platform.files.download',
    ],
  },
  analyst: {
    label: 'Analyst',
    app: 'console',
    permissions: [
      'platform.files.download',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'grants.progress.read',
      'insight.reports.read',
      'insight.reports.manage',
      'insight.publications.manage',
      'insight.monitoring.report',
      'impact.frameworks.read',
      'atlas.map.read',
      'atlas.gaps.manage',
      'atlas.matches.manage',
      'governance.records.read',
      'funds.records.read',
      'dca.records.read',
      'fundraising.records.read',
      'engage.mailings.read',
      'connect.agents.authorise',
      'governance.policies.read',
      'governance.interests.declare',
    ],
  },
  // The three payments roles are templates named for a duty, not a job (ADR
  // 0052). A member may hold any mix of them; separation of duties compares
  // people, never these names.
  payments_preparer: {
    label: 'Prepare payments',
    app: 'console',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'platform.approvals.read',
      'finance.payees.read',
      'finance.bank_details.propose',
      'finance.payments.read',
      'finance.payment_runs.prepare',
      'finance.owed.manage',
      'finance.accounts.send',
      'platform.rates.manage',
      'governance.policies.read',
      'governance.interests.declare',
    ],
  },
  payments_approver: {
    label: 'Approve payments',
    app: 'console',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'platform.approvals.read',
      'platform.approvals.decide',
      'finance.payees.read',
      'finance.bank_details.approve',
      'finance.account_names.read',
      'finance.bank_details.reveal',
      'finance.payments.read',
      'finance.payment_runs.approve',
      'finance.write_offs.approve',
      'finance.accounts.manage',
      'platform.rates.manage',
      'governance.policies.read',
      'governance.interests.declare',
    ],
  },
  payments_releaser: {
    label: 'Release payments',
    app: 'console',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'finance.payees.read',
      'finance.payments.read',
      'finance.payment_runs.release',
      'governance.policies.read',
      'governance.interests.declare',
    ],
  },
  // Fund Accounting's two, named for the duty as Payments' are (ADR 0072).
  funds_manager: {
    label: 'Look after funds and budgets',
    app: 'console',
    tool: 'funds',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'platform.approvals.read',
      'funds.records.read',
      'funds.funds.manage',
      'funds.uses.manage',
      'funds.moves.request',
    ],
  },
  funds_approver: {
    label: 'Approve moves between budgets',
    app: 'console',
    tool: 'funds',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'platform.approvals.read',
      'platform.approvals.decide',
      'funds.records.read',
      'funds.moves.approve',
    ],
  },
  volunteer_coordinator: {
    label: 'Volunteer coordinator',
    app: 'console',
    tool: 'volunteers',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'platform.files.download',
      'party.records.read',
      'party.records.manage',
      'crm.records.read',
      'forms.responses.read',
      'forms.responses.export',
      'platform.approvals.read',
      'platform.approvals.decide',
      'volunteers.records.read',
      'volunteers.records.manage',
      'volunteers.roles.manage',
      'volunteers.expenses.check',
      'volunteers.expenses.approve',
      'volunteers.settings.manage',
    ],
  },
  recruiter: {
    label: 'Recruiter',
    app: 'console',
    tool: 'people',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'platform.files.download',
      'party.records.read',
      'party.records.manage',
      'crm.records.read',
      'platform.approvals.read',
      'people.vacancies.read',
      'people.vacancies.manage',
      'people.candidates.read',
      'people.candidates.manage',
      'people.panel.score',
      'people.settings.manage',
    ],
  },
  membership_manager: {
    label: 'Membership manager',
    app: 'console',
    tool: 'membership',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'platform.files.download',
      'party.records.read',
      'party.records.manage',
      'crm.records.read',
      'platform.approvals.read',
      'platform.approvals.decide',
      'membership.records.read',
      'membership.records.manage',
      'membership.applications.decide',
      'membership.money.manage',
      'membership.events.manage',
      'membership.development.read',
      'membership.development.manage',
      'membership.settings.manage',
    ],
  },
  // Case Management's three (ADR 0081). Each opens only the cases its holder is on.
  case_worker: {
    label: 'Case worker',
    app: 'console',
    tool: 'cases',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'cases.cases.read',
      'cases.cases.write',
    ],
  },
  case_manager: {
    label: 'Case manager',
    app: 'console',
    tool: 'cases',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'cases.cases.read',
      'cases.cases.write',
      'cases.cases.allocate',
      'cases.figures.read',
    ],
  },
  /**
   * The only role that opens a restricted record in an emergency (ADR 0037),
   * which tenant_admin never holds. Fixed, because app.open_break_glass()
   * checks for it by name and never reads a funder's own role settings.
   */
  safeguarding_lead: {
    label: 'Safeguarding lead',
    app: 'console',
    tool: 'cases',
    permissions: [
      'platform.search.use',
      'platform.tasks.use',
      'platform.break_glass.use',
      'platform.break_glass.review',
      'cases.cases.read',
      'cases.records.restrict',
    ],
  },
  /**
   * Writes bids. Bid Manager's settings say which bids must be signed off, so
   * whoever writes them does not hold those.
   */
  bid_manager: {
    label: 'Bid manager',
    app: 'console',
    tool: 'finder',
    permissions: [
      'platform.files.download',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'platform.approvals.read',
      'party.records.read',
      'finder.bids.read',
      'finder.bids.manage',
      'passport.profile.read',
      'atlas.map.read',
    ],
  },
  /** Signs bids off and does not write them: whoever asked can never sign off their own. */
  bid_signatory: {
    label: 'Sign off bids',
    app: 'console',
    tool: 'finder',
    permissions: [
      'platform.files.download',
      'platform.search.use',
      'platform.tasks.use',
      'platform.approvals.read',
      'platform.approvals.decide',
      'finder.bids.read',
      'finder.bids.sign_off',
      'passport.profile.read',
    ],
  },
  // Activities' two: whoever runs the work, and whoever approves what it buys (ADR 0074).
  activities_manager: {
    label: 'Run projects and buying',
    app: 'console',
    tool: 'dca',
    permissions: [
      'platform.files.download',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'platform.approvals.read',
      'dca.records.read',
      'dca.projects.manage',
      'dca.buying.manage',
      'dca.settings.manage',
    ],
  },
  purchasing_approver: {
    label: 'Approve purchases',
    app: 'console',
    tool: 'dca',
    permissions: [
      'platform.files.download',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'platform.approvals.read',
      'platform.approvals.decide',
      'dca.records.read',
      'dca.purchases.approve',
    ],
  },
  // Fundraising's two: whoever looks after supporters, and whoever claims the tax back (ADR 0075).
  fundraiser: {
    label: 'Fundraise and look after supporters',
    app: 'console',
    tool: 'fundraising',
    permissions: [
      'platform.files.download',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'crm.records.read',
      'crm.records.manage',
      'fundraising.records.read',
      'fundraising.gifts.manage',
      'fundraising.campaigns.manage',
      'fundraising.settings.manage',
    ],
  },
  gift_aid_claimer: {
    label: 'Claim Gift Aid',
    app: 'console',
    tool: 'fundraising',
    permissions: [
      'platform.files.download',
      'platform.search.use',
      'platform.tasks.use',
      'platform.lists.download',
      'party.records.read',
      'fundraising.records.read',
      'fundraising.gifts.manage',
      'fundraising.claims.manage',
    ],
  },
  applicant: {
    label: 'Applicant',
    app: 'portal',
    permissions: [
      'party.profile.manage',
      'grants.applications.apply',
      'forms.responses.submit',
      'impact.figures.report',
      'volunteers.own.manage',
      'governance.boards.join',
      'privacy.requests.send',
      'passport.requests.open',
      'people.applications.own',
      'membership.own.manage',
    ],
  },
  /**
   * A person staff let into the portal's pages for a board they sit on (ADR
   * 0069). What they reach there comes from their seats, not from the role.
   */
  trustee: {
    label: 'Trustee',
    app: 'portal',
    permissions: [
      'party.profile.manage',
      'governance.boards.join',
      'governance.boards.attend',
      'privacy.requests.send',
    ],
  },
} as const satisfies Record<
  string,
  { label: string; app: App; permissions: readonly Permission[]; tool?: ModuleId }
>;

export type Role = keyof typeof roles;

export const roleSchema = z.enum(Object.keys(roles) as [Role, ...Role[]]);

/**
 * Roles the database already admits (migration 0400) for the tools being
 * built, by app. The change that adds one to `roles` takes it off this list,
 * and needs no migration.
 */
export const plannedRoles: Readonly<Record<string, App>> = {};

/** Whether a role is offered: it belongs to no one tool, or its tool is finished. */
export function offeredRole(role: Role): boolean {
  const shipped: { readonly label: string; readonly tool?: ModuleId } = roles[role];
  return shipped.tool === undefined || moduleReady(shipped.tool);
}

/** The shipped console roles a member can be given, in order. */
export const offeredConsoleRoles = (Object.keys(roles) as Role[]).filter(
  (id) => roles[id].app === 'console' && offeredRole(id),
);

/**
 * Shipped roles a funder never changes (issue 90): the administrator, so it
 * cannot lock itself out of its own settings; the data protection lead,
 * who holds the equality monitoring answers and so nothing that opens an
 * application (ADR 0032);
 * the safeguarding lead, whose emergency access the database checks by
 * name (ADR 0081); and the applicant and the trustee, who are never staff.
 */
export const fixedRoles = [
  'tenant_admin',
  'data_protection_lead',
  'safeguarding_lead',
  'applicant',
  'trustee',
] as const satisfies readonly Role[];

/** The shipped console roles whose permissions a funder may change. */
export const changeableRoles = offeredConsoleRoles.filter(
  (id) => !(fixedRoles as readonly Role[]).includes(id),
);

/**
 * The permissions a funder may put in a role: those some changeable shipped
 * role holds. What only a fixed role holds stays out of every role but its
 * own. So does a permission of a tool that is still being built (modules.ts).
 */
export const grantablePermissions: readonly Permission[] = [
  ...new Set(changeableRoles.flatMap((id) => roles[id].permissions as readonly Permission[])),
].filter(offeredPermission);

/** The start of the key of every role a funder defines itself. */
export const CUSTOM_ROLE_PREFIX = 'custom_';

/** The key of a role a funder defined itself, as the database checks it (migration 0199). */
export const customRoleKeySchema = z.string().regex(/^custom_[a-z0-9_]{1,40}$/);

export const isCustomRole = (name: string): boolean => customRoleKeySchema.safeParse(name).success;

/**
 * A funder's own permissions for its roles, by key: a changed shipped role,
 * or a role of its own. Read from app.tenant_role. A role not here keeps its
 * shipped permissions.
 */
export type FunderRoles = ReadonlyMap<string, readonly string[]>;

/** No changes: every role as shipped. */
export const shippedRoles: FunderRoles = new Map();

/** A funder's role rows as a lookup for permissionsFor(). */
export function funderRolesFrom(
  rows: readonly { readonly key: string; readonly permissions: readonly string[] }[],
): FunderRoles {
  return new Map(rows.map(({ key, permissions }) => [key, permissions]));
}

/** Whether a role key gives anything in an app: a shipped role of that app, or, in the console, a funder's own. */
export function isRoleOf(name: string, app: App): boolean {
  if (Object.hasOwn(roles, name)) return roles[name as Role].app === app;
  return app === 'console' && isCustomRole(name);
}

/**
 * The permissions a membership's roles give in one app. Roles for the other
 * app, and names that are not roles, give nothing, so a portal session never
 * carries a staff permission. `funder` holds the funder's own permissions
 * for a changeable shipped role or a role of its own; only permissions a
 * funder may grant count from it, so a changed row can never reach what
 * only the administrator holds.
 */
export function permissionsFor(
  memberRoles: readonly string[],
  app: App,
  funder: FunderRoles = shippedRoles,
): Permission[] {
  const granted = new Set<Permission>();
  for (const name of memberRoles) {
    if (!isRoleOf(name, app)) continue;
    const own = funder.get(name);
    const shipped = Object.hasOwn(roles, name) ? roles[name as Role] : null;
    const changeable = shipped === null || !(fixedRoles as readonly string[]).includes(name);
    if (own !== undefined && changeable) {
      for (const permission of own) {
        if ((grantablePermissions as readonly string[]).includes(permission)) {
          granted.add(permission as Permission);
        }
      }
      continue;
    }
    if (shipped === null) continue;
    for (const permission of shipped.permissions) granted.add(permission);
  }
  return [...granted];
}
