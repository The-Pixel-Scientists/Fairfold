// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Scottish and Northern Irish registers end to end (ADR 0031, migration
// 0418): the daily download, the lookups that read it, and what the routes
// say is set up. A current register is shared by every tenant, so each test
// works in one transaction that is rolled back, and no other test sees it.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { JobError } from '@pixel-scientists/db/jobs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../../packages/db/test/connect.ts';
import { addApplication } from '../../../../../packages/db/test/grants/application-fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { zipOf } from './fixtures/zip.test.ts';
import { registryHandlers } from './handlers.ts';
import { registryRefresh, type RefreshAuditEvent } from './refresh.ts';
import { registerRefresh, type RegisterUrls } from './register-download.ts';
import type { Tx } from './store.ts';

const file = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}.csv`, import.meta.url), 'utf8');

const URLS = {
  oscr: new URL('https://scotland.example.test/register'),
  oscrFormer: new URL('https://scotland.example.test/former'),
  ccni: new URL('https://ni.example.test/register'),
} satisfies RegisterUrls;

const answers = (): Record<string, () => Response> => ({
  // One comes zipped and one as text, as the regulators have each done.
  [URLS.oscr.href]: () =>
    new Response(new Uint8Array(zipOf([['CharityExport.csv', file('oscr-register')]])), {
      headers: { 'content-type': 'application/x-zip-compressed' },
    }),
  [URLS.oscrFormer.href]: () => csv(file('oscr-former-register')),
  [URLS.ccni.href]: () => csv(file('ccni-register')),
});
const csv = (body: string) => new Response(body, { headers: { 'content-type': 'text/csv' } });

let worker: ReturnType<typeof createDatabase<unknown>>;
let tenant: TestTenant;
let organisation: string;

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_worker', 2);
  worker = createDatabase<unknown>({
    host,
    port,
    database,
    password,
    role: 'app_worker',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });
  tenant = await createTestTenant();
  organisation = await asMigratorIn(tenant.id, async (client) => {
    const { parts } = await addApplication(client, tenant);
    for (const [scheme, identifier] of [
      ['GB-SC', 'SC999004'],
      ['GB-NIC', '199999'],
    ]) {
      await insertRow(client, 'party.organisation_identifier', {
        tenant_id: tenant.id,
        organisation_id: parts.organisation,
        scheme,
        identifier,
      });
    }
    await insertRow(client, 'app.tenant_module', {
      tenant_id: tenant.id,
      module: 'assure',
      enabled: true,
      updated_by_kind: 'operator',
    });
    return parts.organisation;
  });
}, 60_000);

afterAll(() => worker.destroy());

const UNDO = Symbol('undo');

/** `work` as the worker in the tenant, always rolled back. */
async function undone(work: (tx: Tx) => Promise<void>): Promise<void> {
  await withTenant(worker, trustedTenantId(tenant.id), async (tx) => {
    await work(tx);
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- rolls the transaction back; caught below
    throw UNDO;
  }).catch((error: unknown) => {
    if (error !== UNDO) throw error;
  });
}

const download = (tx: Tx, replies = answers(), urls: RegisterUrls = URLS, minimum = 1) =>
  registerRefresh({
    urls,
    fetcherFor: () => (url) => {
      const address = url instanceof Request ? url.url : String(url);
      return Promise.resolve((replies[address] ?? Response.error)());
    },
    fail: (code) => new JobError(code),
    minimum,
  })((work) => work(tx), { id: randomUUID(), data: {} });

const versions = async (tx: Tx) =>
  tx
    .$extendTables<{
      'assure.reference_list': { source: string; row_count: number; superseded_at: Date | null };
    }>()
    .selectFrom('assure.reference_list')
    .select(['source', 'row_count'])
    .where('source', 'in', ['oscr_register', 'ccni_register'])
    .where('superseded_at', 'is', null)
    .orderBy('source')
    .execute();

const events: RefreshAuditEvent[] = [];
const lookUp = (tx: Tx, registry: 'oscr' | 'ccni') =>
  registryRefresh({
    adapters: {},
    queueRefresh: () => Promise.resolve(null),
    fail: (code) => new JobError(code),
    audit: (_tx, _job, event) => {
      events.push(event);
      return Promise.resolve();
    },
  })(tx, {
    id: randomUUID(),
    data: { organisationId: organisation, registry },
    context: { requestId: randomUUID(), causingUserId: null },
  });

const lookups = (tx: Tx) =>
  registryHandlers({
    adapters: {},
    queueRefresh: () => Promise.resolve(null),
    notFound: () => new Error('not found'),
    refuse: (_status, detail) => new Error(detail),
  }).listOrganisationLookups({
    tx,
    context: undefined as never,
    input: { params: { organisationId: organisation } },
  });

describe('the register downloads', { timeout: 30_000 }, () => {
  it('load each register whole, and load nothing again when the files are the same', async () => {
    await undone(async (tx) => {
      await download(tx);
      const loaded = [
        { source: 'ccni_register', row_count: 2 },
        { source: 'oscr_register', row_count: 4 },
      ];
      expect(await versions(tx)).toEqual(loaded);
      await download(tx);
      expect(await versions(tx)).toEqual(loaded);
    });
  });

  it('keep the last good register when a download fails, and still load the other', async () => {
    await undone(async (tx) => {
      const down = { ...answers(), [URLS.oscr.href]: () => new Response('', { status: 503 }) };
      await expect(download(tx, down)).rejects.toMatchObject({ code: 'internal' });
      expect(await versions(tx)).toEqual([{ source: 'ccni_register', row_count: 2 }]);

      await download(tx);
      const page = () =>
        new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
      for (const bad of [page, () => csv('Something,Else\r\n1,2\r\n')]) {
        await expect(download(tx, { ...answers(), [URLS.ccni.href]: bad })).rejects.toMatchObject({
          code: 'precondition_failed',
        });
      }
      expect(await versions(tx)).toContainEqual({ source: 'ccni_register', row_count: 2 });
    });
  });

  it('do nothing where no address is set, and refuse a payload that is not theirs', async () => {
    await undone(async (tx) => {
      await download(tx, {}, {});
      expect(await versions(tx)).toEqual([]);
      await expect(
        registerRefresh({ urls: {}, fetcherFor: () => fetch, fail: (code) => new JobError(code) })(
          (work) => work(tx),
          { id: randomUUID(), data: { tenantId: tenant.id } },
        ),
      ).rejects.toMatchObject({ code: 'invalid_payload' });
    });
  });
});

describe('a lookup on a downloaded register', { timeout: 30_000 }, () => {
  it('is not set up until the register has loaded, and is then offered', async () => {
    await undone(async (tx) => {
      expect(await lookups(tx)).toMatchObject({
        neverLookedUp: [],
        notSetUp: ['charity_commission', 'companies_house', 'oscr', 'ccni'],
      });
      await expect(lookUp(tx, 'oscr')).rejects.toMatchObject({ code: 'precondition_failed' });
      await download(tx);
      expect(await lookups(tx)).toMatchObject({
        snapshots: [],
        neverLookedUp: ['oscr', 'ccni'],
        notSetUp: ['charity_commission', 'companies_house'],
      });
    });
  });

  it('copies a charity that has left the register, and says which download it came from', async () => {
    await undone(async (tx) => {
      await download(tx);
      await lookUp(tx, 'oscr');
      const { snapshots, neverLookedUp } = await lookups(tx);
      expect(neverLookedUp).toEqual(['ccni']);
      expect(snapshots).toEqual([
        expect.objectContaining({
          registry: 'oscr',
          identifier: 'SC999004',
          outcome: 'found',
          downloadedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
          details: {
            status: 'removed',
            registeredName: 'Invented Closed Trust',
            registeredAddress: null,
            registeredOn: '1992-01-01',
            removedOn: '2024-06-30',
            accounts: {
              periodEnd: '2023-12-31',
              income: { amountMinor: 90_000, currency: 'GBP' },
              expenditure: { amountMinor: 85_000, currency: 'GBP' },
            },
            accountsOverdue: null,
            officerCount: 0,
          },
        }),
      ]);
      expect(events.at(-1)).toMatchObject({
        action: 'assure.lookup.refreshed',
        subjectPartyId: organisation,
      });
    });
  });

  it('stores a number the register does not have as not found', async () => {
    await undone(async (tx) => {
      await download(tx);
      await lookUp(tx, 'ccni');
      expect((await lookups(tx)).snapshots).toEqual([
        expect.objectContaining({ registry: 'ccni', outcome: 'not_found', details: null }),
      ]);
    });
  });
});
