// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Warehouse feeds through the whole API and the worker's run against the
// test database (#214, ADR 0061). A tenant admin sets up a PostgreSQL feed
// (with a recent sign-in) whose password is sealed and never read back,
// asks for a run, and the run, as app_worker reading through app_warehouse,
// writes the star-schema tables into a scratch schema of the test database,
// as the migrator, which stands in for the funder's own warehouse. The next
// run sends only what changed; a new destination gets everything; a wrong
// password fails in words; archiving wipes the credential.

import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { asWarehouseReader, createDatabase, withTenant } from '@pixel-scientists/db';
import { connectOutside, type OutsideClient } from '@pixel-scientists/db/outside';
import { financeWarehouse } from '@pixel-scientists/finance/server';
import { casesWarehouse } from '@pixel-scientists/cases/server';
import { connectWarehouse } from '@pixel-scientists/connect/server';
import { fieldWarehouse } from '@pixel-scientists/field/server';
import { finderWarehouse } from '@pixel-scientists/finder/server';
import { dcaWarehouse } from '@pixel-scientists/dca/server';
import { fundraisingWarehouse } from '@pixel-scientists/fundraising/server';
import { fundsWarehouse } from '@pixel-scientists/funds/server';
import { governanceWarehouse } from '@pixel-scientists/governance/server';
import { crmWarehouse } from '@pixel-scientists/crm/server';
import { assureWarehouse } from '@pixel-scientists/assure/server';
import { privacyWarehouse } from '@pixel-scientists/privacy/server';
import { engageWarehouse } from '@pixel-scientists/engage/server';
import { passportWarehouse } from '@pixel-scientists/passport/server';
import { atlasWarehouse } from '@pixel-scientists/atlas/server';
import { impactWarehouse } from '@pixel-scientists/impact/server';
import { partyPersonalData, partyWarehouse } from '@pixel-scientists/party/server';
import { membershipWarehouse } from '@pixel-scientists/membership/server';
import { peopleWarehouse } from '@pixel-scientists/people/server';
import { volunteersWarehouse } from '@pixel-scientists/volunteers/server';
import { moduleOfSchema } from '@pixel-scientists/domain/platform';
import { warehouseModelVersion } from '@pixel-scientists/domain/warehouse';
import type {
  FeedRun,
  WarehouseFeed,
  WarehouseFeeds,
  WarehousePersonalData,
} from '@pixel-scientists/domain/warehouse';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  connectionSettings,
  databaseSettings,
} from '../../../../../../packages/db/test/connect.ts';
import { addPerson } from '../../../../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn } from '../../../../../../packages/db/test/tenants.ts';
import { trustedTenantId } from '../../../../../../packages/db/src/tenant-context.ts';
import {
  answer,
  programmeBody,
  rowsOf,
  startProgrammeApi,
} from '../../../../test/programme-api.ts';
import type { ProgrammeApi } from '../../../../test/programme-api.ts';
import { events } from '../../../../test/settings-api.ts';
import { loadModuleSettings } from '../../../config.ts';
import { createEgressServer } from '../../../egress/server.ts';
import { formsWarehouse } from '../../../modules/forms-warehouse.ts';
import { grantsWarehouseWithPayments } from '../../../modules/grants-warehouse.ts';
import { openTunnel } from '../../../outbound/tunnel.ts';
import { SETTLE_MILLIS } from './changes.ts';
import { runFeed, scheduleRuns, type FeedRunDependencies } from './run.ts';
import { feedKeys } from './seal.ts';

vi.setConfig({ testTimeout: 60_000 });

const SECRET = 'feed-secret-for-tests-only-0123456789';
const settings = loadModuleSettings({
  TPS_WAREHOUSE_SECRET: SECRET,
  TPS_WAREHOUSE_PRIVATE_NETWORK: '1',
});

let t: ProgrammeApi;
let worker: ReturnType<typeof createDatabase<unknown>>;
const migrator = connectionSettings('migrator');
const schemas: string[] = [];

const target = (schema: string) => ({
  host: migrator.host,
  port: migrator.port,
  database: migrator.database,
  schema,
  user: 'migrator',
  tls: false,
});

async function asMigrator<T>(work: (client: OutsideClient) => Promise<T>): Promise<T> {
  const client = await connectOutside({
    address: migrator.host,
    serverName: undefined,
    port: migrator.port,
    database: migrator.database,
    user: migrator.user,
    password: migrator.password,
    tls: false,
    timeoutMillis: 30_000,
  });
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

const rows = (sql: string) => asMigrator(async (client) => (await client.query(sql)).rows);

beforeAll(async () => {
  t = await startProgrammeApi('41492', undefined, undefined, () => ({ settings }));
  const workerSettings = databaseSettings('app_worker', 2);
  worker = createDatabase<unknown>({
    host: workerSettings.host,
    port: workerSettings.port,
    database: workerSettings.database,
    password: workerSettings.password,
    role: 'app_worker',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });
}, 120_000);

afterAll(async () => {
  await asMigrator(async (client) => {
    for (const schema of schemas) await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  });
  await worker.destroy();
  await t.close();
});

it('connects to a database through the outgoing proxy', async () => {
  const proxy = createEgressServer({
    allowed: [{ host: 'warehouse.internal', under: false, port: migrator.port }],
    privateAddresses: true,
    resolve: () => Promise.resolve([migrator.host === 'localhost' ? '127.0.0.1' : migrator.host]),
    record: () => undefined,
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const at = { host: '127.0.0.1', port: (proxy.address() as AddressInfo).port };
  const warehouse = { host: 'warehouse.internal', port: migrator.port };
  const client = await connectOutside({
    address: warehouse.host,
    socket: await openTunnel(at, warehouse, 5_000),
    serverName: undefined,
    port: migrator.port,
    database: migrator.database,
    user: migrator.user,
    password: migrator.password,
    tls: false,
    timeoutMillis: 30_000,
  });
  expect((await client.query('SELECT $1::text AS said', ['through'])).rows).toEqual([
    { said: 'through' },
  ]);
  await client.end();
  proxy.close();
});

const deps = {
  contributions: [
    partyWarehouse,
    grantsWarehouseWithPayments,
    formsWarehouse,
    impactWarehouse,
    financeWarehouse,
    governanceWarehouse,
    crmWarehouse,
    assureWarehouse,
    privacyWarehouse,
    engageWarehouse,
    fundsWarehouse,
    volunteersWarehouse,
    fieldWarehouse,
    passportWarehouse,
    peopleWarehouse,
    membershipWarehouse,
    casesWarehouse,
    atlasWarehouse,
    connectWarehouse,
    finderWarehouse,
    dcaWarehouse,
    fundraisingWarehouse,
  ],
  personal: partyPersonalData,
  keys: settings.warehouse?.secret === undefined ? undefined : feedKeys(settings.warehouse.secret),
  hostingIdentity: false,
  privateNetwork: true,
  fetch: () => Promise.reject(new Error('No HTTP here.')),
  metadataFetch: () => Promise.reject(new Error('No HTTP here.')),
};

/** Runs the waiting run as the worker's job does: in the tenant's transaction, as app_worker. */
const work = (runId: string, over: Partial<FeedRunDependencies> = {}) =>
  withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
    runFeed(trx, { ...deps, ...over }, runId),
  );

/** The scan's look for feeds that are due, as the worker's job does it at `now`. */
const scan = (now: Date) =>
  withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
    scheduleRuns(trx, deps.contributions, now),
  );

const send = (
  path: string,
  body?: unknown,
  method: 'GET' | 'POST' | 'PUT' = 'POST',
  recent = true,
) => t.send(t.adminA, method, path, body, 'console', recent ? new Date() : null);

async function runNow(feed: WarehouseFeed): Promise<FeedRun> {
  const run = await answer<FeedRun>(send(`/console/warehouse/feeds/${feed.id}/runs`), 202);
  expect(run.status).toBe('waiting');
  await work(run.id);
  const { runs } = await answer<{ runs: FeedRun[] }>(
    send(`/console/warehouse/feeds/${feed.id}/runs`, undefined, 'GET'),
  );
  return runs[0] as FeedRun;
}

const postgresFeed = (schema: string, password = migrator.password) => ({
  name: 'Finance warehouse',
  kind: 'postgres',
  target: target(schema),
  credential: { kind: 'password', password },
  schedule: 'daily',
});

/** Every schema a compiled query names, wherever in it. */
function collectSchemas(node: unknown, into: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectSchemas(item, into);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  const { kind, schema } = node as { kind?: string; schema?: { name?: string } };
  if (kind === 'SchemableIdentifierNode' && schema?.name !== undefined) into.add(schema.name);
  for (const value of Object.values(node)) collectSchemas(value, into);
}

describe('warehouse feeds', () => {
  let feed: WarehouseFeed;
  const schema = `feed_${randomUUID().slice(0, 8)}`;
  schemas.push(schema);

  it('lists none at first, and says what this server allows', async () => {
    const listed = await answer<WarehouseFeeds>(send('/console/warehouse/feeds', undefined, 'GET'));
    expect(listed).toEqual({ feeds: [], server: { credentials: true, hostingIdentity: false } });
    const refused = await t.send(t.managerA, 'GET', '/console/warehouse/feeds');
    expect(refused.statusCode).toBe(403);
  });

  it('sets a feed up only after a recent sign-in, and keeps the password out of every answer and event', async () => {
    const stale = await send('/console/warehouse/feeds', postgresFeed(schema), 'POST', false);
    expect(stale.statusCode).toBe(403);
    feed = await answer<WarehouseFeed>(send('/console/warehouse/feeds', postgresFeed(schema)), 201);
    expect(feed).toMatchObject({ kind: 'postgres', credential: 'password', lastRun: null });
    expect(JSON.stringify(feed)).not.toContain(migrator.password);
    const created = await events(t.tenantA, 'platform.warehouse_feed.created');
    expect(created).toHaveLength(1);
    expect(JSON.stringify(created)).not.toContain(migrator.password);
    const hosted = await t.send(
      t.adminA,
      'POST',
      '/console/warehouse/feeds',
      {
        ...postgresFeed(schema),
        kind: 'bigquery',
        target: { project: 'example-project', dataset: 'fairfold' },
        credential: { kind: 'hosting' },
      },
      'console',
      new Date(),
    );
    expect(hosted.statusCode).toBe(409);
  });

  it('sends everything on the first run, then only what changed', async () => {
    const programme = await answer<{ id: string }>(
      t.send(t.managerA, 'POST', '/console/programmes', programmeBody()),
      201,
    );
    const first = await runNow(feed);
    expect(first).toMatchObject({ status: 'succeeded', whole: true, problem: null });
    expect(first.rows).toBeGreaterThan(0);
    const versions = await rows(
      `SELECT programme_id, title, is_current FROM "${schema}".dim_programme WHERE programme_id = '${programme.id}'`,
    );
    expect(versions).toEqual([
      { programme_id: programme.id, title: 'Community Spaces Fund', is_current: true },
    ]);
    expect(await rows(`SELECT model_version FROM "${schema}".fairfold_feed`)).toEqual([
      { model_version: warehouseModelVersion },
    ]);
    const waiting = await answer<FeedRun>(send(`/console/warehouse/feeds/${feed.id}/runs`), 202);
    const twice = await send(`/console/warehouse/feeds/${feed.id}/runs`);
    expect(twice.statusCode).toBe(409);
    await work(waiting.id);

    await answer(
      t.send(
        t.managerA,
        'PUT',
        `/console/programmes/${programme.id}`,
        programmeBody({ title: 'Second phase' }),
      ),
    );
    const second = await runNow(feed);
    expect(second).toMatchObject({ status: 'succeeded', whole: false });
    // The version it closed and the one it opened.
    expect(second.rows).toBeGreaterThanOrEqual(2);
    expect(
      await rows(
        `SELECT title, is_current FROM "${schema}".dim_programme WHERE programme_id = '${programme.id}' ORDER BY programme_sk`,
      ),
    ).toEqual([
      { title: 'Community Spaces Fund', is_current: false },
      { title: 'Second phase', is_current: true },
    ]);
    expect(
      await rows(
        `SELECT title FROM "${schema}".dim_programme_current WHERE programme_id = '${programme.id}'`,
      ),
    ).toEqual([{ title: 'Second phase' }]);

    const quiet = await runNow(feed);
    expect(quiet).toMatchObject({ status: 'succeeded', whole: false, rows: 0 });
  });

  it('sends everything again to a new destination, and fails in words on a wrong password', async () => {
    const moved = `feed_${randomUUID().slice(0, 8)}`;
    schemas.push(moved);
    feed = await answer<WarehouseFeed>(
      send(
        `/console/warehouse/feeds/${feed.id}`,
        { ...postgresFeed(moved), credential: null },
        'PUT',
      ),
    );
    const run = await runNow(feed);
    expect(run).toMatchObject({ status: 'succeeded', whole: true });
    expect((await rows(`SELECT count(*)::int AS n FROM "${moved}".dim_programme`))[0]).toEqual({
      n: expect.any(Number) as number,
    });

    await answer(
      send(`/console/warehouse/feeds/${feed.id}`, postgresFeed(moved, 'not-the-password'), 'PUT'),
    );
    expect(await runNow(feed)).toMatchObject({ status: 'failed', problem: 'signed_out' });
  });

  /** The database stamps a run with its own clock, so a test that moves the scan's moves this too. */
  const requestedAt = (run: string | undefined, at: Date) =>
    rowsOf(t.tenantA, 'UPDATE app.warehouse_run SET requested_at = $2 WHERE id = $1', [run, at]);

  it('gives a due feed a run on schedule, once', async () => {
    const tomorrow = new Date(Date.now() + 25 * 60 * 60_000);
    const due = await scan(tomorrow);
    expect(due).toHaveLength(1);
    await requestedAt(due[0], tomorrow);
    expect(await scan(tomorrow)).toEqual([]);
    await requestedAt(due[0], new Date());
    await work(due[0] ?? '');
  });

  it('gives up on a run that nothing has worked for an hour, and runs the feed again', async () => {
    const own = `feed_${randomUUID().slice(0, 8)}`;
    schemas.push(own);
    const other = await answer<WarehouseFeed>(
      send('/console/warehouse/feeds', { ...postgresFeed(own), name: 'Lost' }),
      201,
    );
    const [lost] = await scan(new Date());
    await requestedAt(lost, new Date(Date.now() - 59 * 60_000));
    expect(await scan(new Date())).toEqual([]);

    await requestedAt(lost, new Date(Date.now() - 25 * 60 * 60_000));
    const again = await scan(new Date());

    expect(again).toHaveLength(1);
    expect(again).not.toContain(lost);
    const [row] = await rowsOf<{ status: string; problem: string }>(
      t.tenantA,
      'SELECT status, problem FROM app.warehouse_run WHERE id = $1',
      [lost],
    );
    expect(row).toEqual({ status: 'failed', problem: 'internal' });
    await work(again[0] ?? '');
    await answer(send(`/console/warehouse/feeds/${other.id}/archive`));
  });

  it('sends soon after a change, reading only the tools that changed', async () => {
    // The clock the runs see: far enough on that every event so far has settled.
    let clock = Date.now() + SETTLE_MILLIS + 1000;
    const now = () => new Date(clock);
    const history = async () =>
      (
        await answer<{ runs: FeedRun[] }>(
          send(`/console/warehouse/feeds/${feed.id}/runs`, undefined, 'GET'),
        )
      ).runs;
    const moved = (feed.target as { schema: string }).schema;
    feed = await answer<WarehouseFeed>(
      send(
        `/console/warehouse/feeds/${feed.id}`,
        { ...postgresFeed(moved), schedule: 'changes' },
        'PUT',
      ),
    );
    expect(feed.schedule).toBe('changes');
    // A run asked for by hand reads every tool, and marks how far it read.
    const asked = await answer<FeedRun>(send(`/console/warehouse/feeds/${feed.id}/runs`), 202);
    await work(asked.id, { now });
    expect((await history())[0]).toMatchObject({ status: 'succeeded', read: { all: true } });

    // Nothing has changed since, so nothing is due.
    clock += 5 * 60_000;
    expect(await scan(now())).toEqual([]);

    // Events are dated by the database's own clock, so the mark is put back behind them.
    const rewind = () =>
      asMigratorIn(t.tenantA.id, async (client) => {
        await client.query('ALTER TABLE app.warehouse_run DISABLE TRIGGER keep_warehouse_run');
        await client.query(
          `UPDATE app.warehouse_run SET read_through = statement_timestamp()
           WHERE tenant_id = '${t.tenantA.id}' AND read_through IS NOT NULL`,
        );
        await client.query('ALTER TABLE app.warehouse_run ENABLE TRIGGER keep_warehouse_run');
      });
    await rewind();
    // Looking changes nothing, and neither does a list downloaded.
    expect(await scan(now())).toEqual([]);

    const programme = await answer<{ id: string }>(
      t.send(t.managerA, 'POST', '/console/programmes', programmeBody({ title: 'Youth work' })),
      201,
    );
    // Too new to count on yet: an event dated the same may still be on its way.
    expect(await scan(new Date())).toEqual([]);
    const [due, ...rest] = await scan(now());
    expect(rest).toEqual([]);
    await work(due ?? '', { now });
    const [sent] = await history();
    expect(sent).toMatchObject({
      reason: 'changes',
      status: 'succeeded',
      whole: false,
      read: { all: false, tools: ['grants'] },
    });
    expect(sent?.rows).toBeGreaterThan(0);
    expect(
      await rows(
        `SELECT title FROM "${moved}".dim_programme_current WHERE programme_id = '${programme.id}'`,
      ),
    ).toEqual([{ title: 'Youth work' }]);
    // The tools it did not read keep every row they had.
    expect(
      await rowsOf<{ n: number }>(
        t.tenantA,
        `SELECT count(*)::int AS n FROM app.warehouse_version
         WHERE table_name <> ALL ($1) AND valid_to IS NOT NULL AND valid_to = $2`,
        [['programme'], new Date(clock)],
      ),
    ).toEqual([{ n: 0 }]);

    // A day on, it reads every tool again whatever the audit log says.
    clock += 24 * 60 * 60_000;
    const [daily] = await scan(now());
    await work(daily ?? '', { now });
    expect((await history())[0]).toMatchObject({ reason: 'schedule', read: { all: true } });
  });

  it('is told of every other tool a tool reads, so a change there reads it again', async () => {
    const read = new Map<string, Set<string>>();
    await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
      asWarehouseReader(trx, async (reader) => {
        for (const { module, tables } of deps.contributions) {
          const seen = new Set<string>();
          read.set(module, seen);
          const watched = reader.withPlugin({
            transformQuery: ({ node }) => {
              collectSchemas(node, seen);
              return node;
            },
            transformResult: ({ result }) => Promise.resolve(result),
          });
          for (const table of Object.values(tables)) {
            await (table as (tx: unknown, tenant: unknown) => Promise<unknown>)(watched, {
              timezone: 'Europe/London',
              fiscalYearStartMonth: 4,
            });
          }
        }
      }),
    );
    for (const contribution of deps.contributions) {
      const others = [...(read.get(contribution.module) ?? [])]
        .map((schema) => moduleOfSchema(schema))
        .filter((module) => module !== contribution.module && module !== 'platform')
        .sort();
      const told = 'alsoReads' in contribution ? (contribution.alsoReads ?? []) : [];
      const untold = others.filter((other) => !told.includes(other));
      expect({ module: contribution.module, untold }).toEqual({
        module: contribution.module,
        untold: [],
      });
    }
    // Grants asks Payments only once an instalment has been sent to it, which none has here.
    expect(grantsWarehouseWithPayments.alsoReads).toEqual(['finance']);
  });

  describe('personal data (#368)', () => {
    const PERSONAL = '/console/warehouse/personal-data';
    const chosen = () => answer<WarehousePersonalData>(send(PERSONAL, undefined, 'GET'));
    const choose = (body: unknown, recent = true) => send(PERSONAL, body, 'PUT', recent);
    const own = `feed_${randomUUID().slice(0, 8)}`;
    schemas.push(own);
    const sentPeople = () =>
      rows(`SELECT person_id, given_name, email FROM "${own}".dim_person_details`);
    const waiting = () =>
      rowsOf<{ id: string; feed_id: string }>(
        t.tenantA,
        "SELECT id, feed_id FROM app.warehouse_run WHERE status = 'waiting'",
        [],
      );
    let personal: WarehouseFeed;
    let person: string;

    async function workWaiting(): Promise<string[]> {
      const found = await waiting();
      for (const run of found) await work(run.id);
      return found.map(({ feed_id }) => feed_id);
    }

    beforeAll(async () => {
      person = await asMigratorIn(t.tenantA.id, (client) =>
        addPerson(client, t.tenantA, { given_name: 'Asha', email: 'asha@example.org' }),
      );
      personal = await answer<WarehouseFeed>(
        send('/console/warehouse/feeds', { ...postgresFeed(own), name: 'Personal' }),
        201,
      );
    });

    it('is off until somebody chooses it, and then no feed or snapshot holds any', async () => {
      expect(await chosen()).toMatchObject({ allowed: false, choices: [] });
      expect(await runNow(personal)).toMatchObject({ status: 'succeeded', whole: true });
      expect(await rows(`SELECT to_regclass('"${own}".dim_person_details') AS found`)).toEqual([
        { found: null },
      ]);
      const snapshot = await send('/console/warehouse/snapshot', undefined, 'GET');
      expect(snapshot.body).not.toContain('asha@example.org');
      expect(snapshot.body).not.toContain('dim_person_details');
      expect(snapshot.body).not.toContain('personal data');
    });

    it('is refused without the permission, a recent sign-in or a yes to the warning', async () => {
      const yes = { allowed: true, understood: true };
      expect(
        (await t.send(t.managerA, 'PUT', PERSONAL, yes, 'console', new Date())).statusCode,
      ).toBe(403);
      expect((await t.send(t.managerA, 'GET', PERSONAL)).statusCode).toBe(403);
      expect((await choose(yes, false)).statusCode).toBe(403);
      expect((await choose({ allowed: true })).statusCode).toBe(400);
      expect(await chosen()).toMatchObject({ allowed: false, choices: [] });
    });

    it('goes out once chosen, with who chose it on record, and says so in the snapshot', async () => {
      const saved = await answer<WarehousePersonalData>(
        choose({ allowed: true, understood: true }),
      );
      expect(saved).toMatchObject({ allowed: true, choices: [{ allowed: true }] });
      expect((await choose({ allowed: true, understood: true })).statusCode).toBe(409);
      expect(await events(t.tenantA, 'platform.warehouse_personal_data.turned_on')).toHaveLength(1);

      expect(await workWaiting()).toContain(personal.id);
      expect(await sentPeople()).toContainEqual({
        person_id: person,
        given_name: 'Asha',
        email: 'asha@example.org',
      });
      const snapshot = await send('/console/warehouse/snapshot', undefined, 'GET');
      expect(snapshot.body).toContain('asha@example.org');
      expect(snapshot.body).toContain('-- This file holds personal data');
      const exported = await events(t.tenantA, 'platform.warehouse.exported');
      expect(JSON.stringify(exported)).toContain('app.warehouse_personal_choice.allowed');
      expect(JSON.stringify(exported)).not.toContain('asha@example.org');
      // Fairfold keeps no version of it.
      expect(
        await rowsOf<{ n: number }>(
          t.tenantA,
          "SELECT count(*)::int AS n FROM app.warehouse_version WHERE warehouse_version::text LIKE '%asha@example.org%'",
          [],
        ),
      ).toEqual([{ n: 0 }]);
    });

    it('is sent again when a detail changes, and not when none has', async () => {
      expect(await runNow(personal)).toMatchObject({ status: 'succeeded', rows: 0 });
      await asMigratorIn(t.tenantA.id, (client) =>
        client.query("UPDATE party.person SET given_name = 'Aisha' WHERE id = $1", [person]),
      );
      expect((await runNow(personal)).rows).toBeGreaterThan(0);
      expect(await sentPeople()).toContainEqual({
        person_id: person,
        given_name: 'Aisha',
        email: 'asha@example.org',
      });
    });

    it('leaves out somebody merged into another record', async () => {
      const kept = await asMigratorIn(t.tenantA.id, async (client) => {
        const survivor = await addPerson(client, t.tenantA, { given_name: 'Kept' });
        await client.query(
          "UPDATE party.party SET status = 'merged', merged_into = $2 WHERE id = $1",
          [person, survivor],
        );
        return survivor;
      });
      await runNow(personal);
      const ids = (await sentPeople()).map((row) => row['person_id']);
      expect(ids).toContain(kept);
      expect(ids).not.toContain(person);
    });

    it('empties the destination once turned off, a paused feed too, and keeps trying until it has', async () => {
      await answer(
        send(
          `/console/warehouse/feeds/${personal.id}`,
          { ...postgresFeed(own, 'not-the-password'), name: 'Personal', schedule: 'paused' },
          'PUT',
        ),
      );
      const saved = await answer<WarehousePersonalData>(choose({ allowed: false }));
      expect(saved.choices.map(({ allowed }) => allowed)).toEqual([false, true]);
      expect(await events(t.tenantA, 'platform.warehouse_personal_data.turned_off')).toHaveLength(
        1,
      );
      expect(await workWaiting()).toContain(personal.id);
      // The password was wrong, so the data is still there and the feed still owes a clearing.
      expect((await sentPeople()).length).toBeGreaterThan(0);
      await answer(
        send(
          `/console/warehouse/feeds/${personal.id}`,
          { ...postgresFeed(own), name: 'Personal', schedule: 'paused' },
          'PUT',
        ),
      );
      const soon = new Date(Date.now() + 61 * 60_000);
      await scan(soon);
      expect(await workWaiting()).toContain(personal.id);
      expect(await sentPeople()).toEqual([]);
      expect(
        await rows(`SELECT count(*)::int AS n FROM "${own}".dim_organisation_address`),
      ).toEqual([{ n: 0 }]);

      await scan(new Date(Date.now() + 3 * 60 * 60_000));
      expect(await workWaiting()).not.toContain(personal.id);
      const snapshot = await send('/console/warehouse/snapshot', undefined, 'GET');
      expect(snapshot.body).not.toContain('dim_person_details');
      await answer(send(`/console/warehouse/feeds/${personal.id}/archive`));
    });
  });

  it('archives a feed, wiping its password, and runs it no more', async () => {
    const archived = await answer<WarehouseFeed>(
      send(`/console/warehouse/feeds/${feed.id}/archive`),
    );
    expect(archived.archived).toBe(true);
    const sealed = await rowsOf<{ sealed: Buffer | null }>(
      t.tenantA,
      'SELECT sealed_credential AS sealed FROM app.warehouse_feed WHERE id = $1',
      [feed.id],
    );
    expect(sealed).toEqual([{ sealed: null }]);
    expect((await send(`/console/warehouse/feeds/${feed.id}/runs`)).statusCode).toBe(409);
    // This one and the personal data feed above.
    expect(await events(t.tenantA, 'platform.warehouse_feed.archived')).toHaveLength(3);
  });
});
