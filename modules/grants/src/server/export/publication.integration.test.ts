// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The 360Giving build and the committed figures for a period, against the
// test database as app_api, each call in its own tenant transaction. Only
// accepted decisions released within the period count: an accepted decision
// that was recorded and not released never appears in the file or the
// figures. The days are the tenant's own, and another tenant's awards never
// reach this one's answers. The same functions run as app_worker in the
// preparation job and for Funding Map, so the last tests here run them as
// the worker: an award counts at the amount a variation changed it to, and
// not at all once its offer was taken back (migration 0555).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../../packages/db/test/connect.ts';
import {
  addReleased,
  addSubmission,
  decisionRow,
  publisherRow,
} from '../../../../../packages/db/test/grants/decision-fixtures.ts';
import { aVariationRequest } from '../../../../../packages/db/test/grants/variation-fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import type { Tx } from '../programme/tables.ts';
import { announcedAwards, publicationFigures, publicationThreeSixtyGiving } from './publication.ts';

interface Funder {
  readonly tenant: TestTenant;
  readonly programmes: readonly string[];
  readonly applications: readonly string[];
  readonly unreleasedApplication: string;
  readonly unreleasedProgramme: string;
  readonly today: string;
  readonly yesterday: string;
}

let db: ReturnType<typeof createDatabase<unknown>>;
let a: Funder;
let b: Funder;

const ALL = { start: '2000-01-01', end: '2100-12-31' };

const inTenant = <T>(tenant: TestTenant, work: (tx: Tx) => Promise<T>) =>
  withTenant(db, trustedTenantId(tenant.id), work);

async function fixture(): Promise<Funder> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    for (const module of ['grants', 'insight']) {
      await insertRow(client, 'app.tenant_module', {
        tenant_id: tenant.id,
        module,
        enabled: true,
        updated_by_kind: 'operator',
      });
    }
    await insertRow(client, 'grants.publisher_setting', publisherRow(tenant));
    const first = await addReleased(client, tenant);
    const second = await addReleased(client, tenant);
    const unreleased = await addSubmission(client, tenant);
    await insertRow(client, 'grants.decision', decisionRow(tenant, unreleased));
    const { rows } = await client.query<{ today: string; yesterday: string }>(
      `SELECT to_char(now() AT TIME ZONE timezone, 'YYYY-MM-DD') AS today,
              to_char(now() AT TIME ZONE timezone - interval '1 day', 'YYYY-MM-DD') AS yesterday
         FROM app.tenant WHERE id = $1`,
      [tenant.id],
    );
    return {
      tenant,
      programmes: [first.programme, second.programme],
      applications: [first.application, second.application],
      unreleasedApplication: unreleased.application,
      unreleasedProgramme: unreleased.programme,
      today: rows[0]?.today ?? '',
      yesterday: rows[0]?.yesterday ?? '',
    };
  });
}

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_api', 4);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  [a, b] = await Promise.all([fixture(), fixture()]);
}, 60_000);
afterAll(() => db.destroy());

describe('the committed figures', { timeout: 60_000 }, () => {
  it('sums the released awards of each programme, and never an unreleased decision', async () => {
    const answer = await inTenant(a.tenant, (tx) => publicationFigures(tx, ALL));

    expect(answer.status).toBe('figures');
    const rows = answer.status === 'figures' ? answer.rows : [];
    expect(rows.map((row) => row.programmeId).sort()).toEqual([...a.programmes].sort());
    for (const { programmeId, programmeTitle, ...rest } of rows) {
      expect(a.programmes).toContain(programmeId);
      expect(programmeTitle.length).toBeGreaterThan(0);
      expect(rest).toEqual({
        recipient: 'institution',
        currency: 'GBP',
        count: 1,
        amountMinor: 1_500_000,
      });
    }
    expect(JSON.stringify(rows)).not.toContain(a.unreleasedProgramme);
  });

  it("counts the days in the tenant's own time zone, both ends included", async () => {
    const day = (start: string, end: string) =>
      inTenant(a.tenant, (tx) => publicationFigures(tx, { start, end }));

    expect(await day(a.today, a.today)).toMatchObject({ rows: [{}, {}] });
    expect(await day(a.yesterday, a.today)).toMatchObject({ rows: [{}, {}] });
    expect(await day('2000-01-01', a.yesterday)).toEqual({ status: 'figures', rows: [] });
  });

  it('refuses a period that is not two real days', async () => {
    await expect(
      inTenant(a.tenant, (tx) =>
        publicationFigures(tx, { start: '2027-02-30', end: '2027-03-31' }),
      ),
    ).rejects.toThrow();
    await expect(
      inTenant(a.tenant, (tx) => publicationFigures(tx, { start: '2026-04-01', end: "x'; --" })),
    ).rejects.toThrow();
  });

  it('answers grants_off, and reads no row, when the tenant has grants off', async () => {
    const off = await createTestTenant();
    expect(await inTenant(off, (tx) => publicationFigures(tx, ALL))).toEqual({
      status: 'grants_off',
    });
  });

  it("keeps another tenant's awards out", async () => {
    const mine = await inTenant(a.tenant, (tx) => publicationFigures(tx, ALL));
    const theirs = await inTenant(b.tenant, (tx) => publicationFigures(tx, ALL));
    const ids = (answer: typeof mine) =>
      answer.status === 'figures' ? answer.rows.map((row) => row.programmeId) : [];

    expect(ids(mine).filter((id) => b.programmes.includes(id))).toEqual([]);
    expect(ids(theirs).filter((id) => a.programmes.includes(id))).toEqual([]);
  });
});

describe('the 360Giving file for a period', { timeout: 60_000 }, () => {
  it('holds the released awards only, with the funder and the recipient, and no unreleased decision', async () => {
    const answer = await inTenant(a.tenant, (tx) => publicationThreeSixtyGiving(tx, ALL));

    expect(answer.status).toBe('built');
    if (answer.status !== 'built') return;
    expect(answer.file.grants).toHaveLength(2);
    expect(answer.summary.grants).toBe(2);
    const text = JSON.stringify(answer.file);
    for (const application of a.applications) expect(text).toContain(application);
    expect(text).not.toContain(a.unreleasedApplication);
    expect(text).toContain('Northfield Community Trust');
  });

  it('holds nothing for a period with no release in it', async () => {
    const answer = await inTenant(a.tenant, (tx) =>
      publicationThreeSixtyGiving(tx, { start: '2000-01-01', end: a.yesterday }),
    );
    expect(answer).toMatchObject({ status: 'built', summary: { grants: 0 } });
  });

  it("answers no_publisher when the funder's details are not saved, grants_off when grants is off", async () => {
    const bare = await createTestTenant();
    await asMigratorIn(bare.id, (client) =>
      insertRow(client, 'app.tenant_module', {
        tenant_id: bare.id,
        module: 'grants',
        enabled: true,
        updated_by_kind: 'operator',
      }),
    );
    expect(await inTenant(bare, (tx) => publicationThreeSixtyGiving(tx, ALL))).toEqual({
      status: 'no_publisher',
    });

    const off = await createTestTenant();
    expect(await inTenant(off, (tx) => publicationThreeSixtyGiving(tx, ALL))).toEqual({
      status: 'grants_off',
    });
  });

  it("keeps another tenant's awards and funder out", async () => {
    const mine = await inTenant(a.tenant, (tx) => publicationThreeSixtyGiving(tx, ALL));
    const text = JSON.stringify(mine);
    for (const application of b.applications) expect(text).not.toContain(application);
    expect(text).not.toContain(b.unreleasedApplication);
  });
});

describe(
  'what the worker publishes for awards changed since they were made',
  { timeout: 60_000 },
  () => {
    let worker: ReturnType<typeof createDatabase<unknown>>;
    let tenant: TestTenant;
    let kept: string;
    let varied: string;
    let withdrawn: string;

    beforeAll(async () => {
      const { host, port, database, password } = databaseSettings('app_worker', 2);
      worker = createDatabase({
        host,
        port,
        database,
        password,
        role: 'app_worker',
        maxConnections: 2,
        applicationName: 'tps-db-tests',
      });
      tenant = await createTestTenant();
      const approval = await aVariationRequest(tenant);
      await asMigratorIn(tenant.id, async (client) => {
        for (const module of ['grants', 'insight']) {
          await insertRow(client, 'app.tenant_module', {
            tenant_id: tenant.id,
            module,
            enabled: true,
            updated_by_kind: 'operator',
          });
        }
        await insertRow(client, 'grants.publisher_setting', publisherRow(tenant));
        const member = await addMember(client, tenant, ['programme_manager']);
        kept = (await addReleased(client, tenant)).application;
        varied = (await addReleased(client, tenant)).application;
        withdrawn = (await addReleased(client, tenant)).application;
        const variation = await insertRow(client, 'grants.variation', {
          tenant_id: tenant.id,
          application_id: varied,
          reason: 'The project grew.',
          award_before_minor: 1_500_000,
          award_after_minor: 1_750_000,
          payments: JSON.stringify([]),
          approval_request_id: approval,
          created_by: member,
        });
        await client.query(
          "UPDATE grants.variation SET status = 'applied', settled_by = $2 WHERE id = $1",
          [variation, member],
        );
        for (const [status, day] of [
          ['under_offer', '2026-11-01'],
          ['offer_withdrawn', '2026-12-01'],
        ] as const) {
          await insertRow(client, 'grants.grant_status', {
            tenant_id: tenant.id,
            application_id: withdrawn,
            status,
            effective_on: day,
            recorded_by: member,
          });
        }
      });
    }, 60_000);
    afterAll(() => worker.destroy());

    const asWorker = <T>(work: (tx: Tx) => Promise<T>) =>
      withTenant(worker, trustedTenantId(tenant.id), work);

    it('sums each programme at the award after its variation, without an offer taken back', async () => {
      const answer = await asWorker((tx) => publicationFigures(tx, ALL));

      const rows = answer.status === 'figures' ? answer.rows : [];
      expect(rows.map((row) => [row.count, row.amountMinor]).sort()).toEqual([
        [1, 1_500_000],
        [1, 1_750_000],
      ]);
    });

    it('writes the 360Giving file the same way', async () => {
      const answer = await asWorker((tx) => publicationThreeSixtyGiving(tx, ALL));

      expect(answer.status).toBe('built');
      if (answer.status !== 'built') return;
      expect(answer.file.grants.map((grant) => grant.amountAwarded).sort()).toEqual([15000, 17500]);
      const text = JSON.stringify(answer.file);
      expect(text).toContain(kept);
      expect(text).toContain(varied);
      expect(text).not.toContain(withdrawn);
    });

    it('gives Funding Map the same awards', async () => {
      const awards = await asWorker((tx) => announcedAwards(tx, ALL));

      expect((awards ?? []).map((award) => award.amountMinor).sort()).toEqual([
        1_500_000, 1_750_000,
      ]);
    });
  },
);
