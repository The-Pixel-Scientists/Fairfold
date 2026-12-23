// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's part in re-applying the erasure ledger (migration 0438,
// ADR 0027, ADR 0081): a restored backup brings back what was erased since it
// was taken, both for a person in CRM and for a client who is in no other
// tool, whose own ledger row is the only thing left that says so.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { caseRow, clientRow, serviceRow } from '../cases/fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../tenants.ts';
import { inRestoreMode, ledgerRow } from './fixtures.ts';

let tenant: TestTenant;
let member: string;
let service: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    member = await addMember(client, tenant);
    service = await insertRow(client, 'cases.service', serviceRow(tenant, member));
  });
}, 60_000);

/** A client with one open case, as a dump taken before the erasure leaves them. */
async function restored(client: pg.ClientBase, person: string | null) {
  const id = await insertRow(
    client,
    'cases.client',
    clientRow(tenant, member, { person_id: person }),
  );
  const caseId = await insertRow(
    client,
    'cases.case',
    caseRow(tenant, { member, service, client: id }, { state: 'open', opened_on: '2026-11-09' }),
  );
  return { client: id, caseId };
}

const nameOf = (id: string) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ given_name: string }>(
      'SELECT given_name FROM cases.client WHERE id = $1',
      [id],
    );
    return rows[0]?.given_name;
  });

/** As app_worker with no member, committed, as the restore runbook runs it. */
const call = async (statement: string, values: unknown[] = []) => {
  let answer: unknown;
  await asRoleIn('app_worker', tenant.id, async (client) => {
    const { rows } = await client.query<{ answer: unknown }>(statement, values);
    answer = rows[0]?.answer;
    await client.query('COMMIT');
  });
  return answer;
};

const REAPPLY = 'SELECT app.reapply_erasure_ledger() AS answer';
const FROM_LEDGER = "SELECT cases.erase('ledger', $1, NULL) AS answer";

describe('re-applying the erasure ledger to cases', { timeout: 60_000 }, () => {
  it('erases a listed person and a listed client again, once, and nobody else', async () => {
    const { linked, alone, kept } = await asMigratorIn(tenant.id, async (client) => {
      const person = await addPerson(client, tenant);
      await ledgerRow(client, tenant, person);
      const made = {
        linked: await restored(client, person),
        alone: await restored(client, null),
        kept: await restored(client, null),
      };
      await ledgerRow(client, tenant, made.alone.client, 'case_client_erased');
      // One the restored data does not have is counted, and its row kept.
      await ledgerRow(client, tenant, randomUUID(), 'case_client_erased');
      return made;
    });
    await inRestoreMode(async () => {
      expect(await call(REAPPLY)).toMatchObject({ entries: 3, cases_erased: 2, absent: 1 });
      expect(await call(REAPPLY)).toMatchObject({ entries: 3, cases_erased: 0, absent: 1 });
    });
    expect(await nameOf(linked.client)).toBe('erased');
    expect(await nameOf(alone.client)).toBe('erased');
    expect(await nameOf(kept.client)).not.toBe('erased');
    const cases = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ state: string; end_reason: string }>(
        'SELECT state, end_reason FROM cases."case" WHERE id = ANY ($1)',
        [[linked.caseId, alone.caseId]],
      );
      return rows;
    });
    expect(cases).toEqual([
      { state: 'closed', end_reason: 'erased' },
      { state: 'closed', end_reason: 'erased' },
    ]);
  });

  it('erases no client by a ledger row outside restore mode, nor one with no row', async () => {
    const { listed, other } = await asMigratorIn(tenant.id, async (client) => {
      const made = { listed: await restored(client, null), other: await restored(client, null) };
      await ledgerRow(client, tenant, made.listed.client, 'case_client_erased');
      return made;
    });
    await expect(call(FROM_LEDGER, [listed.client])).rejects.toMatchObject({ code: '42501' });
    await inRestoreMode(async () => {
      await expect(call(FROM_LEDGER, [other.client])).rejects.toMatchObject({ code: '42501' });
    });
    expect(await nameOf(listed.client)).not.toBe('erased');
    expect(await nameOf(other.client)).not.toBe('erased');
  });
});
