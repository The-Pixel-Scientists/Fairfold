// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Two funders for the tenant walk, on the whole API as app_api. The first
// holds the demo's data, so nearly every table has a row to ask for. The
// second has every tool on and one member of staff who holds every role, so
// whatever refuses them is not a missing permission.

import { randomBytes, randomUUID } from 'node:crypto';

import { apiBasePath, type RouteContract } from '@pixel-scientists/domain/api';
import { isRoleOf, roles, switchableModuleIds } from '@pixel-scientists/domain/platform';
import type { LightMyRequestResponse } from 'fastify';

import { writeDemo } from '../../../../packages/db/seed/demo.ts';
import { hollinsea } from '../../../../packages/db/seed/scenarios/demo/hollinsea.ts';
import { digitalDen } from '../../../../packages/db/seed/scenarios/demo/workspace.ts';
import { connectionSettings, withClient } from '../../../../packages/db/test/connect.ts';
import { settingRow } from '../../../../packages/db/test/membership/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { buildApp } from '../../src/app.ts';
import { newToken } from '../../src/auth/cookies.ts';
import { createAuth, loadAuthSettings } from '../../src/auth/index.ts';
import { loadConfig, Secret, type ModuleSettings } from '../../src/config.ts';
import { openDatabase } from '../../src/database.ts';
import type { Sender } from '../../src/email/sender.ts';
import { createLogger } from '../../src/logger.ts';
import { composeModules, delegatedAuthority } from '../../src/modules.ts';
import {
  approvalKinds,
  createWorkflowService,
  publishApprovalDecided,
} from '../../src/platform/approvals/index.ts';
import { createFileService, loadFileSettings } from '../../src/platform/files/index.ts';
import type { UploadStorage } from '../../src/platform/files/index.ts';
import type { Route } from '../../src/routes/register.ts';
import { fileTestSettings, smtpTestSettings, testAuth, testSession } from '../support.ts';
import { orderOf } from './order.ts';
import { addMissing, kept, nameOpenFunder, seatTrustee, STORED } from './missing.ts';
import type { MadeRequest } from './requests.ts';

export type MemberContract = Extract<RouteContract, { audience: 'console' | 'portal' }>;

export const keyOf = ({ method, path }: Pick<RouteContract, 'method' | 'path'>): string =>
  `${method} ${path}`;

export interface Caller {
  readonly tenant: TestTenant;
  readonly app: 'console' | 'portal';
  readonly userId: string;
  readonly membershipId: string;
  readonly headers: Readonly<Record<string, string>>;
}

const BANK_SECRET = 'synthetic-bank-details-secret-0123456789'; // gitleaks:allow
const versioned = (value: string) => ({
  current: 1,
  versions: new Map([[1, new Secret(value)]]),
});
const moduleSettings: ModuleSettings = {
  crm: { previewSecret: new Secret('synthetic-preview-secret-0123456789abcdef') },
  marketing: {
    suppression: versioned('synthetic-suppression-secret-0123456789ab'),
    unsubscribe: versioned('synthetic-unsubscribe-secret-0123456789ab'),
  },
  forms: {
    proofKey: new Secret('synthetic-forms-proof-key-0123456789abcdef'),
    hashKey: new Secret('synthetic-forms-hash-key-0123456789abcdef0'),
    difficulty: 8,
    noProof: true,
  },
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
  finance: { bankDetails: versioned(BANK_SECRET) },
  connect: { secret: versioned('synthetic-connect-secret-0123456789') },
};

/** Every console role there is, for a member no permission stops. */
export const everyConsoleRole = (Object.keys(roles) as (keyof typeof roles)[]).filter((role) =>
  isRoleOf(role, 'console'),
);

const sender: Sender = { send: () => Promise.resolve({ sent: true }) };

/** Storage that has a file under every key, so a download has bytes to send. */
const storage: Parameters<typeof createFileService>[1] = {
  put: () => Promise.resolve(),
  putStream: () => Promise.resolve(),
  get: (key) => Promise.resolve(new Blob([new Uint8Array(kept.get(key) ?? STORED)]).stream()),
};

/** Where files sent in parts wait, which takes every part and keeps none. */
const uploadStorage: UploadStorage = {
  begin: () => Promise.resolve('walk-upload'),
  putPart: () => Promise.resolve('"walk-part"'),
  complete: () => Promise.resolve(),
  abort: () => Promise.resolve(),
  get: (key) => storage.get(key),
  delete: () => Promise.resolve(),
};
export async function openWorld(port: string) {
  const { database: settings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: port,
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'silent' });
  const database = openDatabase(settings, logger);
  const jobs = await database.startJobs(() => undefined);
  const auth = testAuth();
  // The team and single sign-on routes use the auth module itself; the sessions are the stand-in's.
  const accounts = createAuth(
    loadAuthSettings({
      TPS_DEV: '1',
      TPS_DB_HOST: settings.host,
      TPS_AUTH_SECRET: newToken(),
      TPS_AUTH_BREACH_CHECK: 'off',
      TPS_DB_APP_AUTH_PASSWORD: connectionSettings('app_auth').password,
      TPS_CONSOLE_ORIGIN: 'https://console.example.org',
      TPS_PORTAL_ORIGIN: 'https://apply.example.org',
    }),
    { database: settings, log: logger, sender },
  );
  const files = createFileService(loadFileSettings(fileTestSettings()), storage, storage, {
    storage: uploadStorage,
    jobs,
  });
  const composed = composeModules({
    publicTenants: database.publicTenants,
    database,
    jobs,
    files,
    auth: accounts,
    mail: { sender, portalOrigin: 'https://apply.example.org' },
    settings: moduleSettings,
    agents: {
      consoleBase: 'https://console.example.org',
      accessLostSince: () => Promise.resolve(false),
    },
  });
  const api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    auth: auth.module,
    files,
    workflow: createWorkflowService(
      approvalKinds,
      publishApprovalDecided(jobs),
      delegatedAuthority,
    ),
    ...composed,
  });

  /** Signs an account in to a tenant, with a session row the database can check (ADR 0038). */
  async function signIn(
    tenant: TestTenant,
    app: 'console' | 'portal',
    account: { userId: string; membershipId: string; email?: string },
  ): Promise<Caller> {
    const hash = randomBytes(32);
    const now = new Date();
    if (app === 'console') {
      await withClient('migrator', (client) =>
        client.query(
          `INSERT INTO auth.session (user_id, token_hash, app, active_tenant_id, mfa_state,
                                     expires_at, reauthenticated_at)
           VALUES ($1, $2, 'console', $3, 'complete', now() + interval '1 hour', now())`,
          [account.userId, hash, tenant.id],
        ),
      );
    }
    const session = testSession({
      app,
      userId: account.userId,
      tenant: tenant.id,
      recentAuthAt: now,
      email: account.email ?? 'jo@example.org',
    });
    return { tenant, app, ...account, headers: auth.as({ app, session }, hash) };
  }

  /** A new member of a tenant with these roles, signed in. */
  async function join(
    tenant: TestTenant,
    app: 'console' | 'portal',
    held: readonly string[],
  ): Promise<Caller> {
    const userId = await createTestUser();
    const membershipId = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.membership', { tenant_id: tenant.id, user_id: userId, roles: held }),
    );
    return signIn(tenant, app, { userId, membershipId });
  }

  const run = randomBytes(4).toString('hex');
  const seeded = await withClient('migrator', (client) =>
    writeDemo(client, randomBytes(24).toString('base64url'), BANK_SECRET, {
      funder: { ...hollinsea, slug: `walk-${run}` },
      charity: { ...digitalDen, slug: `walk-charity-${run}` },
    }),
  );
  const first: TestTenant = { id: seeded.id, slug: seeded.slug };
  const order = orderOf(seeded.rows);
  await addMissing(first, order);
  const second = await createTestTenant();
  /** Undoes what a request may have changed about what a funder's staff can do. */
  const restore = (tenant: TestTenant): Promise<unknown> =>
    asMigratorIn(tenant.id, async (client) => {
      await client.query("DELETE FROM app.tenant_role WHERE key NOT LIKE 'custom\\_%'");
      await client.query(
        `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by_kind)
         SELECT $1, module, true, 'operator' FROM unnest($2::text[]) AS module
         ON CONFLICT (tenant_id, module) DO UPDATE
           SET enabled = true,
               updated_by = (SELECT id FROM app.membership WHERE tenant_id = $1 LIMIT 1)
         WHERE NOT tenant_module.enabled`,
        [tenant.id, [...switchableModuleIds]],
      );
    });
  const secondStaff = await join(second, 'console', everyConsoleRole);
  const secondApplicant = await join(second, 'portal', ['applicant', 'trustee']);
  await asMigratorIn(second.id, (client) => seatTrustee(client, second, secondApplicant));
  // Membership refuses anyone whose funder has not set it up before it looks for a record.
  await asMigratorIn(second.id, (client) =>
    insertRow(client, 'membership.setting', settingRow(second, secondStaff.membershipId)),
  );
  for (const tenant of [first, second]) await nameOpenFunder(tenant);
  await restore(first);
  await restore(second);

  return {
    routes: composed.routes.filter(
      (route): route is Route & { contract: MemberContract } =>
        route.contract.audience === 'console' || route.contract.audience === 'portal',
    ),
    first,
    order,
    second,
    secondStaff,
    secondApplicant,
    join,
    signIn,
    restore,

    /** Sends a route's request to `path`, as `caller` or signed out. */
    send(
      contract: MemberContract,
      path: string,
      made: MadeRequest,
      caller?: Caller,
    ): Promise<LightMyRequestResponse> {
      const query = new URLSearchParams();
      for (const [name, value] of Object.entries((made.query ?? {}) as Record<string, unknown>)) {
        for (const one of Array.isArray(value) ? (value as unknown[]) : [value]) {
          query.append(name, String(one));
        }
      }
      const raw = contract.body !== undefined && 'raw' in contract.body;
      const search = query.toString();
      return api.inject({
        method: contract.method,
        url: `${apiBasePath}${path}${search === '' ? '' : `?${search}`}`,
        headers: {
          ...caller?.headers,
          ...(contract.idempotent === true ? { 'idempotency-key': randomUUID() } : {}),
          ...(raw ? { 'content-type': 'application/octet-stream', 'file-name': 'probe.pdf' } : {}),
        },
        ...(raw
          ? { payload: STORED }
          : made.body === undefined
            ? {}
            : { payload: made.body as object }),
      });
    },

    async close(): Promise<void> {
      await api.close();
      // A job left waiting would stop the tests of rolling a migration back.
      await withClient('migrator', (client) =>
        client.query("DELETE FROM pgboss.job WHERE data ->> 'tenantId' = ANY($1)", [
          [first.id, second.id],
        ]),
      );
      await accounts.close();
      await database.close();
    },
  };
}

export type World = Awaited<ReturnType<typeof openWorld>>;
