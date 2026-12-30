// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0541: payments matched to the lines of a bank's export (ADR
// 0122). The session's own member matches a line, to payments recorded as
// paid, each once. A match is undone by deleting it and is never changed.

import { beforeAll, describe, expect, it } from 'vitest';

import { committedAs } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial, type RowInserter } from '../cross-tenant.ts';
import {
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addApprovedVersion,
  addPayee,
  addRequest,
  addRun,
  addStaff,
  addWorkflows,
  approve,
  RELEASE,
  submitRun,
  type Member,
} from './fixtures.ts';

/** A payment that a run has paid, and the member who made the run. */
async function paidRequest(tenant: TestTenant): Promise<{ request: string; maker: Member }> {
  const [clerk, checkerA, checkerB, maker, signer, releaser] = await Promise.all([
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
  ]);
  const workflows = await addWorkflows(tenant, clerk);
  const { payee } = await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB]);
  const request = await addRequest(tenant, payee, maker);
  const run = await addRun(tenant, maker, [request]);
  const approval = await submitRun(tenant, workflows, maker, run);
  await approve(tenant, approval, signer, false);
  await approve(tenant, approval, releaser, true);
  await committedAs(tenant.id, releaser, async (client) => {
    await client.query(RELEASE, [run, Buffer.alloc(32, 1)]);
    await client.query(
      "UPDATE finance.payment_run SET status = 'paid', paid_on = current_date WHERE id = $1",
      [run],
    );
    await client.query("UPDATE finance.payment_request SET status = 'paid' WHERE id = $1", [
      request,
    ]);
  });
  return { request, maker };
}

let tenant: TestTenant;
let paid: { request: string; maker: Member };
let other: Member;

beforeAll(async () => {
  tenant = await createTestTenant();
  [paid, other] = await Promise.all([paidRequest(tenant), addStaff(tenant)]);
}, 60_000);

const line = (change: Row = {}): Row => ({
  tenant_id: tenant.id,
  left_on: '2027-03-04',
  amount_minor: 250_000,
  currency: 'GBP',
  matched_by: paid.maker.id,
  ...change,
});

describe('finance.bank_line', { timeout: 60_000 }, () => {
  it('is matched by the member of the session, for an amount and a day that can be', async () => {
    const tried = (member: Member, row: Row) =>
      committedAs(tenant.id, member, async (client) => {
        const { text, values } = insertStatement(client, 'finance.bank_line', row);
        return outcome(client, text, values);
      });
    expect(await tried(paid.maker, line())).toBe('ok');
    expect(await tried(other, line())).toBe('42501');
    expect(await tried(paid.maker, line({ amount_minor: 0 }))).toBe('23514');
    expect(await tried(paid.maker, line({ amount_minor: -1 }))).toBe('23514');
    expect(await tried(paid.maker, line({ left_on: '1999-12-31' }))).toBe('23514');
    expect(await tried(paid.maker, line({ currency: 'gbp' }))).toBe('23514');
  });

  it('is matched to a paid payment, once, and undone but never changed', async () => {
    const waiting = await addRequest(tenant, await addPayee(tenant), paid.maker);
    await committedAs(tenant.id, paid.maker, async (client) => {
      const [first, second] = [
        await insertRow(client, 'finance.bank_line', line()),
        await insertRow(client, 'finance.bank_line', line()),
      ];
      const match = (lineId: string, request: string) => {
        const { text, values } = insertStatement(client, 'finance.bank_line_payment', {
          tenant_id: tenant.id,
          line_id: lineId,
          payment_request_id: request,
        });
        return outcome(client, text, values);
      };
      expect(await match(first, waiting)).toBe('23514');
      const { text, values } = insertStatement(client, 'finance.bank_line_payment', {
        tenant_id: tenant.id,
        line_id: first,
        payment_request_id: paid.request,
      });
      await client.query(text, values);
      expect(await match(second, paid.request)).toBe('23505');

      expect(
        await outcome(client, 'UPDATE finance.bank_line SET amount_minor = 1 WHERE id = $1', [
          first,
        ]),
      ).toBe('42501');
      // A line goes only once nothing is matched to it.
      const gone = 'DELETE FROM finance.bank_line WHERE id = $1';
      expect(await outcome(client, gone, [first])).toBe('23503');
      await client.query('DELETE FROM finance.bank_line_payment WHERE line_id = $1', [first]);
      expect(await match(second, paid.request)).toBe('ok');
      expect(await outcome(client, gone, [first])).toBe('ok');
    });
  });
});

describe('finance bank line cross-tenant denial', { timeout: 180_000 }, () => {
  const actors = new Map<string, Member>();
  const insertAs =
    (table: string, key: string): RowInserter =>
    (own, row) => {
      const member = actors.get(String(row[key]));
      if (!member) throw new Error(`No member was kept to add a row to ${table}.`);
      return committedAs(own.id, member, (client) => insertRow(client, table, row));
    };

  it('finance.bank_line', () =>
    expectCrossTenantDenial(
      'finance.bank_line',
      async (_client, own) => {
        const member = await addStaff(own);
        actors.set(member.id, member);
        return line({ tenant_id: own.id, matched_by: member.id });
      },
      insertAs('finance.bank_line', 'matched_by'),
    ));

  it('finance.bank_line_payment', () =>
    expectCrossTenantDenial(
      'finance.bank_line_payment',
      async (_client, own) => {
        const { request, maker } = await paidRequest(own);
        const lineId = await committedAs(own.id, maker, (client) =>
          insertRow(client, 'finance.bank_line', line({ tenant_id: own.id, matched_by: maker.id })),
        );
        actors.set(lineId, maker);
        return { tenant_id: own.id, line_id: lineId, payment_request_id: request };
      },
      insertAs('finance.bank_line_payment', 'line_id'),
    ));
});
