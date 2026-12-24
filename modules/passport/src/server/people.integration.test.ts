// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The passport tables that name a person, against the test database.
// Subject access, as app_worker, lists a person's places in the profile, in
// what was shared and in the copies matched to them, and nobody else's.
// Erasure, as app_worker after the party is erased, takes their name off
// both sides of a share and leaves the rest. A merge, as app_api, moves the
// loser's rows to the survivor, and a merged organisation's requests.

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  addFunderParts,
  addReceivedParts,
  requestRow,
  addShareParts,
  profilePersonRow,
  receivedPersonRow,
  sharePersonRow,
  type ReceivedParts,
} from '../../../../packages/db/test/passport/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { passportErasure } from './erasure.ts';
import { passportRepoint } from './repoint.ts';
import { passportSubjectData, subjectTables } from './subject-data.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly member: string;
  /** In the profile, in a share and matched in a received copy. */
  readonly person: string;
  /** The same, and never erased or merged. */
  readonly bystander: string;
  readonly held: ReceivedParts;
}

type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let api: Database;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const { member, share } = await addShareParts(client, tenant);
    const held = await addReceivedParts(client, tenant);
    const person = await addPerson(client, tenant, { given_name: 'Ada' });
    const bystander = await addPerson(client, tenant, { given_name: 'Grace' });
    for (const [position, id] of [person, bystander].entries()) {
      await insertRow(client, 'passport.profile_person', profilePersonRow(tenant, member, id));
      await insertRow(
        client,
        'passport.share_person',
        sharePersonRow(tenant, share, id, { position }),
      );
      await insertRow(
        client,
        'passport.received_person',
        receivedPersonRow(tenant, held.received, { position, person_id: id, matched_by: member }),
      );
    }
    return { tenant, member, person, bystander, held };
  });
}

const inWorker = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(fixture.tenant.id), work);
const inApi = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(api, trustedTenantId(fixture.tenant.id), work);

const stored = (fixture: Fixture, table: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ person_id: string; name: string | null }>(
      `SELECT * FROM ${table}`,
    );
    return rows;
  });

const subject = (partyId: string) => ({
  partyId,
  givenName: null,
  familyName: null,
  email: null,
  accountId: null,
});

const NAMED = ['passport.share_person', 'passport.received_person'] as const;

beforeAll(async () => {
  const workerSettings = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: workerSettings.host,
    port: workerSettings.port,
    database: workerSettings.database,
    password: workerSettings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  const apiSettings = databaseSettings('app_api', 4);
  api = createDatabase<unknown>({
    host: apiSettings.host,
    port: apiSettings.port,
    database: apiSettings.database,
    password: apiSettings.password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 120_000);

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe('passportSubjectData', { timeout: 60_000 }, () => {
  it('lists every column of the tables that name a person', () =>
    asMigratorIn(a.tenant.id, async (client) => {
      for (const [table, { columns }] of Object.entries(subjectTables)) {
        const { rows } = await client.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns
            WHERE table_schema || '.' || table_name = $1`,
          [table],
        );
        expect([...columns].sort(), table).toEqual(rows.map((row) => row.column_name).sort());
      }
    }));

  it("gives a person's rows on both sides of a share, and nobody else's", async () => {
    const data = await inWorker(a, (tx) => passportSubjectData.subjectData(tx, a.person));
    expect(Object.keys(data).sort()).toEqual(Object.keys(subjectTables).sort());
    for (const rows of Object.values(data)) expect(rows).toHaveLength(1);
    expect(data['passport.share_person']?.[0]?.['passport.share_person.name']).toEqual({
      value: 'Ada Example',
      sensitivity: 'personal',
    });
    expect(data['passport.profile_person']?.[0]?.['passport.profile_person.role']).toEqual({
      value: 'Treasurer',
      sensitivity: 'internal',
    });
    const other = await inWorker(a, (tx) => passportSubjectData.subjectData(tx, b.person));
    expect(Object.values(other).flat()).toEqual([]);
  });
});

describe('passportRepoint', { timeout: 60_000 }, () => {
  it("moves the loser's rows to the survivor, and nothing in another tenant", async () => {
    const survivor = await asMigratorIn(b.tenant.id, (client) => addPerson(client, b.tenant));
    const result = await inApi(b, (tx) =>
      passportRepoint.repoint(tx, { loserId: b.person, survivorId: survivor, kind: 'person' }),
    );
    expect(result.ok && result.rows.map(({ table }) => table)).toEqual(Object.keys(subjectTables));
    for (const table of Object.keys(subjectTables)) {
      const people = (await stored(b, table)).map((row) => row.person_id);
      expect(people.sort()).toEqual([b.bystander, survivor].sort());
      expect((await stored(a, table)).some((row) => row.person_id === a.person)).toBe(true);
    }
    // Both now have an open place in the profile, so the loser's stays; what was shared moves.
    const again = await inApi(b, (tx) =>
      passportRepoint.repoint(tx, { loserId: b.bystander, survivorId: survivor, kind: 'person' }),
    );
    expect(again.ok && again.rows.map(({ table }) => table)).toEqual([...NAMED]);
    // Undone, what this merge moved goes back and what the first moved stays.
    const undo = await inApi(b, (tx) =>
      passportRepoint.restore(tx, {
        loserId: b.bystander,
        survivorId: survivor,
        kind: 'person',
        rows: again.ok ? again.rows : [],
      }),
    );
    expect(undo).toEqual(again);
    for (const table of Object.keys(subjectTables)) {
      const people = (await stored(b, table)).map((row) => row.person_id);
      expect(people.sort()).toEqual([b.bystander, survivor].sort());
    }
  });

  it("takes a merged organisation's requests to the one that is kept", async () => {
    const survivor = await asMigratorIn(b.tenant.id, (client) => addOrganisation(client, b.tenant));
    const result = await inApi(b, (tx) =>
      passportRepoint.repoint(tx, {
        loserId: b.held.organisation,
        survivorId: survivor,
        kind: 'organisation',
      }),
    );
    expect(result).toEqual({
      ok: true,
      rows: [{ table: 'passport.profile_request', rowId: b.held.request, change: 'repointed' }],
    });
  });
});

describe('passportErasure', { timeout: 60_000 }, () => {
  it('clears nothing until the party is erased', async () => {
    expect(await inWorker(a, (tx) => passportErasure.erase(tx, [subject(a.person)]))).toEqual({
      'passport.share_person': 0,
      'passport.received_person': 0,
      'passport.profile_request': 0,
      'passport.received_profile': 0,
    });
  });

  it("takes an erased person's name off both sides of a share, and keeps what they did", async () => {
    await asMigratorIn(a.tenant.id, (client) =>
      addErasureRequest(client, a.tenant, a.member, a.person),
    );
    const counts = await inWorker(a, async (tx) => {
      const target = await partyErasureTarget(tx, a.person);
      const subjects = target?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return passportErasure.erase(tx, subjects);
    });
    expect(counts).toMatchObject({ 'passport.share_person': 1, 'passport.received_person': 1 });
    for (const table of NAMED) {
      const rows = await stored(a, table);
      expect(rows.find((row) => row.person_id === a.person)).toMatchObject({
        name: null,
        role: 'Treasurer',
      });
      expect(rows.find((row) => row.person_id === a.bystander)?.name).toBe('Ada Example');
    }
    const again = await inWorker(a, (tx) => passportErasure.erase(tx, [subject(a.person)]));
    expect(again).toMatchObject({ 'passport.share_person': 0, 'passport.received_person': 0 });
  });

  it("clears an erased organisation's contact details and names, and cancels what it was asked", async () => {
    const tenant = await createTestTenant();
    const content = {
      name: 'Synthetic community trust',
      details: null,
      contact: {
        email: 'hello@trust.example',
        phone: null,
        website: null,
        addressLine1: '1 Synthetic Street',
        addressLine2: null,
        town: 'Harbourton',
        postcode: 'NE1 7RU',
        country: 'GB',
      },
      figures: [],
      bank: [{ accountName: 'Ada Example', bankName: 'Synthetic Bank', lastFour: '0000' }],
      extraDetails: [{ label: 'Step-free', answer: 'Ask Ada' }],
    };
    const parts = await asMigratorIn(tenant.id, async (client) => {
      const held = await addReceivedParts(client, tenant, {
        shared_content: JSON.stringify(content),
      });
      const { member, organisation, received } = held;
      const matched = await addPerson(client, tenant);
      for (const [position, person_id] of [null, matched].entries()) {
        await insertRow(
          client,
          'passport.received_person',
          receivedPersonRow(tenant, received, { position, person_id }),
        );
      }
      await insertRow(client, 'passport.profile_request', requestRow(tenant, member, organisation));
      await addFunderParts(client, tenant);
      await addErasureRequest(client, tenant, member, organisation);
      return held;
    });
    const counts = await withTenant(worker, trustedTenantId(tenant.id), async (tx) => {
      const target = await partyErasureTarget(tx, parts.organisation);
      const subjects = target?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return passportErasure.erase(tx, subjects);
    });
    const rows = await asMigratorIn(tenant.id, async (client) => ({
      copies: (await client.query('SELECT shared_content FROM passport.received_profile')).rows,
      names: (await client.query('SELECT name FROM passport.received_person')).rows,
      requests: (
        await client.query<{ status: string; mine: boolean }>(
          'SELECT status, organisation_id = $1 AS mine FROM passport.profile_request',
          [parts.organisation],
        )
      ).rows,
    }));
    expect(rows.copies).toEqual([
      { shared_content: { ...content, contact: null, bank: null, extraDetails: null } },
    ]);
    expect(rows.names).toEqual([{ name: null }, { name: null }]);
    expect(rows.requests.filter(({ mine }) => mine).map(({ status }) => status)).not.toContain(
      'open',
    );
    // The other organisation's request is still waiting.
    expect(rows.requests.filter(({ mine }) => !mine)).toEqual([{ status: 'open', mine: false }]);
    expect(counts).toMatchObject({ 'passport.received_profile': 1, 'passport.received_person': 2 });
  });
});
