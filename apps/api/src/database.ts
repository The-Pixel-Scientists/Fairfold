// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The API's one database connection pool, as the `app_api` role, through the
// client in packages/db. Only packages/db imports a database driver.

import {
  createDatabase,
  publicTenant,
  publicPortalCss,
  publicTenantLogo,
  withTenant,
  type Kysely,
  type PublicTenantRow,
  type MemberSource,
  type TenantId,
} from '@pixel-scientists/db';
import { startJobSender, stopJobSender, type JobSender } from '@pixel-scientists/db/jobs';
import type { LogoType } from '@pixel-scientists/domain/platform';
import type { FastifyBaseLogger } from 'fastify';

import type { Config } from './config.ts';
import { counterStore, type CounterStore, type UploadCounters } from './limits/store.ts';
import { readEmbedOrigins } from './public/embed-origins/read.ts';
import {
  readOpenRounds,
  readRoundChecks,
  type OpenRoundRow,
  type RoundCheckRow,
} from './public/programmes/open-rounds.ts';

/**
 * The transaction a request runs in, with its tenant set. A module types it to
 * its own schema with `tx.$extendTables<...>()` (ADR 0016).
 */
export type TenantTransaction = Parameters<Parameters<typeof withTenant<unknown, unknown>>[2]>[0];

/** Runs `work` in one transaction for `tenant`, which commits if `work` resolves. */
export type InTenant = <T>(
  tenant: TenantId,
  work: (tx: TenantTransaction) => Promise<T>,
  /** Whose reach the restricted records' policies check (ADR 0037); left out, none is reached. */
  member?: MemberSource,
) => Promise<T>;

/**
 * What the public routes read by slug, through ADR 0019's and ADR 0035's
 * functions: an active tenant's public face, logo, open rounds and embed
 * origins. No tenant is set on the connection, and a suspended, unknown or
 * malformed slug gives nothing.
 */
export interface PublicTenants {
  tenant(slug: string): Promise<PublicTenantRow | undefined>;
  logo(slug: string): Promise<{ logo: Buffer; logoType: LogoType } | undefined>;
  /** The CSS the funder wrote for its portal, as stored, or the draft that has the id. */
  portalCss(slug: string, draftId: string | null): Promise<string | undefined>;
  rounds(slug: string): Promise<readonly OpenRoundRow[]>;
  /** What each open round checks, in the same order. */
  roundChecks(slug: string): Promise<readonly RoundCheckRow[]>;
  embedOrigins(slug: string): Promise<readonly string[]>;
}

export function publicTenantsOn(db: Kysely<unknown>): PublicTenants {
  return {
    tenant: (slug) => publicTenant(db, slug),
    logo: (slug) => publicTenantLogo(db, slug),
    portalCss: (slug, draftId) => publicPortalCss(db, slug, draftId),
    rounds: (slug) => readOpenRounds(db, slug),
    roundChecks: (slug) => readRoundChecks(db, slug),
    embedOrigins: (slug) => readEmbedOrigins(db, slug),
  };
}

export interface ApiDatabase {
  /** Resolves if the database answers a trivial query, and rejects if it does not. */
  check(): Promise<void>;
  inTenant: InTenant;
  /** The `app_api` pool with no tenant set, for the approved functions the public routes call. */
  pool: Kysely<unknown>;
  /** For routes that need no session. */
  publicTenants: PublicTenants;
  /** The request limits' counters, in no tenant (S11-36). */
  requestLimits: CounterStore & UploadCounters;
  /** Starts the sender that routes queue jobs with (ADR 0009); asking again gives the same one. */
  startJobs(onError: (error: Error) => void): Promise<JobSender>;
  /** Closes the pool. */
  close(): Promise<void>;
}

export function openDatabase(settings: Config['database'], log: FastifyBaseLogger): ApiDatabase {
  const password = settings.password.reveal();
  // Problems that no request is waiting for, such as an idle connection that fails.
  const logProblem = (message: string, error: Error) => {
    log.error({ err: error }, message);
  };
  const db = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    role: 'app_api',
    password,
    tls: settings.tls,
    log: logProblem,
    applicationName: 'tps-api',
    // Long enough to read one page and open the next.
    idleTimeoutMillis: 60_000,
  });
  // The limits' counters get a small pool of their own, which gives up quickly, so
  // that a flood of requests being counted can never take the connections that tenant
  // transactions need (S11-36). Every request waits for its count and is refused
  // without one, so the pool keeps its connections between visitors: opening one
  // can take a small shared server seconds.
  const counters = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    role: 'app_api',
    password,
    tls: settings.tls,
    log: logProblem,
    applicationName: 'tps-api-limits',
    maxConnections: 4,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 600_000,
    statementTimeoutMillis: 2000,
    queryTimeoutMillis: 3000,
  });
  let jobs: Promise<JobSender> | undefined;
  return {
    async check() {
      // No tenant is set: the readiness probe reads no tenant data.
      await db.selectNoFrom((eb) => eb.lit(1).as('ok')).execute();
    },
    inTenant: (tenant, work, member) => withTenant(db, tenant, work, member),
    pool: db,
    publicTenants: publicTenantsOn(db),
    requestLimits: counterStore(counters),
    startJobs: (onError) => (jobs ??= startJobSender(db, onError)),
    close: async () => {
      if (jobs !== undefined) await stopJobSender(await jobs);
      await Promise.all([db.destroy(), counters.destroy()]);
    },
  };
}
