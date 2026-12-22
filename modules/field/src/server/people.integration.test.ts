// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's rows that name a party, against the test database.
// Subject access, as app_worker, gives a party's packets and sends and
// nobody else's. Erasure, as app_worker after the party is erased, drops
// the answers still waiting and closes what is out. A merge, as app_api,
// moves the rows to the survivor and back.

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import {
  addFieldParts,
  packetRow,
  submissionRow,
  type FieldParts,
} from '../../../../packages/db/test/field/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { fieldErasure } from './erasure.ts';
import { fieldRepoint } from './repoint.ts';
import { fieldSubjectData } from './subject-data.ts';

type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let api: Database;
let tenant: TestTenant;
let parts: FieldParts;
let person: string;
let bystander: string;

const inWorker = <T>(work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(tenant.id), work);
const inApi = <T>(work: (tx: Tx) => Promise<T>) =>
  withTenant(api, trustedTenantId(tenant.id), work);

/** A record out about the party, and another whose answers wait for a person. */
const addWork = (about: string) =>
  asMigratorIn(tenant.id, async (client) => {
    const change = { subject_party_id: about, base: { findings: 'x'.repeat(43) } };
    const out = await insertRow(client, 'field.packet', packetRow(tenant, parts, change));
    const back = await insertRow(client, 'field.packet', packetRow(tenant, parts, change));
    const waiting = await insertRow(
      client,
      'field.submission',
      submissionRow(tenant, parts, back, {
        subject_party_id: about,
        status: 'waiting',
        answers: { findings: 'Ada was there.' },
        changed: ['findings'],
        clashed: ['findings'],
      }),
    );
    return { out, back, waiting };
  });

const stored = (table: string, id: string) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${table} WHERE id = $1`,
      [id],
    );
    return rows[0];
  });

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host,
    port,
    database,
    password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  const asApi = databaseSettings('app_api', 4);
  api = createDatabase<unknown>({
    host: asApi.host,
    port: asApi.port,
    database: asApi.database,
    password: asApi.password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  tenant = await createTestTenant();
  [parts, person, bystander] = await asMigratorIn(tenant.id, async (client) => [
    await addFieldParts(client, tenant),
    await addPerson(client, tenant),
    await addPerson(client, tenant),
  ]);
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe('a party in the Field App', { timeout: 60_000 }, () => {
  it('gets what was out about them, and the answers that wait, in their subject access file', async () => {
    const work = await addWork(person);
    const data = await inWorker((tx) => fieldSubjectData.subjectData(tx, person));
    expect(data['field.packet']?.map((row) => row['field.packet.id']?.value).sort()).toEqual(
      [work.out, work.back].sort(),
    );
    expect(data['field.submission']?.[0]?.['field.submission.answers']).toEqual({
      value: { findings: 'Ada was there.' },
      sensitivity: 'personal',
    });
    const none = await inWorker((tx) => fieldSubjectData.subjectData(tx, bystander));
    expect(Object.values(none).flat()).toEqual([]);
  });

  it('takes their rows along when two records are merged, and back when that is undone', async () => {
    const [loser, survivor] = await asMigratorIn(tenant.id, async (client) => [
      await addPerson(client, tenant),
      await addPerson(client, tenant),
    ]);
    const merge = { loserId: loser, survivorId: survivor, kind: 'person' as const };
    const work = await addWork(merge.loserId);
    const moved = await inApi((tx) => fieldRepoint.repoint(tx, merge));
    const rows = moved.ok ? moved.rows : [];
    expect(rows.map(({ rowId }) => rowId).sort()).toEqual(
      [work.out, work.back, work.waiting].sort(),
    );
    expect(await stored('field.packet', work.out)).toMatchObject({ subject_party_id: survivor });
    const back = await inApi((tx) => fieldRepoint.restore(tx, { ...merge, rows }));
    expect(back.ok).toBe(true);
    expect(await stored('field.submission', work.waiting)).toMatchObject({
      subject_party_id: loser,
    });
  });

  it('leaves no answer behind once erased, and is never given another', async () => {
    const work = await addWork(person);
    const other = await addWork(bystander);
    const subject = { givenName: null, familyName: null, email: null, accountId: null };
    // Not erased yet, so nothing goes.
    expect(
      await inWorker((tx) => fieldErasure.erase(tx, [{ partyId: person, ...subject }])),
    ).toEqual({ 'field.packet': 0, 'field.submission': 0 });

    await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, parts.member, person),
    );
    const counts = await inWorker(async (tx) => {
      const subjects = (await partyErasureTarget(tx, person))?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return fieldErasure.erase(tx, subjects);
    });
    expect(counts['field.submission']).toBe(2);
    expect(await stored('field.submission', work.waiting)).toMatchObject({
      status: 'discarded',
      answers: {},
    });
    const out = await stored('field.packet', work.out);
    expect(out).toMatchObject({ base: {} });
    expect(out?.['closed_at']).not.toBeNull();
    expect(await stored('field.submission', other.waiting)).toMatchObject({ status: 'waiting' });
    await expect(addWork(person)).rejects.toThrow(/erased/);
    expect(
      await inWorker((tx) => fieldErasure.erase(tx, [{ partyId: person, ...subject }])),
    ).toEqual({ 'field.packet': 0, 'field.submission': 0 });
  });
});
