// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What people can do (ADR 0004, ADR 0010, ADR 0016). Routes name a
// permission and a scope rule from here; roles (roles.ts) bundle the
// permissions. Code checks permissions, never role names. Labels are shown
// in the console.

import { z } from 'zod';

import { moduleReady, type ModuleId } from './modules.ts';

/** The app a session belongs to. Staff and reviewers use the console, applicants the portal. */
export const apps = ['console', 'portal'] as const;

export type App = (typeof apps)[number];

export const appSchema = z.enum(apps);

/** Which records a route's caller may reach, in which app. The module named implements the rule. */
export const scopeRules = {
  /** Any record in the session's tenant. */
  tenant: { module: 'platform', app: 'console' },
  /** An application assigned to the caller to review, with no declared conflict. */
  assigned_review: { module: 'grants', app: 'console' },
  /** The caller's own person record. */
  own_person: { module: 'party', app: 'portal' },
  /** An organisation the caller is a current contact for. */
  own_organisation: { module: 'party', app: 'portal' },
  /** An application made by the caller. */
  own_application: { module: 'grants', app: 'portal' },
  /**
   * A round taking applications: its programme is open, its opening time has
   * passed and its closing time has not, and it has a published form.
   */
  open_round: { module: 'grants', app: 'portal' },
  /** A form response made by the caller. */
  own_response: { module: 'forms', app: 'portal' },
  /**
   * A form taking responses from signed-in people: it has a published
   * version, its opening time has passed and its closing time has not.
   */
  open_form: { module: 'forms', app: 'portal' },
  /** A group the caller holds an open seat on, once staff have let them in (ADR 0069). */
  own_board: { module: 'governance', app: 'portal' },
  /**
   * A restrictable record that is not restricted, or is restricted and names
   * the caller or one of their teams. On the record's own read routes, an
   * unexpired break-glass grant counts too (ADR 0037).
   */
  reachable: { module: 'platform', app: 'console' },
  /** A restrictable record assigned to the caller or one of their teams, and reachable without break-glass. */
  caseload: { module: 'platform', app: 'console' },
} as const satisfies Record<string, { module: ModuleId; app: App }>;

export type ScopeRule = keyof typeof scopeRules;

/** The rules that reach restrictable records. They narrow `tenant`, never widen any rule. */
export const reachScopeRules = ['reachable', 'caseload'] as const satisfies readonly ScopeRule[];

/**
 * Record types a module lets be restricted, as `<module>.<record>` (ADR 0037).
 * A route on one names it as `record` and uses a reach rule. An audit event
 * whose entity is one is left out of the log for whoever cannot open it.
 */
export const restrictableRecords = [
  'cases.case',
] as const satisfies readonly `${ModuleId}.${string}`[];

export type RestrictableRecord = (typeof restrictableRecords)[number];

/** Why a record is restricted or its restriction lifted, for each module's restrict routes. */
export const restrictionReasons = [
  'safeguarding',
  'legal',
  'about_a_colleague',
  'conflict_of_interest',
  'other',
] as const;

export type RestrictionReason = (typeof restrictionReasons)[number];

/**
 * Each permission works in one app, with the scope rules its routes may use.
 * `stepUp` marks those whose changes need re-authentication in the last
 * 5 minutes (ADR 0010). `client` marks those a tenant administrator may give
 * to an API client (ADR 0044): off unless the entry sets it, never on a
 * permission that needs step-up or is in `decidingPermissions`. It is true
 * for a permission to read. For one to create or change records it names
 * the permission to read them, which the client must hold too, because a
 * change answers with the record (ADR 0066).
 */
export const permissions = {
  'platform.settings.manage': {
    app: 'console',
    label: 'Change settings, theme and modules',
    scopes: ['tenant'],
  },
  'platform.members.manage': {
    app: 'console',
    label: 'Invite and manage team members',
    scopes: ['tenant'],
    stepUp: true,
  },
  'platform.audit.read': { app: 'console', label: 'Read the audit log', scopes: ['tenant'] },
  'platform.warehouse.export': {
    app: 'console',
    label: 'Download the warehouse snapshot',
    scopes: ['tenant'],
  },
  // Setting a feed up, changing and archiving it need a recent sign-in (each
  // route says so); sending now and reading runs do not.
  'platform.warehouse_feeds.manage': {
    app: 'console',
    label: 'Set up feeds to your own warehouse',
    scopes: ['tenant'],
  },
  'platform.audit.export': {
    app: 'console',
    label: 'Export the audit log',
    scopes: ['tenant'],
    stepUp: true,
  },
  // The page that lists every import, with the systems and saved matchings.
  // Each kind of file still needs its own tool's permission (ADR 0067).
  'platform.imports.use': {
    app: 'console',
    label: 'Bring data in from other systems',
    scopes: ['tenant'],
  },
  'platform.search.use': { app: 'console', label: 'Search across tools', scopes: ['tenant'] },
  'platform.rates.manage': {
    app: 'console',
    label: 'Record exchange rates',
    scopes: ['tenant'],
  },
  'platform.questions.manage': {
    app: 'console',
    label: 'Manage the question bank',
    scopes: ['tenant'],
  },
  /** Their own tasks, and a task on a record they can see (issue 179). */
  'platform.tasks.use': { app: 'console', label: 'Work on tasks', scopes: ['tenant'] },
  'platform.lists.download': {
    app: 'console',
    label: 'Download lists as CSV',
    scopes: ['tenant'],
  },
  /** Only a file a job made for the member who asks, under a permission they still hold (ADR 0009). */
  'platform.files.download': {
    app: 'console',
    label: 'Download files made for you',
    scopes: ['tenant'],
  },
  'platform.retention.manage': {
    app: 'console',
    label: 'Change how long data is kept',
    scopes: ['tenant'],
    stepUp: true,
  },
  'platform.subject_access.request': {
    app: 'console',
    label: "Export a person's data for a subject access request",
    scopes: ['tenant'],
    stepUp: true,
  },
  'platform.erasure.request': {
    app: 'console',
    label: "Erase a person's data",
    scopes: ['tenant'],
    stepUp: true,
  },
  'platform.sso.manage': {
    app: 'console',
    label: 'Set up single sign-on',
    scopes: ['tenant'],
    stepUp: true,
  },
  'platform.approvals.read': {
    app: 'console',
    label: 'View approval requests',
    scopes: ['tenant'],
  },
  'platform.approvals.decide': {
    app: 'console',
    label: 'Approve or reject requests',
    scopes: ['tenant'],
    stepUp: true,
  },
  'platform.teams.manage': {
    app: 'console',
    label: 'Create teams and manage their members',
    scopes: ['tenant'],
    stepUp: true,
  },
  // Opening a grant is a change, so step-up applies although the name ends in "use".
  'platform.break_glass.use': {
    app: 'console',
    label: 'Open a restricted record in an emergency, for one hour',
    scopes: ['tenant'],
    stepUp: true,
  },
  'platform.break_glass.review': {
    app: 'console',
    label: 'Review emergency access to restricted records',
    scopes: ['tenant'],
  },
  'party.records.read': {
    app: 'console',
    label: 'View organisations and people',
    scopes: ['tenant'],
    client: true,
  },
  'party.records.manage': {
    app: 'console',
    label: 'Edit organisations and people, verify identifiers and record relationships',
    scopes: ['tenant'],
    client: { with: 'party.records.read' },
  },
  'party.profile.manage': {
    app: 'portal',
    label: 'Manage your profile and organisations',
    scopes: ['own_person', 'own_organisation'],
  },
  'grants.programmes.manage': {
    app: 'console',
    label: 'Set up programmes, rounds and forms',
    scopes: ['tenant'],
  },
  'grants.applications.apply': {
    app: 'portal',
    label: 'Apply for funding',
    scopes: ['own_application', 'open_round'],
  },
  'grants.applications.read': {
    app: 'console',
    label: 'View applications',
    scopes: ['tenant'],
    client: true,
  },
  /**
   * The figures on How grants are doing and the Scorecard, and never the way
   * into an application, a report or a grant's own page: those need
   * `grants.applications.read` (issue 569).
   */
  'grants.progress.read': {
    app: 'console',
    label: 'See how live grants are doing, without opening them',
    scopes: ['tenant'],
  },
  'grants.applications.triage': {
    app: 'console',
    label: 'Move applications between stages',
    scopes: ['tenant'],
  },
  /** Only on an application the member can already read: the console's pages ask for both. */
  'grants.applications.message': {
    app: 'console',
    label: "Write to applicants in the organisation's name, and send them reminders",
    scopes: ['tenant'],
  },
  'grants.reviews.assign': {
    app: 'console',
    label: 'Assign reviewers to applications',
    scopes: ['tenant'],
  },
  'grants.reviews.score': {
    app: 'console',
    label: 'Score assigned applications',
    scopes: ['assigned_review'],
  },
  'grants.decisions.record': {
    app: 'console',
    label: 'Record decisions on applications',
    scopes: ['tenant'],
  },
  'grants.decisions.release': {
    app: 'console',
    label: 'Release decisions to applicants',
    scopes: ['tenant'],
    stepUp: true,
  },
  'grants.payments.request': {
    app: 'console',
    label: 'Send award payments to be paid',
    scopes: ['tenant'],
  },
  'grants.variations.approve': {
    app: 'console',
    label: 'Approve variations of agreed awards',
    scopes: ['tenant'],
  },
  'grants.variations.exceed': {
    app: 'console',
    label:
      'Approve a raise to an award beyond your own delegated authority, where you may approve variations',
    scopes: ['tenant'],
  },
  'grants.documents.manage': {
    app: 'console',
    label: 'Link documents to grants and load historic files',
    scopes: ['tenant'],
  },
  'grants.history.load': {
    app: 'console',
    label: 'Load grants history from another system',
    scopes: ['tenant'],
  },
  'grants.programmes.approve': {
    app: 'console',
    label: 'Approve the case for a programme',
    scopes: ['tenant'],
  },
  'grants.stage_moves.approve': {
    app: 'console',
    label: 'Sign off applications moving to stages that need it',
    scopes: ['tenant'],
  },
  'grants.data.export': {
    app: 'console',
    label: 'Export grants data for 360Giving',
    scopes: ['tenant'],
    client: true,
  },
  /** Only what the member can already read: the server also asks for `grants.applications.read`. */
  'grants.applications.export': {
    app: 'console',
    label: 'Export applications as CSV and make board packs',
    scopes: ['tenant'],
  },
  'grants.adjustments.manage': {
    app: 'console',
    label: 'Grant and revoke reasonable adjustments',
    scopes: ['tenant'],
  },
  'grants.applications.assist': {
    app: 'console',
    label: 'Start and submit applications for applicants who need another route',
    scopes: ['tenant'],
  },
  'grants.monitoring.disclose': {
    app: 'console',
    label: "Provide a person's equality monitoring answers for their own request",
    scopes: ['tenant'],
    stepUp: true,
  },
  'crm.records.read': {
    app: 'console',
    label: 'Search and view contacts and their timelines',
    scopes: ['tenant'],
    client: true,
  },
  'crm.records.manage': {
    app: 'console',
    label: 'Add organisations and people, record interactions and external references',
    scopes: ['tenant'],
    client: { with: 'crm.records.read' },
  },
  'crm.records.export': {
    app: 'console',
    label: 'Export contacts',
    scopes: ['tenant'],
    stepUp: true,
  },
  'crm.duplicates.review': {
    app: 'console',
    label: 'Review and dismiss possible duplicate contacts',
    scopes: ['tenant'],
  },
  'crm.parties.merge': {
    app: 'console',
    label: 'Merge duplicate organisations and people',
    scopes: ['tenant'],
    stepUp: true,
  },
  'crm.lists.manage': {
    app: 'console',
    label: 'Make and change lists of contacts',
    scopes: ['tenant'],
    client: { with: 'crm.records.read' },
  },
  'crm.segments.manage': {
    app: 'console',
    label: 'Make and change segments of contacts',
    scopes: ['tenant'],
  },
  'crm.imports.run': {
    app: 'console',
    label: 'Import organisations and people',
    scopes: ['tenant'],
    stepUp: true,
  },
  // The funder's logging address for emails (ADR 0062): changing it stops the old one working.
  'crm.mail_log.manage': {
    app: 'console',
    label: 'Set up the address emails are logged through',
    scopes: ['tenant'],
    stepUp: true,
  },
  'assure.lookup.read': {
    app: 'console',
    label: 'View registry lookups and officers',
    scopes: ['tenant'],
  },
  'assure.lookup.run': { app: 'console', label: 'Refresh registry lookups', scopes: ['tenant'] },
  'assure.lookup.link': {
    app: 'console',
    label: 'Link registry officers to people',
    scopes: ['tenant'],
  },
  'assure.screening.read': {
    app: 'console',
    label: 'View sanctions screening and match decisions',
    scopes: ['tenant'],
  },
  'assure.screening.run': { app: 'console', label: 'Run sanctions screening', scopes: ['tenant'] },
  'assure.screening.decide': {
    app: 'console',
    label: 'Decide possible sanctions matches',
    scopes: ['tenant'],
    stepUp: true,
  },
  'assure.duplicates.review': {
    app: 'console',
    label: 'Review and dismiss duplicate application flags',
    scopes: ['tenant'],
  },
  'assure.checklists.manage': {
    app: 'console',
    label: 'Set up due diligence checklists',
    scopes: ['tenant'],
  },
  'assure.checklists.complete': {
    app: 'console',
    label: 'Complete due diligence checklists',
    scopes: ['tenant'],
  },
  'assure.visits.manage': { app: 'console', label: 'Record monitoring visits', scopes: ['tenant'] },
  'forms.forms.manage': {
    app: 'console',
    label: 'Build forms and change their settings',
    scopes: ['tenant'],
  },
  'forms.forms.publish': { app: 'console', label: 'Publish forms', scopes: ['tenant'] },
  /** Kept apart from building forms: a shorter period destroys responses. */
  'forms.retention.manage': {
    app: 'console',
    label: 'Change how long form responses are kept',
    scopes: ['tenant'],
    stepUp: true,
  },
  'forms.responses.read': { app: 'console', label: 'View form responses', scopes: ['tenant'] },
  'forms.responses.manage': {
    app: 'console',
    label: 'Mark form responses as spam',
    scopes: ['tenant'],
  },
  /** Only what the member can already read: the server also asks for `forms.responses.read`. */
  'forms.responses.export': {
    app: 'console',
    label: 'Export form responses',
    scopes: ['tenant'],
    stepUp: true,
  },
  'forms.responses.submit': {
    app: 'portal',
    label: 'Answer forms',
    scopes: ['own_response', 'open_form'],
  },
  'privacy.overview.read': {
    app: 'console',
    label: 'See the data protection overview',
    scopes: ['tenant'],
  },
  'privacy.requests.manage': {
    app: 'console',
    label: 'Log and track data protection requests',
    scopes: ['tenant'],
  },
  'privacy.requests.export': {
    app: 'console',
    label: "Export a person's data for their request",
    scopes: ['tenant'],
    stepUp: true,
  },
  'privacy.requests.erase': {
    app: 'console',
    label: "Erase a person's data at their request",
    scopes: ['tenant'],
    stepUp: true,
  },
  'privacy.holds.manage': {
    app: 'console',
    label: "Hold a person's records for a legal reason",
    scopes: ['tenant'],
  },
  'privacy.requests.send': {
    app: 'portal',
    label: 'Send requests about their own data',
    scopes: ['own_person'],
  },
  'privacy.breaches.manage': {
    app: 'console',
    label: 'Record personal data breaches',
    scopes: ['tenant'],
  },
  'privacy.dpias.manage': {
    app: 'console',
    label: 'Write data protection impact assessments',
    scopes: ['tenant'],
  },
  'privacy.processing.manage': {
    app: 'console',
    label: 'Keep records of processing',
    scopes: ['tenant'],
  },
  'insight.reports.read': {
    app: 'console',
    label: 'Run and view reports and dashboards',
    scopes: ['tenant'],
  },
  'insight.reports.manage': {
    app: 'console',
    label: 'Set up reports and dashboards',
    scopes: ['tenant'],
  },
  'insight.publications.manage': {
    app: 'console',
    label: 'Prepare publications and annual returns',
    scopes: ['tenant'],
  },
  'insight.monitoring.report': {
    app: 'console',
    label: 'View equality monitoring totals, with small numbers hidden',
    scopes: ['tenant'],
  },
  'insight.disclosure_rules.manage': {
    app: 'console',
    label: 'Raise the thresholds that hide small numbers in reports',
    scopes: ['tenant'],
  },
  'impact.frameworks.read': {
    app: 'console',
    label: 'View outcomes, indicators and results',
    scopes: ['tenant'],
    client: true,
  },
  'impact.frameworks.manage': {
    app: 'console',
    label: 'Set up outcomes, indicators and targets',
    scopes: ['tenant'],
  },
  'impact.results.manage': {
    app: 'console',
    label: 'Record results, evidence and learning notes',
    scopes: ['tenant'],
    client: { with: 'impact.frameworks.read' },
  },
  'impact.figures.report': {
    app: 'portal',
    label: "Report figures against your grant's indicators",
    scopes: ['own_application'],
  },
  'finance.payees.read': {
    app: 'console',
    label: 'View payees and the last four digits of their bank accounts',
    scopes: ['tenant'],
  },
  'finance.bank_details.propose': {
    app: 'console',
    label: "Enter or change a payee's bank details",
    scopes: ['tenant'],
    stepUp: true,
  },
  'finance.bank_details.approve': {
    app: 'console',
    label: 'Approve changes to bank details',
    scopes: ['tenant'],
  },
  'finance.account_names.read': {
    app: 'console',
    label: 'See the name on an account when deciding whether to approve its bank details',
    scopes: ['tenant'],
  },
  'finance.bank_details.reveal': {
    app: 'console',
    label: "See a payee's full bank details",
    scopes: ['tenant'],
    stepUp: true,
  },
  'finance.payments.read': {
    app: 'console',
    label: 'View payment requests and payment runs',
    scopes: ['tenant'],
  },
  'finance.payment_runs.prepare': {
    app: 'console',
    label: 'Make payment runs',
    scopes: ['tenant'],
  },
  'finance.payment_runs.approve': {
    app: 'console',
    label: 'Approve payment runs',
    scopes: ['tenant'],
  },
  'finance.payment_runs.release': {
    app: 'console',
    label: "Release an approved run's payment file and record it paid",
    scopes: ['tenant'],
    stepUp: true,
  },
  'finance.owed.manage': {
    app: 'console',
    label: 'Record money owed back, what comes in, and reminders',
    scopes: ['tenant'],
  },
  'finance.write_offs.approve': {
    app: 'console',
    label: 'Approve writing off money owed',
    scopes: ['tenant'],
  },
  'finance.accounts.manage': {
    app: 'console',
    label: 'Set up the link to your accounts package',
    scopes: ['tenant'],
    stepUp: true,
  },
  'finance.accounts.send': {
    app: 'console',
    label: 'Send records to your accounts package',
    scopes: ['tenant'],
  },
  'governance.records.read': {
    app: 'console',
    label: 'View boards, meetings, decisions and delegated authority',
    scopes: ['tenant'],
  },
  'governance.boards.manage': {
    app: 'console',
    label: 'Set up boards, committees and other groups that decide, and who sits on them',
    scopes: ['tenant'],
  },
  'governance.meetings.manage': {
    app: 'console',
    label: 'Plan meetings and record minutes and decisions',
    scopes: ['tenant'],
  },
  'governance.delegations.manage': {
    app: 'console',
    label: 'Set who may approve what, and up to how much',
    scopes: ['tenant'],
  },
  'governance.interests.read': {
    app: 'console',
    label: 'View the register of interests',
    scopes: ['tenant'],
  },
  'governance.interests.manage': {
    app: 'console',
    label: 'Record, change and remove declared interests',
    scopes: ['tenant'],
  },
  'funds.records.read': {
    app: 'console',
    label: 'View funds, budgets and what each award draws on',
    scopes: ['tenant'],
  },
  'funds.funds.manage': {
    app: 'console',
    label: 'Set up funds, their types, periods and budgets',
    scopes: ['tenant'],
  },
  'funds.uses.manage': {
    app: 'console',
    label: 'Choose which funds an award or a payment draws on',
    scopes: ['tenant'],
  },
  'funds.moves.request': {
    app: 'console',
    label: 'Ask to move money between budgets',
    scopes: ['tenant'],
  },
  'funds.moves.approve': {
    app: 'console',
    label: 'Approve moves between budgets',
    scopes: ['tenant'],
  },
  'governance.interests.declare': {
    app: 'console',
    label: 'Declare interests of your own',
    scopes: ['tenant'],
  },
  'governance.settings.manage': {
    app: 'console',
    label: 'Set the words, categories and rules of the risk, policy and incident registers',
    scopes: ['tenant'],
  },
  'governance.risks.manage': {
    app: 'console',
    label: 'Add, change, review and close risks',
    scopes: ['tenant'],
  },
  'governance.policies.read': {
    app: 'console',
    label: 'Read the policies in force and say you have read them',
    scopes: ['tenant'],
  },
  'governance.policies.manage': {
    app: 'console',
    label: 'Write policies, record their approval and see who has read them',
    scopes: ['tenant'],
  },
  'governance.incidents.read': {
    app: 'console',
    label: 'View incidents',
    scopes: ['tenant'],
  },
  'governance.incidents.manage': {
    app: 'console',
    label: 'Record, change and close incidents',
    scopes: ['tenant'],
  },
  // It gives an account access, as an invitation to the team does.
  'governance.trustees.manage': {
    app: 'console',
    label: 'Invite trustees to the portal and end their access',
    scopes: ['tenant'],
    stepUp: true,
  },
  'governance.boards.join': {
    app: 'portal',
    label: "Take up an invitation to the trustees' pages",
    scopes: ['own_person'],
  },
  'governance.boards.attend': {
    app: 'portal',
    label: 'See your own board meetings, packs, decisions and policies, and declare your interests',
    scopes: ['own_board'],
  },
  'passport.profile.read': {
    app: 'console',
    label: "View your organisation's profile, its documents and what was shared",
    scopes: ['tenant'],
  },
  'passport.profile.manage': {
    app: 'console',
    label: "Keep your organisation's profile up to date and prepare what to share",
    scopes: ['tenant'],
  },
  // Approving a share asks for a recent sign-in (its route says so); refusing one does not.
  'passport.shares.approve': {
    app: 'console',
    label: "Approve sharing your organisation's profile, and stop sharing with a funder",
    scopes: ['tenant'],
  },
  'passport.settings.manage': {
    app: 'console',
    label: 'Set up the kinds of document a profile keeps',
    scopes: ['tenant'],
  },
  'passport.requests.manage': {
    app: 'console',
    label: 'Ask organisations for their profiles',
    scopes: ['tenant'],
  },
  'passport.requests.open': {
    app: 'portal',
    label: "Send your organisation's profile with your application",
    scopes: ['own_application'],
  },
  'passport.received.read': {
    app: 'console',
    label: 'View the profiles organisations have shared with you',
    scopes: ['tenant'],
  },
  'atlas.map.read': {
    app: 'console',
    label: 'View who funds what and where, beside your own grants',
    scopes: ['tenant'],
  },
  'atlas.gaps.manage': {
    app: 'console',
    label: 'Note places and causes few others fund, and follow them up',
    scopes: ['tenant'],
  },
  'atlas.matches.manage': {
    app: 'console',
    label: 'Say which published grants went to an organisation on your records',
    scopes: ['tenant'],
  },
  'atlas.settings.manage': {
    app: 'console',
    label: 'Set up the Funding Map: its themes, stages, sizes and places',
    scopes: ['tenant'],
  },
  'finder.bids.read': {
    app: 'console',
    label: 'View funders, bids and kept answers, and how bids have gone',
    scopes: ['tenant'],
  },
  'finder.bids.manage': {
    app: 'console',
    label: 'Add funders and funds, write bids, and keep answers to use again',
    scopes: ['tenant'],
  },
  'finder.bids.sign_off': {
    app: 'console',
    label: 'Sign a bid off before it is sent, or turn it back',
    scopes: ['tenant'],
  },
  'finder.settings.manage': {
    app: 'console',
    label: 'Set up Bid Manager: its stages, fit check, lists and sign-off',
    scopes: ['tenant'],
  },
  'dca.records.read': {
    app: 'console',
    label: 'View projects, buying, contracts, support to grantees and the activity report',
    scopes: ['tenant'],
  },
  'dca.projects.manage': {
    app: 'console',
    label: 'Run projects, record what they cost and the support given to grantees',
    scopes: ['tenant'],
  },
  'dca.buying.manage': {
    app: 'console',
    label: 'Buy for projects and look after their contracts',
    scopes: ['tenant'],
  },
  'dca.purchases.approve': {
    app: 'console',
    label: 'Approve purchases',
    scopes: ['tenant'],
    stepUp: true,
  },
  'dca.settings.manage': {
    app: 'console',
    label: 'Change the words and buying rules for Activities',
    scopes: ['tenant'],
  },
  'fundraising.records.read': {
    app: 'console',
    label: 'View supporters, donations, pledges, legacies, campaigns and Gift Aid',
    scopes: ['tenant'],
  },
  'fundraising.gifts.manage': {
    app: 'console',
    label: 'Record donations, pledges, legacies and Gift Aid declarations, and thank donors',
    scopes: ['tenant'],
  },
  'fundraising.campaigns.manage': {
    app: 'console',
    label: 'Plan campaigns and look after the fundraising pipeline',
    scopes: ['tenant'],
  },
  'fundraising.claims.manage': {
    app: 'console',
    label: 'Make up Gift Aid claims and download their schedules',
    scopes: ['tenant'],
    stepUp: true,
  },
  'fundraising.settings.manage': {
    app: 'console',
    label: 'Change the words, letters and Gift Aid wording for Fundraising',
    scopes: ['tenant'],
  },
  'engage.mailings.read': {
    app: 'console',
    label: 'View mailings, who they went to, stories and events',
    scopes: ['tenant'],
    client: true,
  },
  'engage.mailings.manage': {
    app: 'console',
    label: 'Write and change mailings',
    scopes: ['tenant'],
  },
  'engage.mailings.send': {
    app: 'console',
    label: 'Send a mailing to the people who agreed to it',
    scopes: ['tenant'],
  },
  'engage.service.manage': {
    app: 'console',
    label: 'Link your mailing service and choose who is sent to it',
    scopes: ['tenant'],
    stepUp: true,
  },
  'engage.stories.manage': {
    app: 'console',
    label: 'Write stories, record consent and publish them',
    scopes: ['tenant'],
  },
  'engage.events.manage': {
    app: 'console',
    label: 'Make events and record who was invited and who came',
    scopes: ['tenant'],
    client: { with: 'engage.mailings.read' },
  },
  // It decides what anyone on the internet can read about the funder's awards.
  'engage.page.manage': {
    app: 'console',
    label: 'Set up the public page of what you fund, and choose which awards it shows',
    scopes: ['tenant'],
  },
  'connect.clients.read': {
    app: 'console',
    label: 'View API clients, webhooks and their deliveries',
    scopes: ['tenant'],
  },
  // A client or a webhook is a new way for data to leave, so every change needs step-up.
  'connect.clients.manage': {
    app: 'console',
    label: 'Set up API clients, webhooks and agent access, and choose what they may read',
    scopes: ['tenant'],
    stepUp: true,
  },
  // Where an administrator has switched agent access on (ADR 0048): the agent acts for the member, with no more than the member may do.
  'connect.agents.authorise': {
    app: 'console',
    label: 'Connect an AI agent that acts for you',
    scopes: ['tenant'],
  },
  // Each change also needs the owning tool's own permission, checked as the change is shown and made (ADR 0082).
  'connect.proposals.decide': {
    app: 'console',
    label: 'Check changes an AI agent proposes, and make or decline them',
    scopes: ['tenant'],
  },
  'volunteers.records.read': {
    app: 'console',
    label: 'View volunteers, shifts, hours and the figures',
    scopes: ['tenant'],
  },
  'volunteers.records.manage': {
    app: 'console',
    label: 'Work with volunteers: applications, checks, shifts, hours and thank-yous',
    scopes: ['tenant'],
  },
  'volunteers.roles.manage': {
    app: 'console',
    label: 'Set up volunteering roles and publish them',
    scopes: ['tenant'],
  },
  'volunteers.expenses.check': {
    app: 'console',
    label: 'Check volunteer expense claims, ask for approval and record them as paid',
    scopes: ['tenant'],
  },
  'volunteers.expenses.approve': {
    app: 'console',
    label: 'Approve volunteer expense claims',
    scopes: ['tenant'],
  },
  'volunteers.settings.manage': {
    app: 'console',
    label: 'Set up volunteering: stages, checks, lists and rules',
    scopes: ['tenant'],
  },
  'volunteers.own.manage': {
    app: 'portal',
    label: 'Volunteer: apply, take shifts, log hours and claim expenses',
    scopes: ['own_person'],
  },
  // Each record also needs the owning tool's own permission (ADR 0080).
  'field.work.use': {
    app: 'console',
    label: 'Take work out on a phone and send it back',
    scopes: ['tenant'],
  },
  'field.sends.oversee': {
    app: 'console',
    label: "See everyone's work sent from phones, and settle clashes",
    scopes: ['tenant'],
  },
  'field.settings.manage': {
    app: 'console',
    label: 'Set what phones may hold, and stop a phone',
    scopes: ['tenant'],
  },
  'people.vacancies.read': {
    app: 'console',
    label: 'View vacancies and the recruitment figures',
    scopes: ['tenant'],
  },
  'people.vacancies.manage': {
    app: 'console',
    label: 'Write vacancies, say how candidates are chosen, and advertise jobs',
    scopes: ['tenant'],
  },
  'people.vacancies.approve': {
    app: 'console',
    label: 'Approve recruiting for a post',
    scopes: ['tenant'],
    stepUp: true,
  },
  'people.candidates.read': {
    app: 'console',
    label: 'View candidates, their applications, scores and interviews',
    scopes: ['tenant'],
  },
  'people.candidates.manage': {
    app: 'console',
    label: 'Work with candidates: add and move them, run interviews and make offers',
    scopes: ['tenant'],
  },
  'people.panel.score': {
    app: 'console',
    label: 'Score candidates for vacancies whose panel you are on',
    scopes: ['tenant'],
  },
  'people.settings.manage': {
    app: 'console',
    label: 'Set up recruitment: stages, lists, rules and how long records are kept',
    scopes: ['tenant'],
  },
  'people.applications.own': {
    app: 'portal',
    label: 'Apply for jobs and follow your own applications',
    scopes: ['own_person'],
  },
  'membership.records.read': {
    app: 'console',
    label: 'View members, applications and what members owe',
    scopes: ['tenant'],
  },
  'membership.records.manage': {
    app: 'console',
    label: 'Work with members: add and change them, renew, lapse and record who left',
    scopes: ['tenant'],
  },
  'membership.applications.decide': {
    app: 'console',
    label: 'Decide who becomes a member',
    scopes: ['tenant'],
    stepUp: true,
  },
  'membership.money.manage': {
    app: 'console',
    label: 'Ask members for money, and record what they paid',
    scopes: ['tenant'],
  },
  'membership.events.manage': {
    app: 'console',
    label: "Run members' events: places, prices and who came",
    scopes: ['tenant'],
  },
  'membership.development.read': {
    app: 'console',
    label: "View members' professional development and evidence",
    scopes: ['tenant'],
  },
  'membership.development.manage': {
    app: 'console',
    label: 'Review professional development by sample',
    scopes: ['tenant'],
  },
  'membership.settings.manage': {
    app: 'console',
    label: 'Set up membership: grades, prices, renewals, lists and the directory',
    scopes: ['tenant'],
  },
  'membership.own.manage': {
    app: 'portal',
    label: 'Join, renew and use your own membership, and any you look after',
    scopes: ['own_person'],
  },
  // Which cases is each case's own list of people (ADR 0081), never the role's.
  'cases.cases.read': {
    app: 'console',
    label: 'Open the cases you are on',
    // `tenant` is for what the forms offer, which reaches no case.
    scopes: ['reachable', 'tenant'],
  },
  'cases.cases.write': {
    app: 'console',
    label: 'Take in referrals and work on the cases you are on',
    scopes: ['reachable', 'tenant'],
  },
  'cases.cases.allocate': {
    app: 'console',
    label: 'Decide referrals, say who is on a case, reopen, copy and erase cases you are on',
    scopes: ['reachable'],
  },
  'cases.records.restrict': {
    app: 'console',
    label: 'Restrict a case you are on, or ask whether someone has a restricted one',
    // `tenant` is for the question alone, which answers with no more than a reference.
    scopes: ['reachable', 'tenant'],
    stepUp: true,
  },
  'cases.figures.read': {
    app: 'console',
    label: 'See totals for every service, without opening a case',
    scopes: ['tenant'],
  },
  'cases.settings.manage': {
    app: 'console',
    label: 'Set up services, assessments and lists for cases',
    scopes: ['tenant'],
  },
} as const satisfies Record<
  `${ModuleId}.${string}.${string}`,
  {
    app: App;
    label: string;
    scopes: readonly ScopeRule[];
    stepUp?: true;
    client?: true | { readonly with: `${ModuleId}.${string}.read` };
  }
>;

export type Permission = keyof typeof permissions;

export const permissionSchema = z.enum(Object.keys(permissions) as [Permission, ...Permission[]]);

/**
 * The permissions that award, reject, release, pay, decide or change access
 * (architecture rule 9, ADR 0044). None is ever given to an API client, and
 * no route under one is ever wrapped by an agent tool (ADR 0048). A
 * permission that does any of these joins the list in the change that adds
 * it; access.test.ts fails if one is marked `client`.
 */
export const decidingPermissions = [
  'grants.decisions.record',
  'grants.decisions.release',
  'grants.variations.approve',
  'grants.variations.exceed',
  'grants.programmes.approve',
  'grants.stage_moves.approve',
  'platform.approvals.decide',
  'platform.members.manage',
  'platform.teams.manage',
  'platform.erasure.request',
  'privacy.requests.erase',
  'platform.break_glass.use',
  'assure.screening.decide',
  'connect.clients.manage',
  // Making a change an agent proposed: only ever a person (ADR 0082).
  'connect.proposals.decide',
  // Letting a person into the trustees' pages of the portal.
  'governance.trustees.manage',
  // Paying: approving the account money goes to, approving a run and releasing its file.
  'finance.bank_details.approve',
  'finance.payment_runs.approve',
  'finance.payment_runs.release',
  'finance.write_offs.approve',
  // Where the organisation's accounting records go, and with whose credentials.
  'finance.accounts.manage',
  // Where people's addresses go, and with whose key.
  'engage.service.manage',
  'funds.moves.approve',
  // Taking someone on, turning them away and ending their volunteering are all moves between stages.
  'volunteers.records.manage',
  'volunteers.expenses.approve',
  // Taking a candidate further, turning them down and offering them the job are all under one permission.
  'people.vacancies.approve',
  'people.candidates.manage',
  'membership.applications.decide',
  // Saying whether a member's record meets a review is under the permission that draws it.
  'membership.development.manage',
  // Who may open a person's case, and whether their referral is taken.
  'cases.cases.allocate',
  'cases.records.restrict',
  // Spending: which supplier the organisation buys from, and for how much.
  'dca.purchases.approve',
  // Tax claimed from HMRC in the organisation's name.
  'fundraising.claims.manage',
] as const satisfies readonly Permission[];

/** Whether a permission is in the rule-9 set, so that nothing outside the product may hold or use it. */
export function decides(permission: Permission): boolean {
  return (decidingPermissions as readonly Permission[]).includes(permission);
}

/** Whether a permission is one people may see and give: its tool is finished (modules.ts). */
export function offeredPermission(permission: Permission): boolean {
  return moduleReady(permission.split('.', 1)[0] as ModuleId);
}

/**
 * The permissions an API client may be given, in catalogue order: those their
 * entry marks `client`, in the tools that are finished.
 */
export const clientPermissions = (Object.keys(permissions) as Permission[]).filter(
  (id) => 'client' in permissions[id] && offeredPermission(id),
);

/**
 * The permission to read that an API client needs beside one to change
 * records (ADR 0066), or null for a permission that only reads or that no
 * client may hold.
 */
export function clientReadFor(permission: Permission): Permission | null {
  const entry = permissions[permission];
  return 'client' in entry && entry.client !== true ? entry.client.with : null;
}

/** The client permissions that create or change records, in catalogue order. */
export const clientChangePermissions = clientPermissions.filter((id) => clientReadFor(id) !== null);

/** The client permissions that only read, in catalogue order. */
export const clientReadPermissions = clientPermissions.filter((id) => clientReadFor(id) === null);

/**
 * Whether an API client may hold a permission (ADR 0044): its entry is
 * marked, and, whatever the mark says, it is a console permission that
 * neither needs step-up nor is in the rule-9 set, in a finished tool.
 */
export function clientGrantable(permission: Permission): boolean {
  // Read as a plain entry: the marked entries are all console ones today, which the rule must not rely on.
  const entry: { readonly app: string } = permissions[permission];
  return (
    'client' in entry &&
    entry.app === 'console' &&
    !('stepUp' in entry) &&
    !decides(permission) &&
    offeredPermission(permission)
  );
}
