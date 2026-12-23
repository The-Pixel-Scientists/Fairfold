// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The changes agents proposed to a person's own record, against the test
// database (ADR 0082). Subject access, as app_worker, gives a party's and
// nobody else's. Erasure, as app_worker after the party is erased, empties
// them and closes one still waiting. A merge, as app_api, moves them to the
// survivor and back. The nightly job, as app_worker, marks what has run out
// and deletes what the tenant no longer keeps.

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { connect } from '../../../../packages/db/classification/connect.ts';
import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addAgentParts,
  agentSettingsRow,
  proposalRow,
  withTriggerOff,
  type AgentParts,
} from '../../../../packages/db/test/connect/fixtures.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { deliveryJobs, type DeliveryDependencies } from './delivery.ts';
import { connectErasure } from './erasure.ts';
import { connectRepoint } from './repoint.ts';
import { connectSubjectData, subjectTables } from './subject-data.ts';

const TABLE = 'connect.agent_proposal';
type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let api: Database;
let tenant: TestTenant;
let parts: AgentParts;
let person: string;
let bystander: string;

const inWorker = <T>(work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(tenant.id), work);
const inApi = <T>(work: (tx: Tx) => Promise<T>) =>
  withTenant(api, trustedTenantId(tenant.id), work);

const propose = (about: string | null, of = parts) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(
      client,
      TABLE,
      proposalRow(tenant, of, {
        tool: 'party_propose_person_details',
        subject_party_id: about,
        label: 'Ada Synthetic',
        was: '{"familyName":"Synthetic"}',
        change: '{"familyName":"Example"}',
        becomes: '{"familyName":"Example"}',
        agent_reason: 'Ada wrote to say so.',
      }),
    ),
  );

const stored = (id: string) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${TABLE} WHERE id = $1`,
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
    await addAgentParts(client, tenant),
    await addPerson(client, tenant),
    await addPerson(client, tenant),
  ]);
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe("changes agents proposed to a person's record", () => {
  it('go to them in a subject access answer, and to nobody else', async () => {
    const id = await propose(person);
    const data = await inWorker((tx) => connectSubjectData.subjectData(tx, person));
    expect(data[TABLE]).toHaveLength(1);
    const [row] = data[TABLE] ?? [];
    expect(row?.[`${TABLE}.id`]?.value).toBe(id);
    expect(row?.[`${TABLE}.agent_reason`]).toEqual({
      value: 'Ada wrote to say so.',
      sensitivity: 'personal',
    });
    const none = await inWorker((tx) => connectSubjectData.subjectData(tx, bystander));
    expect(none[TABLE]).toEqual([]);
  });

  it('are listed column for column as they are classified', () => {
    const map = connect[TABLE];
    expect(subjectTables[TABLE]).toEqual(
      Object.entries(map).map(([name, { sensitivity }]) => [name, sensitivity]),
    );
  });

  it('follow a merge to the survivor, and come back when it is undone', async () => {
    const id = await propose(person);
    const merge = { loserId: person, survivorId: bystander, kind: 'person' as const };
    const done = await inApi(async (tx) => {
      const moved = await connectRepoint.repoint(tx, merge);
      if (!moved.ok) throw new Error('The merge was refused.');
      const there = await tx
        .$extendTables<{ [TABLE]: { id: string; subject_party_id: string } }>()
        .selectFrom(TABLE)
        .select('subject_party_id')
        .where('id', '=', id)
        .executeTakeFirst();
      const back = await connectRepoint.restore(tx, { ...merge, rows: moved.rows });
      return { rows: moved.rows, there, back };
    });
    expect(done.rows).toContainEqual({ table: TABLE, rowId: id, change: 'repointed' });
    expect(done.there?.subject_party_id).toBe(bystander);
    expect(done.back.ok).toBe(true);
    expect(await stored(id)).toMatchObject({ subject_party_id: person });
  });

  it('are emptied when the person is erased, and one still waiting is closed', async () => {
    const waiting = await propose(person);
    const other = await propose(bystander);
    const subject = { givenName: null, familyName: null, email: null, accountId: null };
    // Not erased yet, so nothing goes.
    expect(
      await inWorker((tx) => connectErasure.erase(tx, [{ partyId: person, ...subject }])),
    ).toEqual({ [TABLE]: 0 });

    await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, parts.member, person),
    );
    const counts = await inWorker(async (tx) => {
      const subjects = (await partyErasureTarget(tx, person))?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return connectErasure.erase(tx, subjects);
    });
    expect(counts[TABLE]).toBeGreaterThan(0);
    expect(await stored(waiting)).toMatchObject({
      state: 'withdrawn',
      settled_by: null,
      label: 'erased',
      agent_reason: 'erased',
      change: {},
      was: {},
      becomes: {},
      note: null,
    });
    expect(await stored(other)).toMatchObject({
      state: 'waiting',
      agent_reason: 'Ada wrote to say so.',
    });
    await expect(propose(person)).rejects.toThrow(/erased/);
    expect(
      await inWorker((tx) => connectErasure.erase(tx, [{ partyId: person, ...subject }])),
    ).toEqual({ [TABLE]: 0 });
  });
});

describe('the nightly job', () => {
  const onHold = new Set<string>();
  const audited: { entityId: string; subjectPartyId?: string }[] = [];
  const job = 'the nightly run' as never;
  const jobs = deliveryJobs({
    now: () => new Date(),
    held: (_: Tx, people: readonly string[]) =>
      Promise.resolve(people.some((id) => onHold.has(id))),
    audit: (_: Tx, by: unknown, event: (typeof audited)[number]) => {
      expect(by).toBe(job);
      audited.push(event);
      return Promise.resolve();
    },
  } as unknown as DeliveryDependencies<never>);
  const age = (id: string, days: number) =>
    withTriggerOff('agent_proposal', 'check_agent_proposal', () =>
      asMigratorIn(tenant.id, (client) =>
        client.query(
          `UPDATE ${TABLE}
              SET created_at = created_at - make_interval(days => $2),
                  expires_at = expires_at - make_interval(days => $2),
                  settled_at = settled_at - make_interval(days => $2)
            WHERE id = $1`,
          [id, days],
        ),
      ),
    );

  it('marks what nobody decided in time, then deletes what is past its keeping', async () => {
    const [late, fresh] = [await propose(null), await propose(null)];
    await age(late, 20);
    await inWorker((tx) => jobs.sweep(tx, job));
    expect(await stored(late)).toMatchObject({ state: 'expired', settled_by: null });
    expect(await stored(fresh)).toMatchObject({ state: 'waiting' });

    await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'connect.agent_settings',
        agentSettingsRow(tenant, parts.member, { keep_proposals_days: 30 }),
      ),
    );
    await age(late, 29);
    await inWorker((tx) => jobs.sweep(tx, job));
    expect(await stored(late)).toBeDefined();
    await age(late, 2);
    await inWorker((tx) => jobs.sweep(tx, job));
    expect(await stored(late)).toBeUndefined();
    expect(await stored(fresh)).toBeDefined();
  });

  it('keeps what is about somebody under a legal hold until it is lifted', async () => {
    const held = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    const [kept, gone] = [await propose(held), await propose(bystander)];
    for (const id of [kept, gone]) await age(id, 20);
    await inWorker((tx) => jobs.sweep(tx, job));
    // Each one that ran out is in the audit log once, against whoever it is about.
    const ranOut = { before: 'waiting', after: 'expired' };
    expect(audited.filter(({ entityId }) => [kept, gone].includes(entityId))).toEqual(
      expect.arrayContaining(
        [
          [kept, held],
          [gone, bystander],
        ].map(([entityId, subjectPartyId]) => ({
          action: 'connect.agent_proposal.settled',
          entityId,
          subjectPartyId,
          changes: { [`${TABLE}.state`]: ranOut },
        })),
      ),
    );
    for (const id of [kept, gone]) await age(id, 400);
    onHold.add(held);
    await inWorker((tx) => jobs.sweep(tx, job));
    expect(await stored(kept)).toBeDefined();
    expect(await stored(gone)).toBeUndefined();
    expect(audited.filter(({ entityId }) => [kept, gone].includes(entityId))).toHaveLength(2);
    onHold.clear();
    await inWorker((tx) => jobs.sweep(tx, job));
    expect(await stored(kept)).toBeUndefined();
  });
});
