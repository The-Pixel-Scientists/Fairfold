// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0132: a submitted application's budget lines and payments. Each
// tenant sees only its own; app_api inserts and deletes them, never updates
// them; and the checks hold a line's period and amounts, and a payment's
// basis, condition and amount.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';

let tenant: TestTenant;
let application: string;
let member: string;

const lineRow = (owner: TestTenant, applicationId: string, by: string, change: Row = {}): Row => ({
  tenant_id: owner.id,
  application_id: applicationId,
  category: 'Staff',
  year: 2027,
  quarter: 1,
  planned_minor: 500_000,
  position: 1,
  created_by: by,
  ...change,
});

const paymentRow = (
  owner: TestTenant,
  applicationId: string,
  by: string,
  change: Row = {},
): Row => ({
  tenant_id: owner.id,
  application_id: applicationId,
  due_on: '2027-04-15',
  amount_minor: 100_000,
  basis: 'liability',
  position: 1,
  created_by: by,
  ...change,
});

async function anApplication(client: pg.ClientBase, owner: TestTenant) {
  const { id, parts } = await addApplication(client, owner);
  return { id, member: parts.member };
}

beforeAll(async () => {
  tenant = await createTestTenant();
  ({ id: application, member } = await asMigratorIn(tenant.id, (client) =>
    anApplication(client, tenant),
  ));
});

describe('grants.budget_line', { timeout: 30_000 }, () => {
  it("keeps each tenant's lines from every other tenant", async () => {
    await expectCrossTenantDenial('grants.budget_line', async (client, owner) => {
      const made = await anApplication(client, owner);
      return lineRow(owner, made.id, made.member);
    });
  });

  it('lets app_api insert and delete lines, and change only what was spent', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(
        client,
        'grants.budget_line',
        lineRow(tenant, application, member),
      );
      expect(
        await outcome(client, 'UPDATE grants.budget_line SET planned_minor = 1 WHERE id = $1', [
          id,
        ]),
      ).toBe('42501');
      // A grantee reports spending against a line (migration 0216).
      expect(
        await outcome(client, 'UPDATE grants.budget_line SET actual_minor = 5 WHERE id = $1', [id]),
      ).toBe('ok');
      expect(
        await outcome(client, 'UPDATE grants.budget_line SET actual_minor = -1 WHERE id = $1', [
          id,
        ]),
      ).toBe('23514');
      expect(await outcome(client, 'DELETE FROM grants.budget_line WHERE id = $1', [id])).toBe(
        'ok',
      );
    });
  });

  it.each([
    [
      'accepts a whole year with every amount',
      { quarter: null, contracted_minor: 1, actual_minor: 0 },
      'ok',
    ],
    ['refuses quarter 5', { quarter: 5 }, '23514'],
    ['refuses a year before 2000', { year: 1999 }, '23514'],
    ['refuses a negative amount', { actual_minor: -1 }, '23514'],
    ['refuses an empty category', { category: '' }, '23514'],
    ['refuses an untrimmed category', { category: ' Staff' }, '23514'],
    [
      'refuses the same category in the same period, in any case',
      { category: 'STAFF', position: 2 },
      '23505',
    ],
  ])('%s', async (_, change: Row, expected) => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      await insertRow(
        client,
        'grants.budget_line',
        lineRow(tenant, application, member, { category: 'staff', position: 9 }),
      );
      const statement = insertStatement(
        client,
        'grants.budget_line',
        lineRow(tenant, application, member, change),
      );
      expect(await outcome(client, statement.text, statement.values)).toBe(expected);
    });
  });
});

describe('grants.payment', { timeout: 30_000 }, () => {
  it("keeps each tenant's payments from every other tenant", async () => {
    await expectCrossTenantDenial('grants.payment', async (client, owner) => {
      const made = await anApplication(client, owner);
      return paymentRow(owner, made.id, made.member);
    });
  });

  it('lets app_api change a payment that has not been sent, and never whose it is', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(client, 'grants.payment', paymentRow(tenant, application, member));
      const change = (set: string, values: unknown[] = []) =>
        outcome(client, `UPDATE grants.payment SET ${set} WHERE id = $1`, [id, ...values]);
      expect(await change("paid_on = '2027-04-16', amount_minor = 5")).toBe('ok');
      expect(await change('created_by = $2', [member])).toBe('42501');
      expect(await change('application_id = $2', [application])).toBe('42501');
      expect(await outcome(client, 'DELETE FROM grants.payment WHERE id = $1', [id])).toBe('ok');
    });
  });

  it('fixes a payment sent to Payments until it is taken back', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(client, 'grants.payment', paymentRow(tenant, application, member));
      const set = (columns: string, values: unknown[] = []): [string, unknown[]] => [
        `UPDATE grants.payment SET ${columns} WHERE id = $1`,
        [id, ...values],
      ];
      const remove: [string, unknown[]] = ['DELETE FROM grants.payment WHERE id = $1', [id]];
      expect(await outcome(client, ...set('requested_at = now()'))).toBe('23514');
      // Sent: the database sets the time, whatever the statement says.
      await client.query(...set("requested_at = '2020-01-01', requested_by = $2", [member]));
      const { rows } = await client.query<{ recent: boolean }>(
        "SELECT requested_at > now() - interval '1 minute' AS recent FROM grants.payment WHERE id = $1",
        [id],
      );
      expect(rows[0]?.recent).toBe(true);
      for (const columns of [
        'amount_minor = 5',
        "due_on = '2028-01-01'",
        "basis = 'contingent', condition = 'Report accepted'",
        "paid_on = '2027-04-16'",
      ]) {
        expect(await outcome(client, ...set(columns)), columns).toBe('23514');
      }
      expect(await outcome(client, ...set('position = 7'))).toBe('ok');
      expect(await outcome(client, ...remove)).toBe('23514');
      // Taken back: it can change and go again.
      await client.query(...set('requested_at = NULL, requested_by = NULL'));
      expect(await outcome(client, ...set('amount_minor = 5'))).toBe('ok');
      expect(await outcome(client, ...remove)).toBe('ok');
    });
  });

  it('lets two payments swap places in one transaction, and checks the order at its end', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const one = await insertRow(
        client,
        'grants.payment',
        paymentRow(tenant, application, member, { position: 11 }),
      );
      const two = await insertRow(
        client,
        'grants.payment',
        paymentRow(tenant, application, member, { position: 12 }),
      );
      const place = 'UPDATE grants.payment SET position = $2 WHERE id = $1';
      const check = 'SET CONSTRAINTS grants.payment_position_once IMMEDIATE';
      await client.query(place, [one, 12]);
      expect(await outcome(client, check)).toBe('23505');
      await client.query(place, [two, 11]);
      expect(await outcome(client, check)).toBe('ok');
    });
  });

  it.each([
    [
      'accepts a contingent payment with its condition',
      { basis: 'contingent', condition: 'Report accepted' },
      'ok',
    ],
    ['accepts a payment made', { paid_on: '2027-04-14' }, 'ok'],
    ['refuses a contingent payment with no condition', { basis: 'contingent' }, '23514'],
    ['refuses a liability with a condition', { condition: 'Report accepted' }, '23514'],
    ['refuses an unknown basis', { basis: 'pledge' }, '23514'],
    ['refuses a payment of nothing', { amount_minor: 0 }, '23514'],
    [
      'refuses a condition with a line break',
      { basis: 'contingent', condition: 'Report\naccepted' },
      '23514',
    ],
  ])('%s', async (_, change: Row, expected) => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const statement = insertStatement(
        client,
        'grants.payment',
        paymentRow(tenant, application, member, change),
      );
      expect(await outcome(client, statement.text, statement.values)).toBe(expected);
    });
  });
});
