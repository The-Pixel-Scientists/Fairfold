// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Composes the modules (ADR 0016): each module's routes, matched with their
// contracts, its scope rule resolvers, and any platform dependency the module
// declares. A module never imports from this app; the platform reaches it
// only through its server entry point.

import { offlineDatabase } from '@pixel-scientists/db';
import type { JobSender } from '@pixel-scientists/db/jobs';
import { projectFrameworks } from '@pixel-scientists/dca/server';
import { readCalendar } from '@pixel-scientists/domain/calendar';
import { permissionsFor } from '@pixel-scientists/domain/platform';
import type { FieldProblem, Permission } from '@pixel-scientists/domain/platform';
import { downloadJobFile } from '@pixel-scientists/domain/files';
import {
  exportAuditEvents,
  listAuditEvents,
  readAuditExport,
  searchAuditEvents,
} from '@pixel-scientists/domain/platform/audit-log';
import {
  readSubjectAccessDocument,
  readSubjectAccessRequest,
  requestSubjectAccess,
} from '@pixel-scientists/domain/platform/subject-access';
import { findParty, searchTerm } from '@pixel-scientists/domain/platform/search';
import { getWarehouseSnapshot } from '@pixel-scientists/domain/warehouse';
import {
  adjustmentRoutes,
  applicationRoutes,
  assessmentRoutes,
  assistedRoutes,
  assignReviewersAutomatically,
  getScorePatterns,
  attachmentRoutes,
  attachmentUploads,
  colleagueRoutes,
  fellowshipRoutes,
  decisionRoutes,
  exportJobRoutes,
  exportRoutes,
  FORM_DEFINITION_MAX_BYTES,
  formRoutes,
  messageRoutes,
  monitoringRoutes,
  financeRoutes,
  lifecycleRoutes,
  submissionFieldRoutes,
  flowRoutes,
  reportRoutes,
  awardRoutes,
  termsRoutes,
  noteRoutes,
  ratingRoutes,
  riskRoutes,
  applicantReferenceRoutes as referenceRoutes,
  auditSampleRoutes,
  partnerRoutes,
  programmeAreaRoutes,
  programmeTermsRoutes,
  programmeCaseRoutes,
  roundEntryRoutes,
  documentRoutes,
  historicFileUploads,
  historyRoutes,
  HISTORY_PAGE_BYTES,
  grantsTaskRoutes,
  PROGRAMME_FILE_MAX_BYTES,
  programmeFileRoutes,
  programmeRoutes,
  reminderRoutes,
  reviewRoutes,
  savedViewRoutes,
  spreadRoutes,
  submissionRoutes,
  revisionRoutes,
  templateRoutes,
  triageRoutes,
  variationRequestRoutes,
  voteRoutes,
} from '@pixel-scientists/grants/contracts';
import {
  auditResultChange,
  documentHostsChange,
  emailTemplatesChange,
  reviewKindChange,
  reviewScoresChange,
  voteOrderChange,
  roundPartChange,
  applicationTasksAbout,
  boardPackRequestHandlers,
  csvExportHandlers,
  grantsErasure,
  attachmentTarget,
  grantsHandlers,
  historyImports,
  historicTarget,
  grantsRepoint,
  grantsResolvers,
  grantsSubjectData,
  programmeExists,
  programmeTitles,
  grantLabels,
  replayBoardPack,
  reportTitles,
  sentReports,
  ownGrant,
  submissionProgramme,
  triageProposals,
  colleagueChange,
  ownApplicationChange,
  reportDraftChange,
  reportDueDateChange,
  submissionChange,
  submissionFieldsChange,
} from '@pixel-scientists/grants/server';
import {
  delegatedActions,
  governanceRoutes,
  meetingEntry,
  type DelegatedAction,
  type TrusteeMeetingRow,
} from '@pixel-scientists/governance/contracts';
import {
  boardNames,
  delegationFor,
  governanceErasure,
  governanceHandlers,
  governanceRepoint,
  governanceSubjectData,
  governanceWarehouse,
  incidentTasks,
  meetingTasks,
  riskTasks,
} from '@pixel-scientists/governance/server';
import { impactRoutes } from '@pixel-scientists/impact/contracts';
import { impactHandlers, impactWarehouse } from '@pixel-scientists/impact/server';
import {
  partyChangeRoutes,
  partyContactStopRoutes,
  partyRecordRoutes,
  partyRoutes,
} from '@pixel-scientists/party/contracts';
import {
  organisationNames,
  partyErasure,
  partyHandlers,
  partyLastChanges,
  partyProposals,
  partyRecordHandlers,
  changeRequestHandlers,
  partyRepoint,
  partyResolvers,
  partySubjectData,
  partyPersonalData,
  partyWarehouse,
  peopleByIds,
} from '@pixel-scientists/party/server';
import { openRightsRequests, recordErasureElsewhere } from '@pixel-scientists/privacy/server';

import type { SubjectRules } from './audit/writer.ts';
import { meetingPackHandler } from './modules/governance-pack.ts';
import type { ModuleSettings, Secret } from './config.ts';
import type { MemberContext } from './context.ts';
import type { PublicTenants, TenantTransaction } from './database.ts';
import { queueReleaseEmail } from './decision-emails.ts';
import { readForConversation } from './email/inbound/dropped.ts';
import { queueVoteLinks } from './vote-emails.ts';
import { applicantReferencePublicRoutes } from './public/applicant-references.ts';
import { votePublicRoutes } from './public/votes.ts';
import { publishGrantsEvent } from './grant-events.ts';
import { queueMessageNotification } from './message-notifications.ts';
import { inboxRoutes, type DelegatedAuthority } from './platform/approvals/index.ts';
import {
  listAuditEventsHandler,
  readAuditExportHandler,
  recordHistory,
  replayAuditExportRequest,
  requestAuditExportHandler,
  searchAuditEventsHandler,
} from './platform/audit-log/index.ts';
import {
  readSubjectAccessDocumentHandler,
  readSubjectAccessRequestHandler,
  replaySubjectAccessRequest,
  requestSubjectAccessHandler,
} from './platform/subject-access/index.ts';
import { importRouteList } from './platform/imports/index.ts';
import { teamsRoutes } from './platform/teams/index.ts';
import { insertConfigVersion, readConfigHistory } from './platform/config-versions.ts';
import { documentsErasure } from './platform/documents/erasure.ts';
import { documentsSubjectData } from './platform/documents/subject-data.ts';
import { breakGlassRouteList, reasonSeal } from './platform/break-glass/index.ts';
import { erasureRoutes, heldBy } from './platform/erasure/index.ts';
import {
  downloadJobFileHandler,
  type FileService,
  type JobFiles,
  type JobCopies,
  type JobOutputs,
  type PublicFiles,
  uploadRoutes,
} from './platform/files/index.ts';
import { membersWith } from './platform/members.ts';
import { notesPlatform } from './platform/notes/index.ts';
import { calendarFeed } from './calendar/feed.ts';
import { auditFor } from './context.ts';
import { recordTaskRouteList, taskRoutes, tasksPlatform } from './platform/tasks/index.ts';
import { retentionRoutes } from './platform/retention/index.ts';
import { findPartyHandler, searchHandler } from './platform/search/index.ts';
import { addCustomFields } from './platform/settings/fields.ts';
import { settingsRoutes } from './platform/settings/index.ts';
import { settingsTables } from './platform/settings/tables.ts';
import { tenantWording } from './platform/settings/wording.ts';
import { ssoAdminRoutes, type SsoAuth } from './platform/sso/index.ts';
import { teamRoutes, type TeamAuth } from './platform/team/index.ts';
import { listOwnRoles } from './platform/team/own-roles.ts';
import { funderRoles } from './platform/team/roles.ts';
import { listTeamNames } from './platform/teams/read.ts';
import { listRoutes } from './platform/lists/index.ts';
import { questionBankRoutes } from './platform/questions/index.ts';
import { currencyRoutes } from './platform/currencies.ts';
import { daysOffRoutes } from './platform/days-off.ts';
import { warehouseSnapshotHandler } from './platform/warehouse/index.ts';
import { warehousePersonalRouteList } from './platform/warehouse/personal.ts';
import { warehouseFeedRouteList } from './platform/warehouse/feeds/routes.ts';
import { feedKeys } from './platform/warehouse/feeds/seal.ts';
import { warehouseSourceRouteList } from './platform/warehouse/sources/routes.ts';
import { assureComposition } from './modules/assure.ts';
import { financeComposition } from './modules/finance.ts';
import { finderComposition } from './modules/finder.ts';
import {
  governancePlatform,
  governanceResolvers,
  reviewerInterests,
} from './modules/governance-platform.ts';
import { governanceJobs } from './modules/governance-emails.ts';
import { programmeBoardDecisions } from './modules/grants-board-decisions.ts';
import { indicatorsHere, takeReportFigures, visitFollowUps } from './modules/grants-outcomes.ts';
import { caseServiceNames, caseworkCounts } from './modules/impact-cases.ts';
import { formAnswers, formTitles } from './modules/impact-forms.ts';
import { grantsPayments } from './modules/grants-payments.ts';
import { grantsWarehouseWithPayments } from './modules/grants-warehouse.ts';
import { casesComposition } from './modules/cases.ts';
import { connectComposition } from './modules/connect.ts';
import { consentComposition, stopHasher } from './modules/consent.ts';
import { crmComposition } from './modules/crm.ts';
import { dcaComposition } from './modules/dca.ts';
import { engageComposition } from './modules/engage.ts';
import { fieldComposition } from './modules/field.ts';
import { formsComposition } from './modules/forms.ts';
import { fundraisingComposition } from './modules/fundraising.ts';
import { refereeLinks } from './modules/referee-links.ts';
import { fundsComposition } from './modules/funds.ts';
import { insightComposition } from './modules/insight.ts';
import { atlasComposition } from './modules/atlas.ts';
import { passportComposition } from './modules/passport.ts';
import {
  partOf,
  policyDraftChange,
  grantDatesChange,
  programmeAreaChange,
  programmeTermsChange,
  programmeCaseChange,
  decisionChange,
  reminderSettingChange,
  rubricChange,
  settingsChange,
} from './modules/last-changes.ts';
import { privacyComposition } from './modules/privacy.ts';
import { membershipComposition } from './modules/membership.ts';
import { peopleComposition } from './modules/people.ts';
import { volunteersComposition } from './modules/volunteers.ts';
import type {
  AgentEndpoint,
  AgentPlatform,
  Mail,
  ModuleComposition,
  ModuleDatabase,
  ModuleDependencies,
  ModuleFactory,
  Outbound,
  PlatformHelpers,
} from './modules/types.ts';
import { boardPackTemplates, queueBoardPack } from './board-packs.ts';
import { queueCsvExport } from './csv-exports.ts';
import { pinnedFetch } from './outbound/pinned.ts';
import type { ScopeResolvers } from './policy/index.ts';
import { reachResolvers } from './policy/reach.ts';
import { alsoNeeds } from './policy/also-needs.ts';
import { ApiError } from './problems.ts';
import { publicRoutes } from './public/index.ts';
import type { PublicLog } from './public/tenants.ts';
import { route, type Route } from './routes/register.ts';
import { changeOf } from './routes/stale.ts';
import type { ModuleJob } from './worker/registry.ts';

export type { Mail } from './modules/types.ts';

/** What the platform reads from a module's server entry point besides its routes. */
export interface ModuleServer {
  readonly jobs?: readonly ModuleJob[];
}

/**
 * The jobs of every registered module server, whether or not a tenant has the
 * module on: each handler checks its module inside the tenant transaction. A
 * queue two modules both define stops start-up.
 */
export function collectModuleJobs(servers: readonly ModuleServer[]): readonly ModuleJob[] {
  const jobs = servers.flatMap((server) => server.jobs ?? []);
  const names = new Set<string>();
  for (const { queue } of jobs) {
    if (names.has(queue.name)) throw new Error(`The queue ${queue.name} is defined twice.`);
    names.add(queue.name);
  }
  return jobs;
}

export interface ComposedModules {
  readonly routes: readonly Route[];
  readonly resolvers: ScopeResolvers;
  /** The modules' rules for the party an audit event is about, for the audit writer. */
  readonly subjectRules: SubjectRules;
  /** What the agent endpoint is served from (ADR 0056). */
  readonly agents: AgentEndpoint | undefined;
}

/** Room for a definition at its limit, written with spaces, in a request; the contract's schema checks the size itself. */
const FORM_BODY_LIMIT_BYTES = 2 * FORM_DEFINITION_MAX_BYTES;

/** A record the caller may not reach reads exactly as a missing one does. */
const notFound = (): Error => new ApiError(404, undefined, { reason: 'not_found' });
const missing = (): never => {
  throw notFound();
};

/** A request the caller can fix or retry, in words that show nothing they sent. */
const refuse = (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]): Error =>
  new ApiError(status, detail, { errors, reason: 'refused' });

/** The id a replay reads by; a route whose first answer had none has nothing to replay. */
const created = (id: string | null): string => id ?? missing();

/** A member's own action refused, with no reason beyond the status. */
const forbidden = (): Error => new ApiError(403, undefined, { reason: 'not_allowed' });

/** Writing to an applicant shows the application they wrote about, so it takes reading it too. */
const readsToo = <H extends (args: never) => Promise<unknown>>(handler: H): H =>
  alsoNeeds('grants.applications.read', handler);

/** More test emails than a member may send in an hour. */
const slowDown = (retryAfterSeconds: number): Error =>
  new ApiError(429, undefined, {
    reason: 'test_send_limit',
    headers: { 'Retry-After': String(retryAfterSeconds) },
  });

/** Today's date, `YYYY-MM-DD`, in the time zone of the transaction's tenant. */
const tenantToday = async (tx: TenantTransaction): Promise<string> => {
  const { timezone } = await settingsTables(tx)
    .selectFrom('app.tenant')
    .select('timezone')
    .where((eb) => eb('id', '=', eb.fn<string>('app.current_tenant_id', [])))
    .executeTakeFirstOrThrow();
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
};

/** The permission each delegated approval asks of whoever decides it, as its own workflow says. */
const delegatedPermissions = {
  award: 'grants.decisions.release',
  payment: 'finance.payment_runs.approve',
  payment_details: 'finance.bank_details.approve',
  variation: 'grants.variations.approve',
} as const satisfies Record<DelegatedAction, Permission>;

/** What each role may approve, for Governance to say so beside a rule. */
async function approvesByRole(tx: TenantTransaction, roles: readonly string[]) {
  const funder = await funderRoles(tx);
  return new Map(
    roles.map((role) => {
      const held = new Set(permissionsFor([role], 'console', funder));
      return [role, delegatedActions.filter((name) => held.has(delegatedPermissions[name]))];
    }),
  );
}

/**
 * Governance's delegated authority, as the platform's approvals ask it
 * (#329): the rules in force that cover an amount, and boards' names.
 */
export const delegatedAuthority: DelegatedAuthority = {
  async answer(tx, action, amountMinor) {
    const answer = await delegationFor(
      { teams: listTeamNames, ownRoles: listOwnRoles, today: tenantToday },
      tx,
      action,
      amountMinor,
    );
    return answer.source === 'default'
      ? { source: 'default' }
      : {
          source: 'rules',
          rules: answer.rules.map(({ id, approvers, ceilingMinor, holderKind, holder }) => ({
            id,
            approvers,
            ceilingMinor,
            holderKind,
            holder,
          })),
        };
  },
  boardNames,
};

/**
 * The tenant's time zone, for the jobs and handlers that write times in it. The worker may read
 * the zone but not the id, and row-level security already leaves the caller one tenant's row.
 */
export const tenantTimeZone = async (tx: TenantTransaction): Promise<string> =>
  (await settingsTables(tx).selectFrom('app.tenant').select('timezone').executeTakeFirstOrThrow())
    .timezone;

const tenantDefaultStages = async (tx: TenantTransaction, tenant: string): Promise<string[]> =>
  (await tenantWording(tx, tenant)).defaultStages;

/** For callers that send no email: every send fails with a code, and nothing leaves the process. */
const noMail: Mail = {
  sender: { send: () => Promise.resolve({ sent: false, code: 'connection_failed' }) },
  portalOrigin: 'https://portal.invalid',
};

/** For callers that send no jobs: sending one fails, and nothing is queued. */
const noJobs = {} as JobSender;

/** For callers with no auth module: the team routes fail, and nothing is invited or signed out. */
const missingAuth = (): Promise<never> =>
  Promise.reject(new Error('The API was built without the auth module.'));
const noAuth: TeamAuth = {
  createInvitation: missingAuth,
  revokeSessionsForMembership: missingAuth,
};
const noSso: SsoAuth = {
  sso: {
    list: missingAuth,
    read: missingAuth,
    readMetadata: () => {
      throw new Error('The API was built without the auth module.');
    },
    add: missingAuth,
    change: missingAuth,
    // There are no providers to have changed.
    lastChange: () => Promise.resolve(null),
    remove: missingAuth,
    addDomain: missingAuth,
    verifyDomain: missingAuth,
    removeDomain: missingAuth,
    domainRecord: missingAuth,
  },
};

/** For callers with no database or file service: using one fails, and nothing is read or stored. */
const noDatabase: ModuleDatabase = {
  inTenant: () => Promise.reject(new Error('This process was built without the database.')),
  pool: offlineDatabase('This process was built without the database.'),
  requestLimits: {} as ModuleDatabase['requestLimits'],
};
const noFiles: FileService = () => {
  throw new Error('This process was built without the file service.');
};
const noPublicFiles: PublicFiles = {
  read: () => Promise.reject(new Error('This process was built without the file service.')),
};
const noJobFiles: JobFiles = {
  open: () => Promise.reject(new Error('This process was built without the job file reader.')),
};
const noJobOutputs: JobOutputs = {
  store: () => Promise.reject(new Error('This process was built without the job output store.')),
};

const noJobCopies: JobCopies = {
  keep: () => Promise.reject(new Error('This process was built without the job copy store.')),
};

/** For callers with no module settings: every feature that needs one stays off. */
const noSettings: ModuleSettings = {
  crm: undefined,
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
};

/** For callers with no auth module: no token is given to an agent, and none works. */
const noAgents: AgentPlatform = {
  consoleBase: 'https://console.invalid',
  accessLostSince: missingAuth,
};

/** Outbound requests, through the dispatcher that `outbound/install.ts` sets. */
const outbound: Outbound = {
  fetch: (input, init) => globalThis.fetch(input, init),
  pinned: pinnedFetch,
};

const platform: PlatformHelpers = {
  notFound,
  missing,
  refuse,
  forbidden,
  slowDown,
  created,
  tenantTimeZone,
  recordConfig: insertConfigVersion,
  configHistory: readConfigHistory,
  membersWith,
  notes: notesPlatform,
  tasks: tasksPlatform,
};

/** What a process has to give the modules; what it leaves out fails when a module uses it. */
export interface ModuleInputs {
  publicTenants?: PublicTenants;
  database?: ModuleDatabase;
  /** The job sender, for the jobs a request queues (ADR 0009). */
  jobs?: JobSender;
  files?: FileService;
  /** A picture on a public page: the API's only. */
  publicFiles?: PublicFiles;
  /** A clean file's bytes for a job: the worker's only. */
  jobFiles?: JobFiles;
  jobOutputs?: JobOutputs;
  jobCopies?: JobCopies;
  mail?: Mail;
  /** The embed host's origin, where one is configured (ADR 0035). */
  embedOrigin?: string | undefined;
  /** The auth module, for the team and single sign-on routes and to end an erased person's sign-ins. */
  auth?: TeamAuth & Partial<SsoAuth>;
  /** Whether funders may use their own CSS on the portal (ADR 0046). Left out, they may. */
  portalCss?: boolean | undefined;
  /** Whether this is a hosted demo (ADR 0051). Left out, it is not. */
  demo?: boolean | undefined;
  settings?: ModuleSettings;
  /** The key the voting page's limits are counted under. Without one, a process makes its own. */
  limitKey?: Secret;
  log?: PublicLog;
  /** The console's address and the auth module's account check, for agent access (ADR 0056). */
  agents?: AgentPlatform;
}

export function moduleDependencies(inputs: ModuleInputs): ModuleDependencies {
  return {
    database: inputs.database ?? noDatabase,
    publicTenants: inputs.publicTenants ?? ({} as PublicTenants),
    jobs: inputs.jobs ?? noJobs,
    files: inputs.files ?? noFiles,
    publicFiles: inputs.publicFiles ?? noPublicFiles,
    jobFiles: inputs.jobFiles ?? noJobFiles,
    jobOutputs: inputs.jobOutputs ?? noJobOutputs,
    jobCopies: inputs.jobCopies ?? noJobCopies,
    mail: inputs.mail ?? noMail,
    embedOrigin: inputs.embedOrigin ?? null,
    auth: inputs.auth ?? noAuth,
    portalCss: inputs.portalCss ?? true,
    demo: inputs.demo ?? false,
    outbound,
    settings: inputs.settings ?? noSettings,
    platform,
    log: inputs.log,
    repoints: () => [],
    erasure: () => [],
    fieldSources: () => [],
    routes: () => [],
    agents: inputs.agents ?? noAgents,
  };
}

/** The modules after grants, each composed from a file of its own. */
export const moduleCompositions: readonly ModuleFactory[] = [
  crmComposition,
  assureComposition,
  formsComposition,
  privacyComposition,
  insightComposition,
  consentComposition,
  financeComposition,
  engageComposition,
  connectComposition,
  fundsComposition,
  volunteersComposition,
  fieldComposition,
  passportComposition,
  peopleComposition,
  membershipComposition,
  casesComposition,
  atlasComposition,
  finderComposition,
  dcaComposition,
  fundraisingComposition,
  governanceJobs,
];

/** What party, grants, the platform's documents and governance contribute (their re-points included), in the order the erasure runs them, with impact's and governance's warehouse tables. */
const builtIn: ModuleComposition = {
  resolvers: { ...partyResolvers, ...grantsResolvers, ...governanceResolvers },
  erasure: [partyErasure, grantsErasure, documentsErasure, governanceErasure],
  warehouse: [partyWarehouse, grantsWarehouseWithPayments, impactWarehouse, governanceWarehouse],
  subjectData: [partySubjectData, grantsSubjectData, documentsSubjectData, governanceSubjectData],
  repoints: [partyRepoint, grantsRepoint, governanceRepoint],
  taskOwners: [
    { kind: 'application', permission: 'grants.applications.read', about: applicationTasksAbout },
    meetingTasks,
    riskTasks,
    incidentTasks,
  ],
  imports: [historyImports],
};

function uniqueBy<T>(items: readonly T[], name: (item: T) => string, what: string): readonly T[] {
  const seen = new Set<string>();
  for (const item of items) {
    const key = name(item);
    if (seen.has(key)) throw new Error(`The ${what} ${key} is defined twice.`);
    seen.add(key);
  }
  return items;
}

const routeName = ({ contract }: Route): string => `${contract.method} ${contract.path}`;

/** The lists the platform reads from the compositions. */
type Composed = Required<Omit<ModuleComposition, 'agents'>> & Pick<ModuleComposition, 'agents'>;

/**
 * Every list of the compositions, with a route, queue, resolver, audit rule
 * or module entry defined twice refused by name.
 */
export function mergeCompositions(
  compositions: readonly ModuleComposition[],
  first: ModuleComposition = builtIn,
): Composed {
  const all = [first, ...compositions];
  const restricted = uniqueBy(
    all.flatMap(({ restricted: found = [] }) => found),
    ({ descriptor }) => descriptor.record,
    'restricted record',
  );
  const resolvers = [
    ...all.flatMap(({ resolvers: found = {} }) => Object.entries(found)),
    ...Object.entries(reachResolvers(restricted.map(({ descriptor }) => descriptor))),
  ];
  const rules = all.flatMap(({ subjectRules: found = {} }) => Object.entries(found));
  const byModule = <T extends { readonly module: string }>(items: readonly T[], what: string) =>
    uniqueBy(items, ({ module }) => module, what);
  return {
    routes: uniqueBy(
      all.flatMap(({ routes = [] }) => routes),
      routeName,
      'route',
    ),
    resolvers: Object.fromEntries(uniqueBy(resolvers, ([rule]) => rule, 'scope rule')),
    jobs: collectModuleJobs(all),
    erasure: byModule(
      all.flatMap(({ erasure = [] }) => erasure),
      'erasure contribution of',
    ),
    holds: all.flatMap(({ holds = [] }) => holds),
    warehouse: byModule(
      all.flatMap(({ warehouse = [] }) => warehouse),
      'warehouse contribution of',
    ),
    subjectData: byModule(
      all.flatMap(({ subjectData = [] }) => subjectData),
      'subject data contribution of',
    ),
    repoints: byModule(
      all.flatMap(({ repoints = [] }) => repoints),
      'party re-point of',
    ),
    subjectRules: Object.fromEntries(
      uniqueBy(rules, ([action]) => action, 'audit subject rule for'),
    ),
    agents: all.find(({ agents }) => agents !== undefined)?.agents,
    taskOwners: uniqueBy(
      all.flatMap(({ taskOwners = [] }) => taskOwners),
      ({ kind }) => kind,
      'task owner',
    ),
    imports: byModule(
      all.flatMap(({ imports = [] }) => imports),
      'imports of',
    ),
    fieldSources: uniqueBy(
      all.flatMap(({ fieldSources = [] }) => fieldSources),
      ({ kind }) => kind,
      'Field App record kind',
    ),
    openToAll: byModule(
      all.flatMap(({ openToAll = [] }) => openToAll),
      'public page of',
    ),
    calendars: all.flatMap(({ calendars = [] }) => calendars),
    restricted,
  };
}

/** Every module's contributions for a process, whether or not a tenant has the module on. */
export const composedFor = (
  inputs: ModuleInputs,
  factories: readonly ModuleFactory[] = moduleCompositions,
  /** Every route of the process, where it serves more than the compositions'. */
  routes?: () => readonly Route[],
): Composed => {
  const deps = {
    ...moduleDependencies(inputs),
    repoints: () => composed.repoints,
    erasure: () => composed.erasure,
    fieldSources: () => composed.fieldSources,
    routes: routes ?? (() => composed.routes),
  };
  const composed: Composed = mergeCompositions(factories.map((factory) => factory(deps)));
  return composed;
};

/** Every module's erasure contribution; the erasure job calls them all, whether or not a tenant has the module on. */
export const erasureContributions = (inputs: ModuleInputs = {}) => composedFor(inputs).erasure;

/** Every module's subject data contribution; the subject access walk reads them all, whether or not a tenant has the module on. */
export const subjectDataContributions = (inputs: ModuleInputs = {}) =>
  composedFor(inputs).subjectData;

export function composeModules(
  inputs: ModuleInputs & { publicTenants: PublicTenants },
  factories: readonly ModuleFactory[] = moduleCompositions,
): ComposedModules {
  const deps = moduleDependencies(inputs);
  const composed = composedFor(inputs, factories, () => modules.routes);
  const party = partyHandlers({ notFound, refuse });
  const records = partyRecordHandlers({
    notFound,
    refuse,
    hashAddress: stopHasher(deps),
  });
  const partyChanges = partyProposals({ notFound });
  const triageChanges = triageProposals({ notFound });
  const changes = changeRequestHandlers({ notFound, refuse });
  const grants = grantsHandlers({
    notFound,
    refuse,
    forbidden,
    slowDown,
    tenantTimeZone,
    tenantDefaultStages,
    tenantWords: async (tx: TenantTransaction, tenant: string) =>
      (await tenantWording(tx, tenant)).wording,
    recordConfig: insertConfigVersion,
    configHistory: readConfigHistory,
    membersWith,
    boardDecisions: programmeBoardDecisions,
    reviewerInterests: reviewerInterests(tenantToday),
    queueEmail: queueReleaseEmail(deps.jobs),
    queueNotification: queueMessageNotification(deps.jobs),
    repliesByEmail: deps.settings.mailLog !== undefined,
    // The context is the request's own, as the settings route gets it.
    readDroppedEmail: (tx, context, bytes) =>
      readForConversation(tx, (context as unknown as MemberContext).files, bytes),
    queueVoteLinks: queueVoteLinks(deps.jobs),
    notes: notesPlatform,
    tasks: tasksPlatform,
    publish: publishGrantsEvent(deps.jobs),
    payments: grantsPayments,
    takeReportFigures,
    indicatorsHere,
    visitFollowUps,
    // The context is the request's own, as the settings route gets it.
    referees: refereeLinks(deps.mail, 'applicantReference', 'applicant-reference'),
    addCustomFields: (tx, context, fields) =>
      addCustomFields(tx, context as Parameters<typeof addCustomFields>[1], fields),
    ...deps.mail,
    consoleBase: deps.agents.consoleBase,
  });
  const impact = impactHandlers({
    notFound,
    refuse,
    programmeExists,
    programmeTitles,
    submissionProgramme,
    ownGrant,
    grantLabels,
    sentReports,
    reportTitles,
    projects: projectFrameworks,
    formAnswers,
    formTitles,
    caseworkCounts,
    caseServiceNames,
    today: tenantToday,
  });
  const governance = governanceHandlers({
    notFound,
    refuse,
    teams: listTeamNames,
    ownRoles: listOwnRoles,
    approvesByRole,
    people: peopleByIds,
    organisations: organisationNames,
    today: tenantToday,
    ...governancePlatform(deps.mail, deps.jobs),
  });
  const csvExports = csvExportHandlers({
    notFound,
    refuse,
    forbidden,
    queueCsvExport: queueCsvExport(deps.jobs),
  });
  const boardPack = {
    notFound,
    forbidden,
    tenantTimeZone,
    boardPackTemplates,
    queueBoardPack: queueBoardPack(deps.jobs),
  };
  const boardPacks = boardPackRequestHandlers(boardPack);
  const modules: ComposedModules = {
    routes: [
      route(listAuditEvents, listAuditEventsHandler),
      route(searchAuditEvents, searchAuditEventsHandler),
      route(exportAuditEvents, requestAuditExportHandler(deps.jobs), {
        replay: replayAuditExportRequest,
      }),
      route(readAuditExport, readAuditExportHandler),
      route(requestSubjectAccess, requestSubjectAccessHandler(deps.jobs), {
        replay: replaySubjectAccessRequest,
      }),
      route(readSubjectAccessRequest, readSubjectAccessRequestHandler),
      route(downloadJobFile, downloadJobFileHandler),
      route(readSubjectAccessDocument, readSubjectAccessDocumentHandler),
      route(searchTerm, searchHandler()),
      route(findParty, findPartyHandler),
      ...inboxRoutes,
      ...teamRoutes(inputs.auth ?? noAuth),
      ...ssoAdminRoutes(inputs.auth?.sso === undefined ? noSso : { sso: inputs.auth.sso }),
      ...teamsRoutes(),
      ...breakGlassRouteList({
        jobs: deps.jobs,
        records: () => composed.restricted,
        seal:
          deps.settings.connect === undefined
            ? undefined
            : reasonSeal(deps.settings.connect.secret),
      }),
      ...taskRoutes(composed.taskOwners),
      ...importRouteList(composed.imports),
      ...settingsRoutes({
        servesEmbeds: deps.embedOrigin !== null,
        portalCss: deps.portalCss,
        portalOrigin: deps.mail.portalOrigin,
      }),
      ...retentionRoutes,
      ...erasureRoutes(deps.jobs, heldBy(composed.holds), deps.auth, () => composed.erasure, {
        open: openRightsRequests,
        erased: recordErasureElsewhere,
      }),
      route(
        getWarehouseSnapshot,
        warehouseSnapshotHandler({
          contributions: composed.warehouse,
          personal: partyPersonalData,
        }),
      ),
      ...warehouseFeedRouteList({
        jobs: deps.jobs,
        keys:
          deps.settings.warehouse?.secret === undefined
            ? undefined
            : feedKeys(deps.settings.warehouse.secret),
        hostingIdentity: deps.settings.warehouse?.hostingIdentity ?? false,
        privateNetwork: deps.settings.warehouse?.privateNetwork ?? false,
      }),
      ...warehouseSourceRouteList({ jobs: deps.jobs }),
      ...warehousePersonalRouteList({ jobs: deps.jobs }),
      ...listRoutes,
      ...questionBankRoutes,
      ...currencyRoutes,
      ...daysOffRoutes,
      ...publicRoutes(
        inputs.publicTenants,
        inputs.log,
        composed.openToAll,
        deps.portalCss,
        inputs.demo,
      ),
      route(partyRoutes.getProfile, party.getProfile),
      route(partyRoutes.updateProfile, party.updateProfile, {
        lastChange: partyLastChanges.profile,
      }),
      route(partyRoutes.recordConsent, party.recordConsent, {
        // A consent has no id: replay answers the person's current consent for the same purpose and channel.
        replay: async ({ tx, context, input }) => {
          const { consents } = await party.getProfile({ tx, context, input: {} });
          const kind = (c: { purpose: string; channel: string }) => `${c.purpose}:${c.channel}`;
          return consents.find((c) => kind(c) === kind(input.body)) ?? missing();
        },
      }),
      route(partyRoutes.listMyOrganisations, party.listMyOrganisations),
      route(partyRoutes.createOrganisation, party.createOrganisation, {
        // The create route's scope always passes, so apply the read route's: a caller who is no
        // longer a current contact reads 404, as the GET would.
        replay: async ({ tx, context, id }) => {
          const params = { organisationId: created(id) };
          const allowed = await partyResolvers.own_organisation({
            tx,
            userId: context.session.userId,
            input: { params },
          });
          return allowed ? party.getMyOrganisation({ tx, context, input: { params } }) : missing();
        },
      }),
      route(partyRoutes.getMyOrganisation, party.getMyOrganisation),
      route(partyRoutes.updateMyOrganisation, party.updateMyOrganisation, {
        lastChange: partyLastChanges.myOrganisation,
      }),
      route(partyRoutes.listOrganisations, party.listOrganisations),
      route(partyRoutes.getOrganisation, party.getOrganisation),
      route(partyRoutes.getPerson, party.getPerson),
      route(partyRoutes.listSamePersonRecords, party.listSamePersonRecords),
      route(partyRoutes.getOrganisationFields, records.getOrganisationFields),
      route(partyRoutes.getPersonFields, records.getPersonFields),
      // An API client's change of a record is replayed from the record as it reads now (ADR 0066).
      route(partyRecordRoutes.updateOrganisation, records.updateOrganisation, {
        replay: records.replayOrganisation,
        proposal: partyChanges.organisation,
        ...changeOf('party.organisation', 'organisationId'),
      }),
      route(partyRecordRoutes.updatePerson, records.updatePerson, {
        replay: records.replayPerson,
        proposal: partyChanges.person,
        ...changeOf('party.person', 'personId'),
      }),
      route(partyRecordRoutes.addIdentifier, records.addIdentifier, {
        replay: ({ tx, context, input, id }) =>
          records.replayIdentifier({ tx, context, input, id: created(id) }),
      }),
      route(partyRecordRoutes.removeIdentifier, records.removeIdentifier),
      route(partyRecordRoutes.verifyIdentifier, records.verifyIdentifier, {
        lastChange: partyLastChanges.identifier,
      }),
      route(partyRecordRoutes.addRelationship, records.addRelationship, {
        replay: ({ tx, id }) => records.replayRelationship({ tx, id: created(id) }),
      }),
      route(partyRecordRoutes.endRelationship, records.endRelationship, {
        replay: ({ tx, input }) =>
          records.replayRelationship({ tx, id: input.params.relationshipId }),
      }),
      route(partyRecordRoutes.getOrganisationHistory, records.getOrganisationHistory),
      route(partyRecordRoutes.getPersonHistory, records.getPersonHistory),
      route(partyRecordRoutes.updateOrganisationFields, records.updateOrganisationFields, {
        replay: records.getOrganisationFields,
        lastChange: partyLastChanges.organisationFields,
      }),
      route(partyRecordRoutes.updatePersonFields, records.updatePersonFields, {
        replay: records.getPersonFields,
        lastChange: partyLastChanges.personFields,
      }),
      route(partyContactStopRoutes.getContactStops, records.getContactStops),
      route(partyContactStopRoutes.recordContactStop, records.recordContactStop, {
        replay: records.getContactStops,
      }),
      route(partyChangeRoutes.getMyOrganisationChange, changes.getMyOrganisationChange),
      route(partyChangeRoutes.askForOrganisationChange, changes.askForOrganisationChange),
      route(partyChangeRoutes.withdrawOrganisationChange, changes.withdrawOrganisationChange),
      route(partyChangeRoutes.listChangeRequests, changes.listChangeRequests),
      route(partyChangeRoutes.getChangeRequest, changes.getChangeRequest),
      route(partyChangeRoutes.approveChangeRequest, changes.approveChangeRequest),
      route(partyChangeRoutes.declineChangeRequest, changes.declineChangeRequest),
      route(programmeRoutes.listProgrammes, grants.listProgrammes),
      route(programmeRoutes.createProgramme, grants.createProgramme, {
        replay: ({ tx, context, id }) =>
          grants.getProgramme({ tx, context, input: { params: { programmeId: created(id) } } }),
      }),
      route(programmeRoutes.getProgramme, grants.getProgramme),
      route(
        programmeRoutes.updateProgramme,
        grants.updateProgramme,
        changeOf('grants.programme', 'programmeId'),
      ),
      route(programmeRoutes.listRounds, grants.listRounds),
      route(programmeRoutes.listAwardCurrencies, grants.listAwardCurrencies),
      route(programmeRoutes.createRound, grants.createRound, {
        replay: ({ tx, context, id }) =>
          grants.getRound({ tx, context, input: { params: { roundId: created(id) } } }),
      }),
      route(programmeRoutes.getRound, grants.getRound),
      route(programmeRoutes.updateRound, grants.updateRound, changeOf('grants.round', 'roundId')),
      route(programmeRoutes.listStages, grants.listStages),
      route(programmeRoutes.setStages, grants.setStages, {
        lastChange: roundPartChange('grants.stage'),
      }),
      route(programmeRoutes.setRubric, grants.setRubric, rubricChange),
      route(programmeRoutes.listRubrics, grants.listRubrics),
      route(programmeRoutes.setAdjustedScores, grants.setAdjustedScores, rubricChange),
      route(programmeRoutes.listReviewKindNames, grants.listReviewKindNames),
      route(programmeRoutes.nameReviewKind, grants.nameReviewKind, {
        lastChange: reviewKindChange,
      }),
      route(programmeRoutes.getEmailTemplates, grants.getEmailTemplates),
      route(programmeRoutes.setEmailTemplates, grants.setEmailTemplates, {
        lastChange: emailTemplatesChange,
      }),
      route(programmeRoutes.getProgrammeHistory, grants.getProgrammeHistory),
      route(programmeRoutes.getRoundHistory, grants.getRoundHistory),
      route(programmeFileRoutes.exportProgrammeFile, grants.exportProgrammeFile),
      route(programmeFileRoutes.importProgrammeFile, grants.importProgrammeFile, {
        bodyLimit: PROGRAMME_FILE_MAX_BYTES,
        replay: ({ tx, id, input }) => grants.readProgrammeImport(tx, created(id), input.body),
      }),
      route(formRoutes.listFormVersions, grants.listFormVersions),
      route(formRoutes.createFormDraft, grants.createFormDraft, {
        replay: ({ tx, context, id }) =>
          grants.getFormVersion({
            tx,
            context,
            input: { params: { formVersionId: created(id) } },
          }),
      }),
      route(formRoutes.getFormVersion, grants.getFormVersion),
      route(formRoutes.saveFormDraft, grants.saveFormDraft, {
        bodyLimit: FORM_BODY_LIMIT_BYTES,
        ...changeOf('grants.form_version', 'formVersionId'),
      }),
      route(formRoutes.publishFormDraft, grants.publishFormDraft),
      route(formRoutes.discardFormDraft, grants.discardFormDraft),
      route(applicationRoutes.listOpenRounds, grants.listOpenRounds),
      route(applicationRoutes.getOpenRound, grants.getOpenRound),
      route(applicationRoutes.startApplication, grants.startApplication, {
        replay: ({ tx, context, id }) =>
          grants.getApplication({
            tx,
            context,
            input: { params: { applicationId: created(id) } },
          }),
      }),
      route(applicationRoutes.listApplications, grants.listApplications),
      route(applicationRoutes.getApplication, grants.getApplication),
      route(applicationRoutes.saveApplicationAnswers, grants.saveApplicationAnswers),
      route(applicationRoutes.checkApplicationEligibility, grants.checkApplicationEligibility),
      route(applicationRoutes.submitApplication, grants.submitApplication),
      route(applicationRoutes.resubmitApplication, grants.resubmitApplication),
      route(applicationRoutes.withdrawApplication, grants.withdrawApplication),
      route(attachmentRoutes.uploadAttachment, grants.uploadAttachment, {
        replay: async ({ tx, context, input, id }) =>
          (
            await grants.listAttachments({ tx, context, input: { params: input.params } })
          ).attachments.find((a) => a.id === id) ?? missing(),
      }),
      ...uploadRoutes(attachmentUploads, {
        target: attachmentTarget,
        begin: grants.beginAttachmentUpload,
      }),
      route(attachmentRoutes.attachUpload, grants.attachUpload, {
        replay: async ({ tx, context, input, id }) =>
          (
            await grants.listAttachments({ tx, context, input: { params: input.params } })
          ).attachments.find((a) => a.id === id) ?? missing(),
      }),
      route(attachmentRoutes.listAttachments, grants.listAttachments),
      route(attachmentRoutes.removeAttachment, grants.removeAttachment),
      route(attachmentRoutes.downloadAttachment, grants.downloadAttachment),
      route(attachmentRoutes.listSubmissionAttachments, grants.listSubmissionAttachments),
      route(attachmentRoutes.downloadSubmissionAttachment, grants.downloadSubmissionAttachment),
      route(submissionRoutes.listSubmissions, grants.listSubmissions),
      route(submissionRoutes.getSubmission, grants.getSubmission),
      route(submissionRoutes.moveSubmissionsToStage, grants.moveSubmissionsToStage),
      route(revisionRoutes.listRevisions, grants.listRevisions),
      route(revisionRoutes.requestRevision, grants.requestRevision, {
        replay: async ({ tx, context, input }) => grants.listRevisions({ tx, context, input }),
      }),
      route(revisionRoutes.cancelRevision, grants.cancelRevision),
      route(adjustmentRoutes.listRoundAdjustments, grants.listRoundAdjustments),
      route(adjustmentRoutes.listSubmissionAdjustments, grants.listSubmissionAdjustments),
      route(adjustmentRoutes.grantAdjustment, grants.grantAdjustment, {
        replay: ({ tx, id }) => grants.replayGrant({ tx, id: created(id) }),
      }),
      route(adjustmentRoutes.revokeAdjustment, grants.revokeAdjustment),
      route(assistedRoutes.listAssistedApplications, grants.listAssistedApplications),
      route(assistedRoutes.startAssistedApplication, grants.startAssistedApplication, {
        replay: ({ tx, context, id }) =>
          grants.getAssistedApplication({
            tx,
            context,
            input: { params: { applicationId: created(id) } },
          }),
      }),
      route(assistedRoutes.getAssistedApplication, grants.getAssistedApplication),
      route(assistedRoutes.saveAssistedAnswers, grants.saveAssistedAnswers),
      route(assistedRoutes.checkAssistedEligibility, grants.checkAssistedEligibility),
      route(assistedRoutes.submitAssistedApplication, grants.submitAssistedApplication),
      route(financeRoutes.getBudget, grants.getBudget),
      route(financeRoutes.setBudget, grants.setBudget, {
        lastChange: submissionChange('budget'),
      }),
      route(financeRoutes.getPayments, grants.getPayments),
      route(financeRoutes.setPayments, grants.setPayments, {
        lastChange: submissionChange('payments'),
      }),
      route(financeRoutes.sendPayment, grants.sendPayment),
      route(financeRoutes.takeBackPayment, grants.takeBackPayment),
      route(financeRoutes.getCommitments, grants.getCommitments),
      route(financeRoutes.getCommitmentMonth, grants.getCommitmentMonth),
      route(financeRoutes.listGrants, grants.listGrants),
      route(financeRoutes.getProgrammeFigures, grants.getProgrammeFigures),
      route(financeRoutes.getGrantYears, grants.getGrantYears),
      route(financeRoutes.getGrantOverview, grants.getGrantOverview),
      route(financeRoutes.getGrantProgress, grants.getGrantProgress),
      route(financeRoutes.getApplicationsUnderWay, grants.getApplicationsUnderWay),
      route(financeRoutes.getRoundDashboard, grants.getRoundDashboard),
      route(financeRoutes.getProgrammeDashboard, grants.getProgrammeDashboard),
      route(financeRoutes.getApplicantBudget, grants.getApplicantBudget),
      route(financeRoutes.setApplicantBudget, grants.setApplicantBudget, {
        lastChange: ownApplicationChange('budget'),
      }),
      route(financeRoutes.getSubmissionCountries, grants.getSubmissionCountries),
      route(financeRoutes.setSubmissionCountries, grants.setSubmissionCountries, {
        lastChange: submissionChange('countries'),
      }),
      route(financeRoutes.getApplicantCountries, grants.getApplicantCountries),
      route(financeRoutes.setApplicantCountries, grants.setApplicantCountries, {
        lastChange: ownApplicationChange('countries'),
      }),
      route(lifecycleRoutes.getLifecycle, grants.getLifecycle),
      route(
        lifecycleRoutes.getSubmissionHistory,
        recordHistory('grants.application', 'submissionId', {
          // Its decision's events are on the decision (#1076). Only who records one sees it before its release.
          parts: {
            table: 'grants.decision',
            column: 'application_id',
            until: { column: 'released_at', permission: 'grants.decisions.record' },
          },
        }),
      ),
      route(lifecycleRoutes.setGrantStatus, grants.setGrantStatus),
      route(lifecycleRoutes.giveGrantRole, grants.giveGrantRole),
      route(lifecycleRoutes.endGrantRole, grants.endGrantRole),
      route(submissionFieldRoutes.getSubmissionFields, grants.getSubmissionFields),
      route(submissionFieldRoutes.updateSubmissionFields, grants.updateSubmissionFields, {
        lastChange: submissionFieldsChange,
      }),
      route(submissionFieldRoutes.getProgrammeFields, grants.getProgrammeFields),
      route(submissionFieldRoutes.getFormFieldLibrary, grants.getFormFieldLibrary),
      route(
        submissionFieldRoutes.updateProgrammeFields,
        grants.updateProgrammeFields,
        changeOf('grants.programme', 'programmeId'),
      ),
      route(flowRoutes.getRoundFlow, grants.getRoundFlow),
      route(flowRoutes.setRoundFlow, grants.setRoundFlow, changeOf('grants.round', 'roundId')),
      route(flowRoutes.getFlowOptions, grants.getFlowOptions),
      route(flowRoutes.getSubmissionFlow, grants.getSubmissionFlow),
      route(flowRoutes.approveStageMove, grants.approveStageMove),
      route(flowRoutes.rejectStageMove, grants.rejectStageMove),
      route(flowRoutes.withdrawStageMove, grants.withdrawStageMove),
      route(flowRoutes.completeStageMove, grants.completeStageMove),
      route(noteRoutes.listNotes, grants.listNotes),
      route(noteRoutes.addNote, grants.addNote, {
        replay: async ({ tx, context, input, id }) =>
          (await grants.listNotes({ tx, context, input })).notes.find((n) => n.id === id) ??
          missing(),
      }),
      route(noteRoutes.listMentionableMembers, grants.listMentionableMembers),
      route(riskRoutes.listRisks, grants.listRisks),
      route(riskRoutes.addRisk, grants.addRisk),
      route(
        riskRoutes.changeRisk,
        grants.changeRisk,
        partOf(['grants.application', 'submissionId'], ['grants.risk', 'riskId']),
      ),
      route(riskRoutes.reviewRisk, grants.reviewRisk),
      route(riskRoutes.getRiskRegister, grants.getRiskRegister),
      route(ratingRoutes.getScorecard, grants.getScorecard),
      route(ratingRoutes.getGrantRating, grants.getGrantRating),
      route(ratingRoutes.setGrantRating, grants.setGrantRating, {
        lastChange: submissionChange('rating'),
      }),
      route(ratingRoutes.clearGrantRating, grants.clearGrantRating),
      route(ratingRoutes.getRatingRules, grants.getRatingRules),
      route(
        ratingRoutes.setRatingRules,
        grants.setRatingRules,
        settingsChange('grants.rating_setting'),
      ),
      route(auditSampleRoutes.listAuditSamples, grants.listAuditSamples),
      route(auditSampleRoutes.previewAuditPool, grants.previewAuditPool),
      route(auditSampleRoutes.drawAuditSample, grants.drawAuditSample, {
        replay: ({ tx, context, id }) =>
          grants.getAuditSample({ tx, context, input: { params: { sampleId: created(id) } } }),
      }),
      route(auditSampleRoutes.getAuditSample, grants.getAuditSample),
      route(auditSampleRoutes.recordAuditResult, grants.recordAuditResult, {
        lastChange: auditResultChange,
      }),
      route(auditSampleRoutes.listGrantAudits, grants.listGrantAudits),
      route(partnerRoutes.listPartners, grants.listPartners),
      route(partnerRoutes.addPartner, grants.addPartner),
      route(
        partnerRoutes.changePartner,
        grants.changePartner,
        partOf(['grants.application', 'submissionId'], ['grants.application_partner', 'partnerId']),
      ),
      route(partnerRoutes.removePartner, grants.removePartner),
      route(partnerRoutes.listPartnerships, grants.listPartnerships),
      route(programmeAreaRoutes.getProgrammeArea, grants.getProgrammeArea),
      route(programmeAreaRoutes.saveProgrammeArea, grants.saveProgrammeArea, programmeAreaChange),
      route(programmeTermsRoutes.getProgrammeTerms, grants.getProgrammeTerms),
      route(
        programmeTermsRoutes.saveProgrammeTerms,
        grants.saveProgrammeTerms,
        programmeTermsChange,
      ),
      route(programmeCaseRoutes.getProgrammeCase, grants.getProgrammeCase),
      route(programmeCaseRoutes.listProgrammeCaseChoices, grants.listProgrammeCaseChoices),
      route(programmeCaseRoutes.saveProgrammeCase, grants.saveProgrammeCase, programmeCaseChange),
      route(programmeCaseRoutes.submitProgrammeCase, grants.submitProgrammeCase),
      route(programmeCaseRoutes.withdrawProgrammeCase, grants.withdrawProgrammeCase),
      route(programmeCaseRoutes.approveProgrammeCase, grants.approveProgrammeCase),
      route(programmeCaseRoutes.rejectProgrammeCase, grants.rejectProgrammeCase),
      route(roundEntryRoutes.getRoundEntry, grants.getRoundEntry),
      route(roundEntryRoutes.setRoundEntry, grants.setRoundEntry, {
        lastChange: roundPartChange('grants.round_entry'),
      }),
      route(roundEntryRoutes.inviteToRound, grants.inviteToRound),
      route(roundEntryRoutes.revokeInvitation, grants.revokeInvitation),
      route(roundEntryRoutes.getEntryLinks, grants.getEntryLinks),
      route(documentRoutes.listDocuments, grants.listDocuments),
      route(documentRoutes.addDocumentLink, grants.addDocumentLink),
      route(documentRoutes.removeDocumentLink, grants.removeDocumentLink),
      route(documentRoutes.downloadHistoricFile, grants.downloadHistoricFile),
      route(documentRoutes.getDocumentHosts, grants.getDocumentHosts),
      route(documentRoutes.setDocumentHosts, grants.setDocumentHosts, {
        lastChange: documentHostsChange,
      }),
      route(documentRoutes.listHistoricImports, grants.listHistoricImports),
      route(documentRoutes.startHistoricImport, grants.startHistoricImport, {
        replay: ({ tx, id }) => grants.replayHistoricImport(tx, created(id)),
      }),
      route(documentRoutes.addManifestRows, grants.addManifestRows),
      route(documentRoutes.listHistoricRows, grants.listHistoricRows),
      route(documentRoutes.uploadHistoricFile, grants.uploadHistoricFile),
      ...uploadRoutes(historicFileUploads, {
        target: historicTarget,
        begin: grants.beginHistoricUpload,
      }),
      route(documentRoutes.storeHistoricUpload, grants.storeHistoricUpload),
      route(historyRoutes.listHistoryImports, grants.listHistoryImports),
      route(historyRoutes.startHistoryImport, grants.startHistoryImport, {
        replay: ({ tx, id }) => grants.replayHistoryImport(tx, created(id)),
      }),
      route(historyRoutes.getHistoryImport, grants.getHistoryImport),
      route(
        historyRoutes.setHistoryMapping,
        grants.setHistoryMapping,
        changeOf('grants.history_import', 'importId'),
      ),
      route(historyRoutes.checkHistoryRows, grants.checkHistoryRows, {
        bodyLimit: HISTORY_PAGE_BYTES,
      }),
      route(historyRoutes.loadHistoryRows, grants.loadHistoryRows, {
        bodyLimit: HISTORY_PAGE_BYTES,
      }),
      route(historyRoutes.listHistoryRows, grants.listHistoryRows),
      route(historyRoutes.listHistoryPayments, grants.listHistoryPayments),
      route(grantsTaskRoutes.listApplicationTasks, grants.listApplicationTasks),
      // A task has no replay of its own: the list answers again, with the task in it.
      route(grantsTaskRoutes.addApplicationTask, grants.addApplicationTask, {
        replay: ({ tx, context, input }) => grants.listApplicationTasks({ tx, context, input }),
      }),
      route(grantsTaskRoutes.getTaskTemplates, grants.getTaskTemplates),
      route(grantsTaskRoutes.setTaskTemplates, grants.setTaskTemplates, {
        lastChange: roundPartChange('grants.task_template'),
      }),
      route(messageRoutes.listApplicantConversations, grants.listApplicantConversations),
      route(messageRoutes.startApplicantConversation, grants.startApplicantConversation, {
        replay: ({ tx, context, input, id }) =>
          grants.getApplicantConversation({
            tx,
            context,
            input: { params: { ...input.params, conversationId: created(id) } },
          }),
      }),
      route(messageRoutes.getApplicantConversation, grants.getApplicantConversation),
      route(messageRoutes.sendApplicantMessage, grants.sendApplicantMessage, {
        replay: ({ tx, context, input }) => grants.getApplicantConversation({ tx, context, input }),
      }),
      route(messageRoutes.markApplicantConversationRead, grants.markApplicantConversationRead),
      route(
        messageRoutes.downloadApplicantConversationFile,
        grants.downloadApplicantConversationFile,
      ),
      route(messageRoutes.listStaffConversations, grants.listStaffConversations),
      route(messageRoutes.startStaffConversation, readsToo(grants.startStaffConversation), {
        replay: ({ tx, context, input, id }) =>
          grants.getStaffConversation({
            tx,
            context,
            input: { params: { ...input.params, conversationId: created(id) } },
          }),
      }),
      route(messageRoutes.getStaffConversation, grants.getStaffConversation),
      route(messageRoutes.sendStaffMessage, readsToo(grants.sendStaffMessage), {
        replay: ({ tx, context, input }) => grants.getStaffConversation({ tx, context, input }),
      }),
      route(messageRoutes.markStaffConversationRead, grants.markStaffConversationRead),
      route(messageRoutes.downloadStaffConversationFile, grants.downloadStaffConversationFile),
      route(messageRoutes.decideHeldEmail, readsToo(grants.decideHeldEmail)),
      route(messageRoutes.readConversationEmail, readsToo(grants.readConversationEmail)),
      route(messageRoutes.addConversationEmail, readsToo(grants.addConversationEmail), {
        replay: ({ tx, context, input }) =>
          grants.getStaffConversation({ tx, context, input: { params: input.params } }),
      }),
      route(messageRoutes.startConversationFromEmail, readsToo(grants.startConversationFromEmail), {
        replay: ({ tx, context, input, id }) =>
          grants.getStaffConversation({
            tx,
            context,
            input: { params: { ...input.params, conversationId: created(id) } },
          }),
      }),
      route(messageRoutes.listWaitingConversations, grants.listWaitingConversations),
      route(colleagueRoutes.getApplicationColleagues, grants.getApplicationColleagues),
      route(colleagueRoutes.inviteColleague, grants.inviteColleague),
      route(colleagueRoutes.changeColleague, grants.changeColleague, {
        lastChange: colleagueChange,
      }),
      route(colleagueRoutes.removeColleague, grants.removeColleague),
      route(colleagueRoutes.handOverApplication, grants.handOverApplication),
      route(colleagueRoutes.askToTakeOver, grants.askToTakeOver),
      route(colleagueRoutes.withdrawTakeOver, grants.withdrawTakeOver),
      route(colleagueRoutes.listColleagueInvitations, grants.listColleagueInvitations),
      route(colleagueRoutes.answerColleagueInvitation, grants.answerColleagueInvitation),
      route(colleagueRoutes.getSubmissionColleagues, grants.getSubmissionColleagues),
      route(colleagueRoutes.moveApplication, grants.moveApplication),
      route(colleagueRoutes.listHandovers, grants.listHandovers),
      route(colleagueRoutes.decideHandover, grants.decideHandover),
      route(
        variationRequestRoutes.listApplicantVariationRequests,
        grants.listApplicantVariationRequests,
      ),
      route(variationRequestRoutes.askForVariation, grants.askForVariation, {
        replay: ({ tx, context, input }) =>
          grants.listApplicantVariationRequests({ tx, context, input: { params: input.params } }),
      }),
      route(variationRequestRoutes.withdrawVariationRequest, grants.withdrawVariationRequest),
      route(variationRequestRoutes.listVariationRequests, grants.listVariationRequests),
      route(variationRequestRoutes.answerVariationRequest, grants.answerVariationRequest),
      route(variationRequestRoutes.withdrawLoggedChange, grants.withdrawLoggedChange),
      route(variationRequestRoutes.getChangeOptions, grants.getChangeOptions),
      route(variationRequestRoutes.logChanges, grants.logChanges, {
        replay: ({ tx, context, input: { params } }) =>
          grants.listVariationRequests({
            tx,
            context,
            input: { params: { submissionId: params.submissionId } },
          }),
      }),
      route(variationRequestRoutes.getChangeKinds, grants.getChangeKinds),
      route(
        variationRequestRoutes.setChangeKinds,
        grants.setChangeKinds,
        settingsChange('grants.change_setting'),
      ),
      route(
        variationRequestRoutes.listWaitingVariationRequests,
        grants.listWaitingVariationRequests,
      ),
      route(fellowshipRoutes.listFellowships, grants.listFellowships),
      route(fellowshipRoutes.getFellowship, grants.getFellowship),
      route(fellowshipRoutes.setFellowship, grants.setFellowship, {
        lastChange: submissionChange('fellowship'),
      }),
      route(fellowshipRoutes.addFellowshipPerson, grants.addFellowshipPerson),
      route(
        fellowshipRoutes.changeFellowshipPerson,
        grants.changeFellowshipPerson,
        partOf(
          ['grants.application', 'submissionId'],
          ['grants.fellowship_person', 'fellowshipPersonId'],
        ),
      ),
      route(fellowshipRoutes.removeFellowshipPerson, grants.removeFellowshipPerson),
      route(fellowshipRoutes.planFellowshipReviews, grants.planFellowshipReviews),
      route(fellowshipRoutes.recordFellowshipReview, grants.recordFellowshipReview),
      route(fellowshipRoutes.removeFellowshipReview, grants.removeFellowshipReview),
      route(fellowshipRoutes.changeFellowship, grants.changeFellowship),
      route(fellowshipRoutes.layOutStipend, grants.layOutStipend),
      route(fellowshipRoutes.getOwnFellowship, grants.getOwnFellowship),
      route(voteRoutes.listVotes, grants.listVotes),
      route(voteRoutes.createVote, grants.createVote, {
        replay: ({ tx, id }) => grants.getVote({ tx, input: { params: { voteId: created(id) } } }),
      }),
      route(voteRoutes.getVote, grants.getVote),
      route(voteRoutes.updateVote, grants.updateVote, changeOf('grants.vote', 'voteId')),
      route(voteRoutes.moveVote, grants.moveVote),
      route(voteRoutes.getVoteHistory, recordHistory('grants.vote', 'voteId')),
      route(voteRoutes.listVoteCandidates, grants.listVoteCandidates),
      route(voteRoutes.addVoteOption, grants.addVoteOption),
      route(voteRoutes.orderVoteOptions, grants.orderVoteOptions, { lastChange: voteOrderChange }),
      route(
        voteRoutes.changeVoteOption,
        grants.changeVoteOption,
        partOf(['grants.vote', 'voteId'], ['grants.vote_option', 'voteOptionId']),
      ),
      route(voteRoutes.removeVoteOption, grants.removeVoteOption),
      route(voteRoutes.listVoters, grants.listVoters),
      route(voteRoutes.addVoters, grants.addVoters),
      route(voteRoutes.createVoteCodes, grants.createVoteCodes),
      route(voteRoutes.removeVoter, grants.removeVoter),
      route(voteRoutes.sendVoteLinks, grants.sendVoteLinks),
      route(voteRoutes.countVote, grants.countVote),
      route(voteRoutes.confirmVote, grants.confirmVote, changeOf('grants.vote', 'voteId')),
      route(voteRoutes.publishVote, grants.publishVote),
      ...applicantReferencePublicRoutes(deps),
      ...votePublicRoutes(deps, inputs.limitKey),
      route(reportRoutes.listReports, grants.listReports),
      route(reportRoutes.scheduleReport, grants.scheduleReport, {
        replay: async ({ tx, context, input, id }) =>
          (await grants.listReports({ tx, context, input })).reports.find((r) => r.id === id) ??
          missing(),
      }),
      route(reportRoutes.removeReport, grants.removeReport),
      route(reportRoutes.acceptReport, grants.acceptReport),
      route(reportRoutes.returnReport, grants.returnReport, {
        replay: async ({ tx, context, input, id }) =>
          (await grants.listReports({ tx, context, input })).reports.find((r) => r.id === id) ??
          missing(),
      }),
      route(reportRoutes.remindReport, readsToo(grants.remindReport), {
        replay: async ({ tx, context, input, id }) =>
          (await grants.listReports({ tx, context, input })).reports.find((r) => r.id === id) ??
          missing(),
      }),
      route(reportRoutes.getLadder, grants.getLadder),
      route(reportRoutes.listApplicantReports, grants.listApplicantReports),
      route(reportRoutes.getApplicantReport, grants.getApplicantReport),
      route(reportRoutes.saveReportDraft, grants.saveReportDraft, {
        lastChange: reportDraftChange,
      }),
      route(reportRoutes.submitReport, grants.submitReport, {
        replay: async ({ tx, context, input, id }) =>
          (await grants.listApplicantReports({ tx, context, input })).reports.find(
            (r) => r.id === id,
          ) ?? missing(),
      }),
      route(reportRoutes.getReportForm, grants.getReportForm),
      route(
        reportRoutes.saveReportForm,
        grants.saveReportForm,
        changeOf('grants.round', 'roundId'),
      ),
      route(awardRoutes.getAward, grants.getAward),
      route(awardRoutes.getSigningSetting, grants.getSigningSetting),
      route(
        awardRoutes.setSigningSetting,
        grants.setSigningSetting,
        settingsChange('grants.agreement_setting'),
      ),
      route(awardRoutes.setAgreement, grants.setAgreement, {
        lastChange: submissionChange('agreement'),
      }),
      route(awardRoutes.offerAgreement, grants.offerAgreement),
      route(awardRoutes.takeBackAgreement, grants.takeBackAgreement),
      route(awardRoutes.setConditions, grants.setConditions, {
        lastChange: submissionChange('conditions'),
      }),
      route(awardRoutes.decideCondition, grants.decideCondition),
      route(awardRoutes.reopenCondition, grants.reopenCondition),
      route(awardRoutes.requestVariation, grants.requestVariation, {
        replay: ({ tx, context, input }) => grants.getAward({ tx, context, input }),
      }),
      route(awardRoutes.approveVariation, grants.approveVariation),
      route(awardRoutes.rejectVariation, grants.rejectVariation),
      route(awardRoutes.withdrawVariation, grants.withdrawVariation),
      route(awardRoutes.applyVariation, grants.applyVariation),
      route(awardRoutes.closeAward, grants.closeAward),
      route(awardRoutes.recordRepayment, grants.recordRepayment, {
        replay: ({ tx, context, input }) => grants.getAward({ tx, context, input }),
      }),
      route(awardRoutes.voidRepayment, grants.voidRepayment),
      route(awardRoutes.setGrantFinanceReference, grants.setGrantFinanceReference, {
        lastChange: submissionChange('financeReference'),
      }),
      route(awardRoutes.getSpendHistory, grants.getSpendHistory),
      route(awardRoutes.getApplicantAgreement, grants.getApplicantAgreement),
      route(awardRoutes.acceptApplicantAgreement, grants.acceptApplicantAgreement),
      route(awardRoutes.getApplicantSpend, grants.getApplicantSpend),
      route(awardRoutes.reportApplicantSpend, grants.reportApplicantSpend, {
        lastChange: ownApplicationChange('spend'),
      }),
      route(termsRoutes.getTerms, grants.getTerms),
      route(termsRoutes.setGrantDates, grants.setGrantDates, grantDatesChange),
      route(termsRoutes.requestNewDates, grants.requestNewDates, {
        replay: ({ tx, context, input }) => grants.getAward({ tx, context, input }),
      }),
      route(termsRoutes.moveReportDueDate, grants.moveReportDueDate, {
        lastChange: reportDueDateChange,
      }),
      route(triageRoutes.setOwner, grants.setOwner, {
        proposal: triageChanges.owner,
        lastChange: submissionChange('owner'),
      }),
      route(triageRoutes.setOwners, grants.setOwners),
      route(triageRoutes.changeLabels, grants.changeLabels, { proposal: triageChanges.labels }),
      route(triageRoutes.changeLabelsInBulk, grants.changeLabelsInBulk),
      route(triageRoutes.listLabels, grants.listLabels),
      route(triageRoutes.createLabel, grants.createLabel, {
        replay: ({ tx, id }) => grants.replayLabel({ tx, id: created(id) }),
      }),
      route(triageRoutes.updateLabel, grants.updateLabel, changeOf('grants.label', 'labelId')),
      route(triageRoutes.archiveLabel, grants.archiveLabel),
      route(savedViewRoutes.listSavedViews, grants.listSavedViews),
      route(savedViewRoutes.getSavedView, grants.getSavedView),
      route(savedViewRoutes.createSavedView, grants.createSavedView, {
        replay: ({ tx, context, id }) =>
          grants.getSavedView({ tx, context, input: { params: { viewId: created(id) } } }),
      }),
      route(
        savedViewRoutes.updateSavedView,
        grants.updateSavedView,
        changeOf('grants.saved_view', 'viewId'),
      ),
      route(savedViewRoutes.deleteSavedView, grants.deleteSavedView),
      route(exportJobRoutes.requestCsvExport, csvExports.requestCsvExport, {
        replay: csvExports.replayCsvExport,
      }),
      route(exportJobRoutes.readCsvExport, csvExports.readCsvExport),
      route(exportJobRoutes.requestBoardPack, boardPacks.requestBoardPack, {
        replay: (args) => replayBoardPack(args, boardPack),
      }),
      route(exportJobRoutes.readBoardPack, boardPacks.readBoardPack),
      // A replay sends nothing: the first request already sent the test, and its answer has no body.
      route(templateRoutes.sendTestEmail, grants.sendTestEmail, {
        replay: () => Promise.resolve(undefined),
      }),
      // The audit log and the subject access walk hide `grants.monitoring.*` (ADR 0032). Answering
      // is a PUT, never an idempotent POST, so a retry never keeps a hash of the answers (ADR 0028).
      route(monitoringRoutes.getMonitoringForm, grants.getMonitoringForm),
      route(monitoringRoutes.getMonitoringResponse, grants.getMonitoringResponse),
      route(monitoringRoutes.saveMonitoringResponse, grants.saveMonitoringResponse),
      route(monitoringRoutes.withdrawMonitoringResponse, grants.withdrawMonitoringResponse),
      route(monitoringRoutes.getRoundMonitoringForm, grants.getRoundMonitoringForm),
      route(
        monitoringRoutes.setRoundMonitoringForm,
        grants.setRoundMonitoringForm,
        changeOf('grants.round', 'roundId'),
      ),
      route(assessmentRoutes.getReviewerPool, grants.getReviewerPool),
      route(assessmentRoutes.listReviewerCandidates, grants.listReviewerCandidates),
      route(assessmentRoutes.addReviewers, grants.addReviewers),
      route(assessmentRoutes.removeReviewer, grants.removeReviewer),
      route(assessmentRoutes.listAssignments, grants.listAssignments),
      route(assessmentRoutes.assignReviewers, grants.assignReviewers),
      route(assessmentRoutes.removeAssignment, grants.removeAssignment),
      route(assignReviewersAutomatically, grants.assignReviewersAutomatically),
      route(spreadRoutes.getScoreSpread, grants.getScoreSpread),
      route(spreadRoutes.getSubmissionScores, grants.getSubmissionScores),
      route(spreadRoutes.getReviewerWorkload, grants.getReviewerWorkload),
      route(getScorePatterns, grants.getScorePatterns),
      route(reviewRoutes.listReviews, grants.listReviews),
      route(reviewRoutes.getReview, grants.getReview),
      route(reviewRoutes.declareConflict, grants.declareConflict),
      route(reviewRoutes.saveReviewScores, grants.saveReviewScores, {
        lastChange: reviewScoresChange,
      }),
      route(reviewRoutes.submitReview, grants.submitReview),
      route(decisionRoutes.listDecisions, grants.listDecisions),
      route(decisionRoutes.recordDecision, grants.recordDecision, decisionChange),
      route(decisionRoutes.recordDecisions, grants.recordDecisions),
      route(decisionRoutes.previewDecisionEmail, grants.previewDecisionEmail),
      // A release names the time each decision was read, for every one in the round.
      route(decisionRoutes.releaseDecisions, grants.releaseDecisions, { bodyLimit: 1_000_000 }),
      route(decisionRoutes.sendDecisionEmails, grants.sendDecisionEmails),
      route(decisionRoutes.askAwardApproval, grants.askAwardApproval),
      route(decisionRoutes.listAwardBoardDecisions, grants.listAwardBoardDecisions),
      route(decisionRoutes.linkAwardBoardDecision, grants.linkAwardBoardDecision, decisionChange),
      route(decisionRoutes.getDecisionReasons, grants.getDecisionReasons),
      route(
        decisionRoutes.setDecisionReasons,
        grants.setDecisionReasons,
        settingsChange('grants.decision_reason_setting'),
      ),
      route(decisionRoutes.getReasonFigures, grants.getReasonFigures),
      route(decisionRoutes.correctFeedback, grants.correctFeedback, decisionChange),
      route(decisionRoutes.listFeedbackCorrections, grants.listFeedbackCorrections),
      route(referenceRoutes.listApplicantReferences, grants.listApplicantReferences),
      route(referenceRoutes.askReferee, grants.askReferee, {
        replay: ({ tx, context, input }) => grants.listApplicantReferences({ tx, context, input }),
      }),
      route(referenceRoutes.askRefereeAgain, grants.askRefereeAgain),
      route(referenceRoutes.removeApplicantReference, grants.removeApplicantReference),
      route(referenceRoutes.removeNamedReferee, grants.removeNamedReferee),
      route(referenceRoutes.getReferenceQuestions, grants.getReferenceQuestions),
      route(
        referenceRoutes.setReferenceQuestions,
        grants.setReferenceQuestions,
        settingsChange('grants.reference_setting'),
      ),
      route(referenceRoutes.getMyReferees, grants.getMyReferees),
      route(referenceRoutes.nameReferee, grants.nameReferee),
      route(referenceRoutes.removeReferee, grants.removeReferee),
      route(exportRoutes.getPublisherSetting, grants.getPublisherSetting),
      route(
        exportRoutes.savePublisherSetting,
        grants.savePublisherSetting,
        settingsChange('grants.publisher_setting'),
      ),
      // The same list as the programme pages, for a member who exports but does not manage programmes.
      route(exportRoutes.list360GivingScopes, grants.listProgrammes),
      route(exportRoutes.get360GivingExport, grants.get360GivingExport),
      route(reminderRoutes.getReminderSetting, grants.getReminderSetting),
      route(reminderRoutes.saveReminderSetting, grants.saveReminderSetting, reminderSettingChange),
      route(reminderRoutes.listSubmissionReminders, grants.listSubmissionReminders),
      route(reminderRoutes.listAssignmentReminders, grants.listAssignmentReminders),
      route(impactRoutes.listFrameworks, impact.listFrameworks),
      route(impactRoutes.getFramework, impact.getFramework),
      route(impactRoutes.getFrameworkHistory, recordHistory('impact.framework', 'frameworkId')),
      route(impactRoutes.createFramework, impact.createFramework, {
        replay: ({ tx, context, id }) =>
          impact.getFramework({ tx, context, input: { params: { frameworkId: created(id) } } }),
      }),
      route(
        impactRoutes.updateFramework,
        impact.updateFramework,
        changeOf('impact.framework', 'frameworkId'),
      ),
      // Archiving twice answers the archived framework, so the route needs no key.
      route(impactRoutes.archiveFramework, impact.archiveFramework),
      route(impactRoutes.getFrameworkSummary, impact.getFrameworkSummary),
      route(impactRoutes.getFrameworkRollup, impact.getFrameworkRollup),
      route(impactRoutes.listIndicatorGrants, impact.listIndicatorGrants),
      route(impactRoutes.listProgrammeChoices, impact.listProgrammeChoices),
      route(impactRoutes.listReportChoices, impact.listReportChoices),
      route(impactRoutes.listAskableIndicators, impact.listAskableIndicators),
      route(impactRoutes.listTargets, impact.listTargets),
      route(impactRoutes.createTarget, impact.createTarget, {
        replay: ({ tx, context, id }) =>
          impact.getTarget({ tx, context, input: { params: { targetId: created(id) } } }),
      }),
      route(impactRoutes.updateTarget, impact.updateTarget, changeOf('impact.target', 'targetId')),
      route(impactRoutes.removeTarget, impact.removeTarget),
      route(impactRoutes.listResults, impact.listResults),
      route(impactRoutes.exportResults, impact.exportResults),
      route(impactRoutes.getResult, impact.getResult),
      route(impactRoutes.createResult, impact.createResult, {
        replay: ({ tx, context, id }) =>
          impact.getResult({ tx, context, input: { params: { resultId: created(id) } } }),
      }),
      route(impactRoutes.updateResult, impact.updateResult, {
        replay: impact.getResult,
        ...changeOf('impact.result', 'resultId'),
      }),
      route(impactRoutes.removeResult, impact.removeResult),
      route(impactRoutes.uploadResultEvidence, impact.uploadResultEvidence, {
        replay: async ({ tx, id }) =>
          (await impact.replayResultEvidence(tx, created(id))) ?? missing(),
      }),
      route(impactRoutes.downloadResultEvidence, impact.downloadResultEvidence),
      route(impactRoutes.listLearningNotes, impact.listLearningNotes),
      route(impactRoutes.createLearningNote, impact.createLearningNote, {
        replay: ({ tx, context, id }) =>
          impact.getLearningNote({ tx, context, input: { params: { noteId: created(id) } } }),
      }),
      route(impactRoutes.removeLearningNote, impact.removeLearningNote),
      route(impactRoutes.getApplicantFigures, impact.getApplicantFigures),
      route(impactRoutes.reportFigure, impact.reportFigure, {
        replay: ({ tx, id }) => impact.replayFigure(tx, created(id)),
      }),
      route(impactRoutes.changeFigure, impact.changeFigure, {
        lastChange: (tx, { applicationId = '', figureId = '' }, _, { session }) =>
          impact.figureChanged(tx, session.userId, applicationId, figureId),
      }),
      route(impactRoutes.withdrawFigure, impact.withdrawFigure),
      route(impactRoutes.addFigureEvidence, impact.addFigureEvidence, {
        replay: async ({ tx, input, id }) =>
          (await impact.replayFigureEvidence(tx, input.params.figureId, created(id))) ?? missing(),
      }),
      route(impactRoutes.removeFigureEvidence, impact.removeFigureEvidence),
      route(impactRoutes.downloadFigureEvidence, impact.downloadFigureEvidence),
      route(impactRoutes.listReportedFigures, impact.listReportedFigures),
      route(impactRoutes.listGrantFigures, impact.listGrantFigures),
      route(impactRoutes.getProjectOutcomes, impact.getProjectOutcomes),
      route(impactRoutes.getFormFigures, impact.getFormFigures),
      route(impactRoutes.recordFormFigure, impact.recordFormFigure, {
        replay: ({ tx, context, id }) =>
          impact.getResult({ tx, context, input: { params: { resultId: created(id) } } }),
      }),
      route(impactRoutes.getCaseworkFigures, impact.getCaseworkFigures),
      route(impactRoutes.recordCaseworkFigure, impact.recordCaseworkFigure, {
        replay: ({ tx, context, id }) =>
          impact.getResult({ tx, context, input: { params: { resultId: created(id) } } }),
      }),
      route(impactRoutes.acceptFigure, impact.acceptFigure),
      route(impactRoutes.queryFigure, impact.queryFigure),
      route(impactRoutes.downloadReportedEvidence, impact.downloadReportedEvidence),
      route(governanceRoutes.listBoards, governance.listBoards),
      route(governanceRoutes.getBoard, governance.getBoard),
      route(
        governanceRoutes.getBoardHistory,
        recordHistory('governance.board', 'boardId', {
          parts: { table: 'governance.decision_record', column: 'board_id' },
        }),
      ),
      route(governanceRoutes.createBoard, governance.createBoard, {
        replay: ({ tx, context, id }) =>
          governance.getBoard({ tx, context, input: { params: { boardId: created(id) } } }),
      }),
      route(
        governanceRoutes.updateBoard,
        governance.updateBoard,
        changeOf('governance.board', 'boardId'),
      ),
      // Archiving twice answers the archived group, so the route needs no key.
      route(governanceRoutes.archiveBoard, governance.archiveBoard),
      route(governanceRoutes.listMeetings, governance.listMeetings),
      route(governanceRoutes.getMeeting, governance.getMeeting),
      route(
        governanceRoutes.downloadMeetingPack,
        meetingPackHandler(governance.meetingPack, {
          states: (tx, ids) => grantsPayments.states(tx, ids),
          year: (tx) => grants.grantMakingYear(tx),
        }),
      ),
      route(governanceRoutes.createMeeting, governance.createMeeting, {
        replay: ({ tx, context, id }) =>
          governance.getMeeting({ tx, context, input: { params: { meetingId: created(id) } } }),
      }),
      route(
        governanceRoutes.updateMeeting,
        governance.updateMeeting,
        changeOf('governance.meeting', 'meetingId'),
      ),
      // Approving twice answers the approved meeting, so the route needs no key.
      route(
        governanceRoutes.approveMinutes,
        governance.approveMinutes,
        changeOf('governance.meeting', 'meetingId'),
      ),
      route(governanceRoutes.listDecisions, governance.listDecisions),
      route(governanceRoutes.listDecisionsAbout, governance.listDecisionsAbout),
      route(governanceRoutes.createDecision, governance.createDecision, {
        replay: ({ tx, context, id }) =>
          governance.getDecision({ tx, context, input: { params: { decisionId: created(id) } } }),
      }),
      route(
        governanceRoutes.updateDecision,
        governance.updateDecision,
        changeOf('governance.decision_record', 'decisionId'),
      ),
      route(governanceRoutes.removeDecision, governance.removeDecision),
      route(governanceRoutes.listDelegationRules, governance.listDelegationRules),
      route(governanceRoutes.listDelegationHolders, governance.listDelegationHolders),
      route(governanceRoutes.createDelegationRule, governance.createDelegationRule, {
        replay: ({ tx, context, id }) =>
          governance.getDelegationRule({ tx, context, input: { params: { ruleId: created(id) } } }),
      }),
      route(
        governanceRoutes.updateDelegationRule,
        governance.updateDelegationRule,
        changeOf('governance.delegation_rule', 'ruleId'),
      ),
      route(governanceRoutes.removeDelegationRule, governance.removeDelegationRule),
      route(governanceRoutes.checkDelegation, governance.checkDelegation),
      route(governanceRoutes.listMembers, governance.listMembers),
      route(governanceRoutes.listSeats, governance.listSeats),
      route(governanceRoutes.addMember, governance.addMember, {
        replay: ({ tx, context, id }) =>
          governance.getMember({ tx, context, input: { params: { memberId: created(id) } } }),
      }),
      route(
        governanceRoutes.updateMember,
        governance.updateMember,
        changeOf('governance.board_member', 'memberId'),
      ),
      route(governanceRoutes.removeMember, governance.removeMember),
      route(governanceRoutes.listInterests, governance.listInterests),
      route(governanceRoutes.createInterest, governance.createInterest, {
        replay: ({ tx, context, id }) =>
          governance.getInterest({ tx, context, input: { params: { interestId: created(id) } } }),
      }),
      route(
        governanceRoutes.updateInterest,
        governance.updateInterest,
        changeOf('governance.declared_interest', 'interestId'),
      ),
      route(governanceRoutes.removeInterest, governance.removeInterest),
      route(governanceRoutes.getDecisionRegister, governance.getDecisionRegister),
      route(governanceRoutes.getMeetingAttendance, governance.getMeetingAttendance),
      route(governanceRoutes.setMeetingAttendance, governance.setMeetingAttendance, {
        lastChange: (tx, { meetingId = '' }) => governance.attendanceChanged(tx, meetingId),
      }),
      route(governanceRoutes.getBoardAttendance, governance.getBoardAttendance),
      route(governanceRoutes.listTermsEnding, governance.listTermsEnding),
      route(governanceRoutes.getGovernanceOverview, governance.getGovernanceOverview),
      ...recordTaskRouteList(
        { list: governanceRoutes.listMeetingTasks, add: governanceRoutes.addMeetingTask },
        'meetingId',
        meetingTasks,
      ),
      route(governanceRoutes.getRegisterSettings, governance.getRegisterSettings),
      route(
        governanceRoutes.setRegisterSettings,
        governance.setRegisterSettings,
        settingsChange('governance.register_setting'),
      ),
      route(governanceRoutes.listRisks, governance.listRisks),
      route(governanceRoutes.getRisk, governance.getRisk),
      route(governanceRoutes.getRiskHistory, recordHistory('governance.risk', 'riskId')),
      route(governanceRoutes.createRisk, governance.createRisk, {
        replay: ({ tx, context, id }) =>
          governance.getRisk({ tx, context, input: { params: { riskId: created(id) } } }),
      }),
      route(
        governanceRoutes.updateRisk,
        governance.updateRisk,
        changeOf('governance.risk', 'riskId'),
      ),
      route(
        governanceRoutes.reviewRisk,
        governance.reviewRisk,
        changeOf('governance.risk', 'riskId'),
      ),
      route(governanceRoutes.closeRisk, governance.closeRisk),
      route(governanceRoutes.reopenRisk, governance.reopenRisk),
      route(governanceRoutes.listPolicies, governance.listPolicies),
      route(governanceRoutes.getPolicy, governance.getPolicy),
      route(governanceRoutes.getPolicyHistory, recordHistory('governance.policy', 'policyId')),
      route(governanceRoutes.createPolicy, governance.createPolicy, {
        replay: ({ tx, context, id }) =>
          governance.getPolicy({ tx, context, input: { params: { policyId: created(id) } } }),
      }),
      route(
        governanceRoutes.updatePolicy,
        governance.updatePolicy,
        changeOf('governance.policy', 'policyId'),
      ),
      route(governanceRoutes.savePolicyDraft, governance.savePolicyDraft, policyDraftChange),
      route(governanceRoutes.discardPolicyDraft, governance.discardPolicyDraft),
      route(governanceRoutes.approvePolicy, governance.approvePolicy, policyDraftChange),
      route(governanceRoutes.retirePolicy, governance.retirePolicy),
      route(governanceRoutes.listPolicyDecisions, governance.listPolicyDecisions),
      route(governanceRoutes.uploadPolicyFile, governance.uploadPolicyFile, {
        replay: async ({ tx, id }) =>
          (await governance.replayPolicyFile(tx, created(id))) ?? missing(),
      }),
      route(governanceRoutes.downloadPolicyVersion, governance.downloadPolicyVersion),
      route(governanceRoutes.getPolicyLibrary, governance.getPolicyLibrary),
      route(governanceRoutes.readPolicy, governance.readPolicy),
      route(governanceRoutes.downloadPolicy, governance.downloadPolicy),
      route(governanceRoutes.confirmPolicyRead, governance.confirmPolicyRead),
      route(governanceRoutes.listIncidents, governance.listIncidents),
      route(governanceRoutes.getIncident, governance.getIncident),
      route(
        governanceRoutes.getIncidentHistory,
        recordHistory('governance.incident', 'incidentId'),
      ),
      route(governanceRoutes.createIncident, governance.createIncident, {
        replay: ({ tx, id }) => governance.replayIncident(tx, created(id)),
      }),
      route(
        governanceRoutes.updateIncident,
        governance.updateIncident,
        changeOf('governance.incident', 'incidentId'),
      ),
      route(governanceRoutes.closeIncident, governance.closeIncident),
      route(governanceRoutes.reopenIncident, governance.reopenIncident),
      route(governanceRoutes.addIncidentNotice, governance.addIncidentNotice),
      route(governanceRoutes.removeIncidentNotice, governance.removeIncidentNotice),
      route(governanceRoutes.getOwnInterests, governance.getOwnInterests),
      route(governanceRoutes.declareOwnInterest, governance.declareOwnInterest),
      route(governanceRoutes.endOwnInterest, governance.endOwnInterest),
      route(governanceRoutes.confirmOwnInterests, governance.confirmOwnInterests),
      route(governanceRoutes.listTrusteeAccess, governance.listTrusteeAccess),
      route(governanceRoutes.inviteTrustee, governance.inviteTrustee),
      route(governanceRoutes.endTrusteeAccess, governance.endTrusteeAccess),
      route(governanceRoutes.listRiskChoices, governance.listRiskChoices),
      route(governanceRoutes.listPolicyChoices, governance.listPolicyChoices),
      route(governanceRoutes.listIncidentChoices, governance.listIncidentChoices),
      ...recordTaskRouteList(
        { list: governanceRoutes.listRiskTasks, add: governanceRoutes.addRiskTask },
        'riskId',
        riskTasks,
      ),
      ...recordTaskRouteList(
        { list: governanceRoutes.listIncidentTasks, add: governanceRoutes.addIncidentTask },
        'incidentId',
        incidentTasks,
      ),
      route(governanceRoutes.getMeetingComments, governance.getMeetingComments),
      route(governanceRoutes.commentOnMeeting, governance.commentOnMeeting),
      route(governanceRoutes.listProposals, governance.listProposals),
      route(governanceRoutes.getProposal, governance.getProposal),
      route(governanceRoutes.createProposal, governance.createProposal, {
        replay: ({ tx, context, id }) =>
          governance.getProposal({ tx, context, input: { params: { proposalId: created(id) } } }),
      }),
      route(
        governanceRoutes.updateProposal,
        governance.updateProposal,
        changeOf('governance.proposal', 'proposalId'),
      ),
      route(governanceRoutes.withdrawProposal, governance.withdrawProposal),
      route(governanceRoutes.remindProposal, governance.remindProposal),
      route(governanceRoutes.commentOnProposal, governance.commentOnProposal),
      route(governanceRoutes.decideProposal, governance.decideProposal),
      route(governanceRoutes.listTrusteeProposals, governance.listTrusteeProposals),
      route(governanceRoutes.getTrusteeProposal, governance.getTrusteeProposal),
      route(governanceRoutes.answerProposal, governance.answerProposal, {
        lastChange: (tx, { proposalId = '' }, _, { membershipId }) =>
          governance.answerChanged(tx, membershipId, proposalId),
      }),
      route(governanceRoutes.commentAsTrustee, governance.commentAsTrustee),
      route(governanceRoutes.joinBoard, governance.joinBoard),
      route(governanceRoutes.getTrusteeHome, governance.getTrusteeHome),
      route(governanceRoutes.listTrusteeMeetings, governance.listTrusteeMeetings),
      route(governanceRoutes.getTrusteeMeeting, governance.getTrusteeMeeting),
      route(governanceRoutes.commentOnTrusteeMeeting, governance.commentOnTrusteeMeeting),
      route<typeof governanceRoutes.downloadTrusteePack>(
        governanceRoutes.downloadTrusteePack,
        meetingPackHandler(governance.trusteePack),
      ),
      route(governanceRoutes.listTrusteeDecisions, governance.listTrusteeDecisions),
      route(governanceRoutes.getTrusteePolicies, governance.getTrusteePolicies),
      route(governanceRoutes.readTrusteePolicy, governance.readTrusteePolicy),
      route(governanceRoutes.downloadTrusteePolicy, governance.downloadTrusteePolicy),
      route(governanceRoutes.confirmTrusteePolicyRead, governance.confirmTrusteePolicyRead),
      route(governanceRoutes.getTrusteeInterests, governance.getTrusteeInterests),
      route(governanceRoutes.declareTrusteeInterest, governance.declareTrusteeInterest),
      route(governanceRoutes.endTrusteeInterest, governance.endTrusteeInterest),
      route(governanceRoutes.confirmTrusteeInterests, governance.confirmTrusteeInterests),
      route(
        readCalendar,
        calendarFeed({
          inTenant: deps.database.inTenant,
          sources: [
            ...composed.calendars,
            {
              like: governanceRoutes.listTrusteeMeetings,
              entries: async ({ tx, context }) => {
                const found: TrusteeMeetingRow[] = [];
                for (let page = 1, pages = 1; page <= pages; page += 1) {
                  const list = await governance.listTrusteeMeetings({
                    tx,
                    context,
                    input: { query: { when: 'planned', page: String(page) } },
                  });
                  found.push(...list.meetings);
                  pages = list.pages;
                }
                return found.map((meeting) =>
                  meetingEntry(meeting, `/board/meetings/${meeting.id}`),
                );
              },
            },
          ],
          resolvers: composed.resolvers,
          audit: auditFor(composed.subjectRules),
          accessLostSince: deps.agents.accessLostSince,
          bases: { console: deps.agents.consoleBase, portal: deps.mail.portalOrigin },
        }),
      ),
      ...composed.routes,
    ],
    resolvers: composed.resolvers,
    subjectRules: composed.subjectRules,
    agents: composed.agents,
  };
  uniqueBy(modules.routes, routeName, 'route');
  return modules;
}
