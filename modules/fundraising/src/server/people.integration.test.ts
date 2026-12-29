// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables of Fundraising that name a supporter, against the test
// database. Subject access, as app_worker, lists what is held about one of
// them and nobody else. A merge, as app_api, moves the loser's rows to the
// survivor, and an unmerge gives them back. Erasure, as app_worker after
// the party is erased, empties what staff and the donor wrote and keeps the
// money, with the name and address behind a claim HMRC may still ask about.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addStaff } from '../../../../packages/db/test/dca/fixtures.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import {
  askRow,
  claimLineRow,
  claimRow,
  declarationRow,
  giftRow,
  legacyRow,
  letterRow,
  paymentRow,
  paymentSourceRow,
  promiseRow,
} from '../../../../packages/db/test/fundraising/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { fundraisingErasure } from './erasure.ts';
import { fundraisingRepoint } from './repoint.ts';
import { fundraisingSubjectData, subjectTables } from './subject-data.ts';

/** The column that names the donor in each table that does. */
const NAMING = {
  'fundraising.gift': 'donor_party_id',
  'fundraising.promise': 'donor_party_id',
  'fundraising.ask': 'party_id',
  'fundraising.legacy': 'donor_party_id',
  'fundraising.declaration': 'donor_party_id',
  'fundraising.claim_line': 'donor_party_id',
  'fundraising.letter': 'donor_party_id',
} as const;

type Table = keyof typeof NAMING;
const tables = Object.keys(NAMING) as Table[];

/** One person's row in each table, and a second gift whose claim has gone to HMRC. */
type Rows = Readonly<Record<Table, string>> & {
  readonly claimedGift: string;
  readonly claimedLine: string;
  readonly claimedDeclaration: string;
  /** What a payment service said of the first gift. */
  readonly payment: string;
  /** Payments nobody has made a gift of: one by the same customer, one from the same address. */
  readonly unmatched: string;
  readonly byEmail: string;
  readonly source: string;
};

interface Fixture {
  readonly tenant: TestTenant;
  readonly member: string;
  readonly person: string;
  readonly rows: Rows;
  /** Gave the same, and is never erased. */
  readonly bystander: string;
  readonly theirs: Rows;
}

type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let api: Database;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  const { id: member } = await addStaff(tenant);
  return asMigratorIn(tenant.id, async (client) => {
    const insert = (table: string, row: Parameters<typeof insertRow>[2]) =>
      insertRow(client, `fundraising.${table}`, row);
    const person = await addPerson(client, tenant, {
      given_name: 'Ada',
      email: 'ada@example.org',
    });
    const bystander = await addPerson(client, tenant, {
      given_name: 'Grace',
      email: 'grace@example.org',
    });

    // One claim is made up at a time, so the first goes to HMRC before the second starts.
    const sent = await insert('claim', await claimRow(client, tenant, member));
    const addClaimed = async (donor: string) => {
      const gift = await insert('gift', giftRow(tenant, member, donor));
      const declaration = await insert(
        'declaration',
        declarationRow(tenant, member, donor, { keep_until: '2999-03-31' }),
      );
      const line = claimLineRow(tenant, member, { claim: sent, gift, declaration, donor });
      return {
        claimedGift: gift,
        claimedDeclaration: declaration,
        claimedLine: await insert('claim_line', line),
      };
    };
    const claimed = await addClaimed(person);
    const theirClaimed = await addClaimed(bystander);
    await client.query(
      `UPDATE fundraising.claim SET status = 'sent', sent_on = '2026-07-01' WHERE id = $1`,
      [sent],
    );
    await client.query(
      `UPDATE fundraising.claim_line SET keep_until = '2999-03-31' WHERE claim_id = $1`,
      [sent],
    );

    const source = await insert('payment_source', paymentSourceRow(tenant, member));
    const draft = await insert('claim', await claimRow(client, tenant, member));
    const add = async (donor: string, email: string) => {
      const wrote = { note: 'Synthetic note.' };
      const gift = await insert(
        'gift',
        giftRow(tenant, member, donor, {
          ...wrote,
          restriction: 'For the synthetic hall.',
          reference: 'A DONOR GIFT',
        }),
      );
      const declaration = await insert('declaration', declarationRow(tenant, member, donor));
      return {
        'fundraising.gift': gift,
        'fundraising.promise': await insert('promise', promiseRow(tenant, member, donor, wrote)),
        'fundraising.ask': await insert('ask', askRow(tenant, member, donor, wrote)),
        'fundraising.legacy': await insert(
          'legacy',
          legacyRow(tenant, member, { donor_party_id: donor }),
        ),
        'fundraising.declaration': declaration,
        'fundraising.claim_line': await insert(
          'claim_line',
          claimLineRow(tenant, member, { claim: draft, gift, declaration, donor }),
        ),
        'fundraising.letter': await insert('letter', letterRow(tenant, member, donor)),
        payment: await insert(
          'payment',
          paymentRow(tenant, source, {
            payer_ref: `cus_${donor}`,
            payer_name: '',
            payer_email: '',
            status: 'recorded',
            gift_id: gift,
            decided_at: '2026-06-02T09:00:00Z',
          }),
        ),
        // Nobody has said whose these are. One names the same customer, the other their address.
        unmatched: await insert(
          'payment',
          paymentRow(tenant, source, { payer_ref: `cus_${donor}`, payer_email: '' }),
        ),
        byEmail: await insert('payment', paymentRow(tenant, source, { payer_email: email })),
        source,
      };
    };
    const rows = { ...(await add(person, 'Ada@Example.org')), ...claimed };
    const theirs = { ...(await add(bystander, 'grace@example.org')), ...theirClaimed };
    return { tenant, member, person, rows, bystander, theirs };
  });
}

const inWorker = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(fixture.tenant.id), work);
const inApi = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(api, trustedTenantId(fixture.tenant.id), work);

const stored = (fixture: Fixture, table: Table | 'fundraising.payment') =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<Record<string, unknown> & { id: string }>(
      `SELECT * FROM ${table}`,
    );
    return new Map(rows.map((row) => [row.id, row]));
  });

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

describe('fundraisingSubjectData', { timeout: 60_000 }, () => {
  it('lists every column of the tables that name someone, which the worker may read', async () => {
    await asMigratorIn(a.tenant.id, async (client) => {
      for (const [table, { columns }] of Object.entries(subjectTables)) {
        const { rows } = await client.query<{ name: string; ok: boolean }>(
          `SELECT column_name AS name,
                  has_column_privilege('app_worker', $1, column_name, 'SELECT') AS ok
             FROM information_schema.columns WHERE table_schema || '.' || table_name = $1`,
          [table],
        );
        expect(columns.map(([name]) => name).toSorted()).toEqual(
          rows.map((row) => row.name).toSorted(),
        );
        expect(rows.filter((row) => !row.ok)).toEqual([]);
      }
    });
  });

  it('gives what somebody paid who has given nothing yet', async () => {
    const { payer, paid } = await asMigratorIn(a.tenant.id, async (client) => {
      const payer = await addPerson(client, a.tenant, { email: 'new@example.org' });
      const source = a.rows.source;
      const row = paymentRow(a.tenant, source, { payer_email: 'new@example.org' });
      return { payer, paid: await insertRow(client, 'fundraising.payment', row) };
    });
    const data = await inWorker(a, (tx) => fundraisingSubjectData.subjectData(tx, payer));
    expect(data['fundraising.payment']?.map((row) => row['fundraising.payment.id']?.value)).toEqual(
      [paid],
    );
  });

  it("gives what is held about one person, and nobody else's", async () => {
    const data = await inWorker(a, (tx) => fundraisingSubjectData.subjectData(tx, a.person));
    expect(Object.keys(data).toSorted()).toEqual(Object.keys(subjectTables).toSorted());
    // Those not yet a gift are theirs as well.
    expect(
      new Set(data['fundraising.payment']?.map((row) => row['fundraising.payment.id']?.value)),
    ).toEqual(new Set([a.rows.payment, a.rows.unmatched, a.rows.byEmail]));
    for (const table of tables) {
      const twice = ['fundraising.gift', 'fundraising.declaration', 'fundraising.claim_line'];
      expect(data[table], table).toHaveLength(twice.includes(table) ? 2 : 1);
      expect(data[table]?.map((row) => row[`${table}.id`]?.value)).toContain(a.rows[table]);
    }
    expect(data['fundraising.ask']?.[0]?.['fundraising.ask.note']).toEqual({
      value: 'Synthetic note.',
      sensitivity: 'personal',
    });

    const elsewhere = await inWorker(a, (tx) => fundraisingSubjectData.subjectData(tx, b.person));
    expect(Object.values(elsewhere).flat()).toEqual([]);
  });
});

describe('fundraisingRepoint', { timeout: 60_000 }, () => {
  it("moves the loser's rows to the survivor, and an unmerge gives them back", async () => {
    const survivor = await asMigratorIn(b.tenant.id, (client) => addPerson(client, b.tenant));
    const parties = { loserId: b.person, survivorId: survivor, kind: 'person' as const };
    const moved = await inApi(b, (tx) => fundraisingRepoint.repoint(tx, parties));
    if (!moved.ok) throw new Error('The merge was refused.');
    expect(moved.rows).toHaveLength(tables.length + 3);
    for (const table of tables) {
      const now = await stored(b, table);
      expect(now.get(b.rows[table])?.[NAMING[table]], table).toBe(survivor);
      expect(now.get(b.theirs[table])?.[NAMING[table]], table).toBe(b.bystander);
    }
    // HMRC was told a name and an address, and the claim still says so.
    expect((await stored(b, 'fundraising.claim_line')).get(b.rows.claimedLine)).toMatchObject({
      donor_party_id: survivor,
      last_name: 'Donor',
    });

    const restored = await inApi(b, (tx) =>
      fundraisingRepoint.restore(tx, { ...parties, rows: moved.rows }),
    );
    expect(restored).toMatchObject({ ok: true });
    for (const table of tables) {
      const now = await stored(b, table);
      expect(now.get(b.rows[table])?.[NAMING[table]], table).toBe(b.person);
    }
  });

  it('gives back what is left of a gift part of which was refunded after the merge', async () => {
    const { tenant, member } = b;
    const [loserId, survivorId, gift] = await asMigratorIn(tenant.id, async (client) => {
      const one = await addPerson(client, tenant);
      const other = await addPerson(client, tenant);
      const added = await insertRow(client, 'fundraising.gift', giftRow(tenant, member, one));
      return [one, other, added] as const;
    });
    const parties = { loserId, survivorId, kind: 'person' as const };
    const moved = await inApi(b, (tx) => fundraisingRepoint.repoint(tx, parties));
    if (!moved.ok) throw new Error('The merge was refused.');
    const [left, own] = await asMigratorIn(tenant.id, async (client) => {
      const add = (change: Parameters<typeof giftRow>[3]) =>
        insertRow(client, 'fundraising.gift', giftRow(tenant, member, survivorId, change));
      // Part of it went back twice, and each time what was left took its place.
      const leftOf = async (whole: string, amountMinor: number) => {
        await client.query(
          `UPDATE fundraising.gift
              SET status = 'voided', void_reason = 'refunded', voided_at = now(), voided_by = $2
            WHERE id = $1`,
          [whole, member],
        );
        return add({ replaces_id: whole, amount_minor: amountMinor });
      };
      return [await leftOf(await leftOf(gift, 4_000), 3_000), await add({})];
    });
    const restored = await inApi(b, (tx) =>
      fundraisingRepoint.restore(tx, { ...parties, rows: moved.rows }),
    );
    expect(restored).toMatchObject({ ok: true });
    const now = await stored(b, 'fundraising.gift');
    expect(now.get(gift)?.donor_party_id).toBe(loserId);
    expect(now.get(left)?.donor_party_id).toBe(loserId);
    expect(now.get(own)?.donor_party_id).toBe(survivorId);
  });

  it('gives back only the side of a record that a merge moved, where it names both people', async () => {
    const { tenant, member } = b;
    const { loser, survivor, legacies, letters } = await asMigratorIn(tenant.id, async (client) => {
      const one = await addPerson(client, tenant);
      const other = await addPerson(client, tenant);
      const legacy = (donor: string, contact: string) =>
        insertRow(
          client,
          'fundraising.legacy',
          legacyRow(tenant, member, { donor_party_id: donor, contact_party_id: contact }),
        );
      const letter = (donor: string, person: string) =>
        insertRow(
          client,
          'fundraising.letter',
          letterRow(tenant, member, donor, { person_id: person }),
        );
      return {
        loser: one,
        survivor: other,
        legacies: [await legacy(one, other), await legacy(other, one), await legacy(one, one)],
        letters: [await letter(one, other), await letter(other, one), await letter(one, one)],
      };
    });
    const parties = { loserId: loser, survivorId: survivor, kind: 'person' as const };
    const sides = async () => {
      const [wills, thanks] = [
        await stored(b, 'fundraising.legacy'),
        await stored(b, 'fundraising.letter'),
      ];
      return [
        ...legacies.map((id) => [wills.get(id)?.donor_party_id, wills.get(id)?.contact_party_id]),
        ...letters.map((id) => [thanks.get(id)?.donor_party_id, thanks.get(id)?.person_id]),
      ];
    };
    const before = await sides();

    const moved = await inApi(b, (tx) => fundraisingRepoint.repoint(tx, parties));
    if (!moved.ok) throw new Error('The merge was refused.');
    expect(new Set((await sides()).flat())).toEqual(new Set([survivor]));

    const restored = await inApi(b, (tx) =>
      fundraisingRepoint.restore(tx, { ...parties, rows: moved.rows }),
    );
    expect(restored).toMatchObject({ ok: true });
    expect(await sides()).toEqual(before);
  });
});

describe('fundraisingErasure', { timeout: 60_000 }, () => {
  const nothing = {
    'fundraising.ask': 0,
    'fundraising.promise': 0,
    'fundraising.legacy': 0,
    'fundraising.gift': 0,
    'fundraising.payment': 0,
    'fundraising.letter': 0,
    'fundraising.claim_line': 0,
    'fundraising.declaration': 0,
  };
  const all = async (rows: Rows) =>
    Promise.all(tables.map(async (table) => (await stored(a, table)).get(rows[table])));

  it('empties what was written once someone is erased, and never before', async () => {
    const subject = {
      partyId: a.person,
      givenName: null,
      familyName: null,
      email: null,
      accountId: null,
    };
    expect(await inWorker(a, (tx) => fundraisingErasure.erase(tx, [subject]))).toEqual(nothing);
    // What the law says stays is the same before and after.
    const lawful = ['fundraising.claim_line', 'fundraising.declaration'].map((table) => ({
      basis: 'gift_aid_records',
      table,
      count: 1,
      until: '2999-03-31',
    }));
    const keeps = () => inApi(a, async (tx) => fundraisingErasure.kept?.(tx, [a.person]));
    expect(await keeps()).toEqual(lawful);
    const before = await all(a.theirs);

    await asMigratorIn(a.tenant.id, (client) =>
      addErasureRequest(client, a.tenant, a.member, a.person),
    );
    const counts = await inWorker(a, async (tx) => {
      const subjects = (await partyErasureTarget(tx, a.person))?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return fundraisingErasure.erase(tx, subjects);
    });
    expect(counts).toEqual(
      Object.fromEntries([...tables.map((table) => [table, 1]), ['fundraising.payment', 3]]),
    );

    const row = async (table: Table, id = a.rows[table]) => (await stored(a, table)).get(id);
    expect(await row('fundraising.gift')).toMatchObject({
      note: '',
      restriction: '',
      reference: null,
      amount_minor: '5000',
    });
    // The entry stays, and no later payment is taken to be theirs.
    const payments = await stored(a, 'fundraising.payment');
    expect(payments.get(a.rows.payment)).toMatchObject({ payer_ref: null, amount_minor: '5000' });
    expect(payments.get(a.theirs.payment)?.payer_ref).toBe(`cus_${a.bystander}`);
    for (const id of [a.rows.unmatched, a.rows.byEmail]) {
      expect(payments.get(id)).toMatchObject({
        payer_name: '',
        payer_email: '',
        payer_ref: null,
        status: 'waiting',
        amount_minor: '5000',
      });
    }
    expect(payments.get(a.theirs.unmatched)?.payer_ref).toBe(`cus_${a.bystander}`);
    expect(payments.get(a.theirs.byEmail)).toMatchObject({ payer_email: 'grace@example.org' });
    expect(await row('fundraising.ask')).toMatchObject({
      name: 'Removed',
      note: '',
      next_step: '',
    });
    // Nobody can record a gift of theirs again, so nothing more is waited for.
    expect(await row('fundraising.promise')).toMatchObject({
      note: '',
      stopped_on: expect.any(Date) as Date,
    });
    expect(await row('fundraising.legacy')).toMatchObject({ estate_name: 'Name removed' });
    expect(await row('fundraising.letter')).toMatchObject({ subject: null, body: null });
    expect(await row('fundraising.declaration')).toMatchObject({ last_name: null, house: null });
    // A claim nobody has sent yet loses the gift. One that was sent keeps who it was from.
    expect(await row('fundraising.claim_line')).toBeUndefined();
    expect(await row('fundraising.claim_line', a.rows.claimedLine)).toMatchObject({
      last_name: 'Donor',
    });
    expect(await row('fundraising.declaration', a.rows.claimedDeclaration)).toMatchObject({
      last_name: 'Donor',
    });
    expect(await all(a.theirs)).toEqual(before);
    expect(await keeps()).toEqual(lawful);
    expect(await inWorker(a, (tx) => fundraisingErasure.erase(tx, [subject]))).toEqual(nothing);
  });

  it('lets nobody write about them again', async () => {
    const add = asMigratorIn(a.tenant.id, (client) =>
      insertRow(client, 'fundraising.gift', giftRow(a.tenant, a.member, a.person)),
    );
    await expect(add).rejects.toThrow(/erased party/);
    const pays = asMigratorIn(a.tenant.id, (client) =>
      client.query("UPDATE fundraising.payment SET payer_ref = 'cus_1' WHERE id = $1", [
        a.rows.payment,
      ]),
    );
    await expect(pays).rejects.toThrow(/erased party/);
  });
});
