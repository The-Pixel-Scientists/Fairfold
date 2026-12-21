// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Governance's warehouse contribution (#356), against the test database. As
// app_api it reads one tenant's boards, seats, meetings, attendance,
// decisions, votes, the organisations a decision was about and the
// delegation rules, each with its group and day where the model asks, and
// nothing of another tenant's. As app_warehouse, the role a feed reads as,
// every reader runs on the columns migration 0389 grants.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asWarehouseReader } from '../../../../packages/db/src/operator.ts';
import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addGovernanceParts,
  attendanceRow,
  decisionRow,
  ruleRow,
  seatRow,
  voteRow,
  type GovernanceParts,
} from '../../../../packages/db/test/governance/fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { governanceWarehouse } from './warehouse.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly parts: GovernanceParts;
  readonly person: string;
  readonly decision: string;
  readonly organisation: string;
}

type Database = ReturnType<typeof createDatabase<unknown>>;

const calendar = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };

let api: Database;
let worker: Database;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addGovernanceParts(client, tenant);
    const person = await addPerson(client, tenant, { given_name: 'Ada' });
    const organisation = await addOrganisation(client, tenant);
    await insertRow(
      client,
      'governance.board_member',
      seatRow(tenant, parts, person, { role: 'Chair', started_on: '2025-04-01' }),
    );
    const decision = await insertRow(
      client,
      'governance.decision_record',
      decisionRow(tenant, parts, {
        body: 'Synthetic wording that stays behind.',
        votes_for: 1,
        votes_against: 0,
        votes_abstained: 0,
      }),
    );
    await insertRow(client, 'governance.vote', voteRow(tenant, decision, person));
    await insertRow(client, 'governance.decision_subject', {
      tenant_id: tenant.id,
      decision_id: decision,
      organisation_id: organisation,
    });
    await insertRow(
      client,
      'governance.meeting_attendance',
      attendanceRow(tenant, parts, person, { status: 'apologies' }),
    );
    await insertRow(
      client,
      'governance.delegation_rule',
      ruleRow(tenant, parts.member, {
        action: 'payment',
        ceiling_minor: 5_000_000,
        approvers: 2,
        ends_on: '2027-03-31',
        note: 'Synthetic note that stays behind.',
      }),
    );
    return { tenant, parts, person, decision, organisation };
  });
}

const tables = Object.keys(
  governanceWarehouse.tables,
) as (keyof typeof governanceWarehouse.tables)[];

/** Every table's rows in the fixture's tenant, read as `role`. */
async function read(fixture: Fixture, role: 'app_api' | 'app_warehouse') {
  const db = role === 'app_api' ? api : worker;
  return withTenant(db, trustedTenantId(fixture.tenant.id), async (tx: Tx) => {
    const all = async (reader: Tx) => {
      const out: Record<string, readonly Record<string, unknown>[]> = {};
      for (const table of tables) {
        out[table] = await governanceWarehouse.tables[table](reader, calendar);
      }
      return out;
    };
    return role === 'app_api' ? all(tx) : asWarehouseReader(tx, all);
  });
}

beforeAll(async () => {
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
  const asWorker = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: asWorker.host,
    port: asWorker.port,
    database: asWorker.database,
    password: asWorker.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 120_000);

afterAll(async () => {
  await api.destroy();
  await worker.destroy();
});

describe('governanceWarehouse', { timeout: 60_000 }, () => {
  it("reads the tenant's own governance, with each row's group and day", async () => {
    const rows = await read(a, 'app_api');
    const { board, meeting } = a.parts;

    expect(rows['governance_board']).toEqual([
      expect.objectContaining({ id: board, kind: 'Board', parent_id: null, archived_at: null }),
    ]);
    expect(rows['governance_seat']).toEqual([
      expect.objectContaining({
        board_id: board,
        person_id: a.person,
        role: 'Chair',
        started_on: '2025-04-01',
        ended_on: null,
      }),
    ]);
    expect(rows['governance_meeting']).toEqual([
      {
        id: meeting,
        board_id: board,
        title: 'Synthetic quarterly meeting',
        held_on: '2026-12-01',
        status: 'planned',
        minutes_approved_at: null,
      },
    ]);
    expect(rows['governance_attendance']).toEqual([
      expect.objectContaining({
        meeting_id: meeting,
        board_id: board,
        held_on: '2026-12-01',
        person_id: a.person,
        status: 'apologies',
      }),
    ]);
    expect(rows['governance_decision']).toEqual([
      {
        id: a.decision,
        board_id: board,
        meeting_id: meeting,
        title: 'Synthetic decision',
        outcome: 'Approved',
        decided_on: '2026-12-01',
        votes_for: 1,
        votes_against: 0,
        votes_abstained: 0,
      },
    ]);
    expect(rows['governance_vote']).toEqual([
      expect.objectContaining({
        decision_id: a.decision,
        board_id: board,
        decided_on: '2026-12-01',
        person_id: a.person,
        choice: 'for',
      }),
    ]);
    expect(rows['governance_decision_organisation']).toEqual([
      expect.objectContaining({ decision_id: a.decision, organisation_id: a.organisation }),
    ]);
    expect(rows['governance_delegation_rule']).toEqual([
      expect.objectContaining({
        action: 'payment',
        ceiling_minor: 5_000_000,
        currency: 'GBP',
        approvers: 2,
        holder_kind: 'role',
        holder_role: 'programme_manager',
        ends_on: '2027-03-31',
      }),
    ]);
    const text = JSON.stringify(rows);
    expect(text).not.toContain('stays behind');
    expect(text).not.toContain(b.parts.board);
    expect(text).not.toContain(b.person);
  });

  it('reads every table as app_warehouse, which a feed runs as', async () => {
    const asFeed = await read(a, 'app_warehouse');
    expect(asFeed).toEqual(await read(a, 'app_api'));
  });
});
