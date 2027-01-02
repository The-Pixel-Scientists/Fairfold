// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a module is composed from, and what it gives back (ADR 0016). Each
// file beside this one exports a `ModuleFactory`: the platform's dependencies
// in, a composition out. A module's wiring edits its own file and nothing
// shared, and apps/api/src/modules.ts merges the compositions and stops
// start-up on a name two of them define.

import type { TaskOwner, TasksPlatform } from '../platform/tasks/index.ts';
import type { Kysely } from '@pixel-scientists/db';
import type { JobSender } from '@pixel-scientists/db/jobs';
import type { RouteContract } from '@pixel-scientists/domain/api';
import type {
  App,
  FieldProblem,
  ImportContribution,
  PathCalendarEntry,
  ReadyModuleId,
} from '@pixel-scientists/domain/platform';
import type { FieldSource } from '@pixel-scientists/field/server';
import type { AgentCaller, GrantHandlers, ToolOutcome } from '@pixel-scientists/connect/server';
import type { MailSender } from '@pixel-scientists/grants/server';
import type { RepointParty } from '@pixel-scientists/party/contracts';
import type { SubjectRule } from '@pixel-scientists/party/server';

import type { ModuleSettings } from '../config.ts';
import type { CatalogueTool } from './connect-mcp.ts';
import type { MemberContext } from '../context.ts';
import type { InTenant, PublicTenants, TenantTransaction } from '../database.ts';
import type { CounterStore, UploadCounters } from '../limits/store.ts';
import type { insertConfigVersion, readConfigHistory } from '../platform/config-versions.ts';
import type { RestrictedRecord } from '../platform/break-glass/record.ts';
import type {
  FileService,
  JobCopies,
  JobFiles,
  JobOutputs,
  PublicFiles,
} from '../platform/files/index.ts';
import type { membersWith } from '../platform/members.ts';
import type { notesPlatform } from '../platform/notes/index.ts';
import type {
  Contribution as ErasureContribution,
  ErasureAuth,
} from '../platform/erasure/index.ts';
import type { ErasureHold } from '@pixel-scientists/domain/platform/subject-access';
import type { Contribution as SubjectDataContribution } from '../platform/subject-access/index.ts';
import type { Contribution as WarehouseContribution } from '../platform/warehouse/snapshot.ts';
import type { ScopeResolvers } from '../policy/index.ts';
import type { PublicLog } from '../public/tenants.ts';
import type { Route } from '../routes/register.ts';
import type { ModuleJob } from '../worker/registry.ts';

/** What a module that sends email needs: the sender, and the portal origin its emails link to. */
export interface Mail {
  readonly sender: MailSender;
  readonly portalOrigin: string;
  /** The console's origin and path prefix, which staff emails link under, where the worker knows it. */
  readonly consoleAddress?: string | null;
}

/** The API's pool and counters, for what a module reads or counts outside a tenant transaction. */
export interface ModuleDatabase {
  readonly inTenant: InTenant;
  /** The `app_api` pool with no tenant set, for the approved functions the public routes call. */
  readonly pool: Kysely<unknown>;
  readonly requestLimits: CounterStore & UploadCounters;
}

/** Outbound requests (ADR 0010): both refuse anything the address policy refuses. */
export interface Outbound {
  /** The global `fetch`, looked up on each call, through the dispatcher installed at start. */
  readonly fetch: typeof fetch;
  /** `fetch` for one configured endpoint, pinned to its host and port. */
  readonly pinned: (endpoint: URL) => typeof fetch;
}

/** What agent access (ADR 0048, ADR 0056) needs from the process that serves it. */
export interface AgentPlatform {
  /**
   * The console's address: its origin, and its path prefix on a single
   * host. The token issuer and the MCP endpoint are under it.
   */
  readonly consoleBase: string;
  /** Whether an account lost its access after `since`, to the console unless `app` says otherwise; the auth module answers. */
  readonly accessLostSince: (
    userId: string,
    tenantId: string,
    since: Date,
    app?: App,
  ) => Promise<boolean>;
}

/** What the agent endpoint asks of the module behind it (modules/connect-mcp.ts). */
export interface AgentEndpoint {
  readonly consoleBase: string;
  /** Who an access token acts for and what it may call now; null for a token that does not count. */
  readonly readAccess: GrantHandlers['readAccess'];
  /** Records one tool call and its audit event. */
  readonly recordCall: GrantHandlers['recordCall'];
  /** Saves what the drafting tool was given as a draft for the caller's member. */
  readonly saveDraft: GrantHandlers['saveDraft'];
  /** Keeps a change an agent proposes, for a person to decide on (ADR 0082). */
  readonly propose: (
    caller: AgentCaller,
    tool: string,
    args: Readonly<Record<string, unknown>>,
    requestId: string,
  ) => Promise<ToolOutcome>;
  /** Every tool the process offers, with the route each wraps. */
  readonly tools: () => readonly CatalogueTool[];
}

/** The helpers the platform gives every module's handlers. */
export interface PlatformHelpers {
  /** A record the caller may not reach reads exactly as a missing one does. */
  readonly notFound: () => Error;
  readonly missing: () => never;
  /** A request the caller can fix or retry, in words that show nothing they sent. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  readonly forbidden: () => Error;
  readonly slowDown: (retryAfterSeconds: number) => Error;
  /** The id a replay reads by; a route whose first answer had none has nothing to replay. */
  readonly created: (id: string | null) => string;
  readonly tenantTimeZone: (tx: TenantTransaction, tenant: string) => Promise<string>;
  readonly recordConfig: typeof insertConfigVersion;
  readonly configHistory: typeof readConfigHistory;
  readonly membersWith: typeof membersWith;
  readonly notes: typeof notesPlatform;
  readonly tasks: TasksPlatform;
}

/** Everything the platform gives a module. The worker passes the same, and the parts it has no use for fail when used. */
export interface ModuleDependencies {
  readonly database: ModuleDatabase;
  readonly publicTenants: PublicTenants;
  /** The job sender, for the jobs a request queues (ADR 0009). */
  readonly jobs: JobSender;
  readonly files: FileService;
  /** A picture on a public page, found by an approved function (ADR 0071). */
  readonly publicFiles: PublicFiles;
  /** A clean file's bytes for a job, which the worker alone has the keys for. */
  readonly jobFiles: JobFiles;
  /** Keeps a job's output file; only the worker has it, and the API's fails when used. */
  readonly jobOutputs: JobOutputs;
  /** Stores the bytes of a file the database copied; only the worker has it, and the API's fails when used. */
  readonly jobCopies: JobCopies;
  readonly mail: Mail;
  /** The origin forms are framed from on a funder's website (ADR 0035), or null when none is configured. */
  readonly embedOrigin: string | null;
  /** Signs a person out of one tenant when an erasure ends their membership; only the API has it. */
  readonly auth: ErasureAuth;
  /** Whether funders may use their own CSS on the portal, which the operator decides (ADR 0046). */
  readonly portalCss: boolean;
  /** Whether this is a hosted demo, where anyone can sign in (ADR 0051). */
  readonly demo: boolean;
  readonly outbound: Outbound;
  readonly settings: ModuleSettings;
  readonly platform: PlatformHelpers;
  readonly log: PublicLog | undefined;
  /** Every module's party re-points, read when a merge runs: a module's own composition is built before the others'. */
  readonly repoints: () => readonly RepointParty<TenantTransaction>[];
  /** Every module's erasure contribution, read when a request runs, for what an erasure would keep. */
  readonly erasure: () => readonly ErasureContribution[];
  /** Every kind of record a tool lets go on a phone, read when a request runs, for the Field App. */
  readonly fieldSources: () => readonly FieldSource<TenantTransaction, MemberContext>[];
  /** Every route of the process, read when a request runs, for the tools an agent may be offered. */
  readonly routes: () => readonly Route[];
  readonly agents: AgentPlatform;
}

/** One module's answer to whether an active tenant has something of its own on show. It names nothing. */
export interface OpenToAll {
  readonly module: ReadyModuleId;
  readonly open: (slug: string) => Promise<boolean>;
}

/** A member's own dates, for their calendar link (ADR 0093). */
export interface CalendarSource {
  /** The route whose page shows them: the same member may read them, and no other. It takes no parameters. */
  readonly like: Extract<RouteContract, { audience: App }>;
  /** What is still to come. No entry names who a record is about. */
  readonly entries: (args: {
    readonly tx: TenantTransaction;
    readonly context: MemberContext;
  }) => Promise<readonly PathCalendarEntry[]>;
}

/** What one module adds to the platform. Each list may be left out. */
export interface ModuleComposition {
  readonly routes?: readonly Route[];
  /** Scope rule resolvers, by rule id. */
  readonly resolvers?: ScopeResolvers;
  /** The worker's handlers, attached whether or not any tenant has the module on. */
  readonly jobs?: readonly ModuleJob[];
  readonly erasure?: readonly ErasureContribution[];
  /** What stops a party being erased today, such as a legal hold (ADR 0070): any one is enough. */
  readonly holds?: readonly ErasureHold<TenantTransaction>[];
  readonly warehouse?: readonly WarehouseContribution[];
  /** The module's rows about a party, for the subject access walk (ADR 0027). */
  readonly subjectData?: readonly SubjectDataContribution[];
  /** The module's entry in the party merge (ADR 0025). */
  readonly repoints?: readonly RepointParty<TenantTransaction>[];
  /** The audit log's rules for the party an event is about, by action. */
  readonly subjectRules?: Readonly<Record<string, SubjectRule>>;
  /** What the agent endpoint is served from: connect's alone. */
  readonly agents?: AgentEndpoint;
  /** What the module answers about the tasks on its records (issue 179), for My tasks. */
  readonly taskOwners?: readonly TaskOwner[];
  /** The imports of data the module runs, for the page that lists them all (ADR 0067). */
  readonly imports?: readonly ImportContribution<TenantTransaction>[];
  /** The kinds of record the module lets go on a phone (ADR 0080), for the Field App. */
  readonly fieldSources?: readonly FieldSource<TenantTransaction, MemberContext>[];
  /** Whether the module has something anyone can read now, for the portal's front page. */
  readonly openToAll?: readonly OpenToAll[];
  /** The module's dates in a member's own calendar (ADR 0093). */
  readonly calendars?: readonly CalendarSource[];
  /** The module's records that are restricted to the people on them (ADR 0037). */
  readonly restricted?: readonly RestrictedRecord[];
}

export type ModuleFactory = (deps: ModuleDependencies) => ModuleComposition;
