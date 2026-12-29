// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funds tables' own rules (migrations 0409 and 0500): periods never share a day,
// a closed period or fund keeps its budgets, an award draws on an open fund
// in its own currency, a warning is kept only with a reason, and a move
// between budgets settles once, as its approval did. A figure from the
// accounts is taken out once and never changed.

import { beforeAll, describe, expect, it } from 'vitest';

import { asMember, attempt, committedAs, decide } from '../app/workflow-fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  insertStatement,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addFund,
  addMoveParts,
  addStaff,
  allocationRow,
  ask,
  budgetRow,
  figureRow,
  fundRow,
  moveRow,
  type Member,
  type MoveParts,
} from './fixtures.ts';

let tenant: TestTenant;
let clerk: Member;
let approver: Member;
let parts: MoveParts;

beforeAll(async () => {
  tenant = await createTestTenant();
  clerk = await addStaff(tenant);
  approver = await addStaff(tenant);
  parts = await addMoveParts(tenant, clerk);
}, 60_000);

/** Every statement of `work` as the clerk, undone at the end. */
const asClerk = <T>(work: Parameters<typeof asMember<T>>[2]) => asMember(tenant.id, clerk, work);

type Client = Parameters<Parameters<typeof asMember>[2]>[0];

/** What adding a row gives, undone, or kept for the rest of the transaction. */
function adding(client: Client, table: string, row: Row, keep = false): Promise<string> {
  const { text, values } = insertStatement(client, table, row);
  return attempt(client, text, values, keep);
}

const year = (from: number, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Year ${String(from)}`,
  starts_on: `${String(from)}-04-01`,
  ends_on: `${String(from + 1)}-03-31`,
  created_by: clerk.id,
  updated_by: clerk.id,
  ...change,
});

describe('funds.period', { timeout: 60_000 }, () => {
  it('refuses a day two periods share, and lets them meet', async () => {
    const other = await createTestTenant();
    const member = await addStaff(other);
    const row = (from: number, change: Row = {}) => ({
      ...year(from, change),
      tenant_id: other.id,
      created_by: member.id,
      updated_by: member.id,
    });
    await asMember(other.id, member, async (client) => {
      expect(await adding(client, 'funds.period', row(2026), true)).toBe('ok');
      expect(await adding(client, 'funds.period', row(2027), true)).toBe('ok');
      expect(
        await adding(
          client,
          'funds.period',
          row(2028, { starts_on: '2028-03-31', ends_on: '2028-12-31' }),
        ),
      ).toBe('23514 period_overlap');
      expect(await adding(client, 'funds.period', row(2029, { name: 'YEAR 2026' }))).toBe(
        '23505 period_name_once',
      );
      expect(await adding(client, 'funds.period', row(2029, { ends_on: '2029-03-31' }))).toBe(
        '23514 period_order',
      );
    });
  });

  it('keeps the dates and budgets of a closed period, at the time the database closed it', async () => {
    await asClerk(async (client) => {
      await client.query(
        `UPDATE funds.period SET closed_at = '2001-01-01', updated_by = $2 WHERE id = $1`,
        [parts.period, clerk.id],
      );
      const { rows } = await client.query<{ now: boolean }>(
        'SELECT closed_at = now() AS now FROM funds.period WHERE id = $1',
        [parts.period],
      );
      expect(rows).toEqual([{ now: true }]);
      expect(
        await attempt(client, 'UPDATE funds.period SET ends_on = ends_on - 1 WHERE id = $1', [
          parts.period,
        ]),
      ).toBe('23514 period_closed');
      expect(
        await attempt(client, 'UPDATE funds.budget SET amount_minor = 1 WHERE fund_id = $1', [
          parts.from,
        ]),
      ).toBe('23514 budget_period_closed');
    });
  });
});

describe('funds.fund', { timeout: 60_000 }, () => {
  it('has one open fund of a name and one fund of a code, and never deletes', async () => {
    await asClerk(async (client) => {
      const named = fundRow(tenant, clerk.id, { name: 'Synthetic hall fund', code: 'R-101' });
      expect(await adding(client, 'funds.fund', named, true)).toBe('ok');
      expect(
        await adding(client, 'funds.fund', { ...named, name: 'SYNTHETIC HALL FUND', code: null }),
      ).toBe('23505 fund_name_once');
      expect(await adding(client, 'funds.fund', { ...named, name: 'Another', code: 'r-101' })).toBe(
        '23505 fund_code_once',
      );
      expect(await adding(client, 'funds.fund', { ...named, name: 'A', code: '=1+1' })).toBe(
        '23514 fund_code',
      );
      expect(await attempt(client, 'DELETE FROM funds.fund WHERE id = $1', [parts.from])).toBe(
        '42501',
      );
    });
  });

  it('keeps its currency once a budget or an award uses it', async () => {
    await asClerk(async (client) => {
      expect(
        await attempt(client, "UPDATE funds.fund SET currency = 'EUR' WHERE id = $1", [parts.from]),
      ).toMatch(/^23503 /);
    });
  });

  it('changes only to open again once closed, but for its donor', async () => {
    const [fund, donor] = await asMigratorIn(tenant.id, async (client) => [
      await addFund(client, tenant, clerk.id),
      await addPerson(client, tenant),
    ]);
    await asClerk(async (client) => {
      const set = (change: string, values: unknown[] = []) =>
        attempt(client, `UPDATE funds.fund SET ${change} WHERE id = $1`, [fund, ...values], true);
      expect(await set('closed_at = now()')).toBe('ok');
      expect(await set("name = 'Renamed'")).toBe('23514 fund_closed');
      expect(await set('donor_party_id = $2', [donor])).toBe('ok');
      expect(
        await adding(
          client,
          'funds.budget',
          budgetRow(tenant, clerk.id, { fund, period: parts.period }),
        ),
      ).toBe('23514 budget_fund_closed');
      expect(await adding(client, 'funds.allocation', allocationRow(tenant, clerk.id, fund))).toBe(
        '23514 allocation_fund_closed',
      );
      expect(await set('closed_at = NULL')).toBe('ok');
      expect(await set("name = 'Renamed'")).toBe('ok');
    });
  });
});

describe('funds.allocation', { timeout: 60_000 }, () => {
  it("is in its fund's currency, once for a source, and keeps a warning only with a reason", async () => {
    await asClerk(async (client) => {
      const row = allocationRow(tenant, clerk.id, parts.from);
      expect(await adding(client, 'funds.allocation', { ...row, currency: 'EUR' })).toMatch(
        /^23503 /,
      );
      expect(await adding(client, 'funds.allocation', { ...row, warnings: ['after_end'] })).toBe(
        '23514 allocation_reasoned',
      );
      expect(
        await adding(
          client,
          'funds.allocation',
          { ...row, warnings: ['after_end'], reason: 'The donor agreed in writing.' },
          true,
        ),
      ).toBe('ok');
      expect(await adding(client, 'funds.allocation', row)).toBe('23505 allocation_once');
      expect(
        await attempt(client, 'UPDATE funds.allocation SET amount_minor = 1 WHERE fund_id = $1', [
          parts.from,
        ]),
      ).toBe('42501');
    });
  });
});

describe('funds.accounts_figure', { timeout: 60_000 }, () => {
  it('is one for a day, in the currency of its fund, and is taken out and never changed', async () => {
    await asClerk(async (client) => {
      const row = figureRow(tenant, clerk.id, parts.from);
      const add = (change: Row, keep = false) =>
        adding(client, 'funds.accounts_figure', { ...row, ...change }, keep);
      expect(await add({}, true)).toBe('ok');
      expect(await add({})).toBe('23505 accounts_figure_once');
      expect(await add({ as_at: '2026-04-30', currency: 'EUR' })).toMatch(/^23503 /);
      expect(await add({ as_at: '2026-04-30', overdrawn: true, amount_minor: 0 })).toBe(
        '23514 accounts_figure_overdrawn',
      );
      const set = (change: string) =>
        attempt(
          client,
          `UPDATE funds.accounts_figure SET ${change} WHERE fund_id = $1`,
          [parts.from],
          true,
        );
      expect(await set('amount_minor = 1')).toBe('42501');
      expect(await set(`removed_at = '2001-01-01', removed_by = '${clerk.id}'`)).toBe('ok');
      expect(await set('removed_at = NULL, removed_by = NULL')).toBe(
        '23514 accounts_figure_is_removed',
      );
      const { rows } = await client.query<{ now: boolean }>(
        'SELECT removed_at = now() AS now FROM funds.accounts_figure WHERE fund_id = $1',
        [parts.from],
      );
      expect(rows).toEqual([{ now: true }]);
      expect(await add({})).toBe('ok');
      expect(await attempt(client, 'DELETE FROM funds.accounts_figure')).toBe('42501');
    });
  });

  it('is not added to a closed fund', async () => {
    const fund = await asMigratorIn(tenant.id, (client) => addFund(client, tenant, clerk.id));
    await asClerk(async (client) => {
      await client.query('UPDATE funds.fund SET closed_at = now() WHERE id = $1', [fund]);
      const row = figureRow(tenant, clerk.id, fund);
      expect(await adding(client, 'funds.accounts_figure', row)).toBe(
        '23514 accounts_figure_fund_closed',
      );
    });
  });
});

describe('funds.budget_move', { timeout: 60_000 }, () => {
  const settle = (client: Client, move: string, status: string) =>
    attempt(
      client,
      'UPDATE funds.budget_move SET status = $2, settled_at = now(), settled_by = $3 WHERE id = $1',
      [move, status, clerk.id],
      true,
    );

  it('waits for its approval, and stops either fund closing until it settles', async () => {
    await asClerk(async (client) => {
      const request = await ask(client, tenant, parts.version, clerk);
      const move = await insertRow(
        client,
        'funds.budget_move',
        moveRow(tenant, clerk, parts, request),
      );
      expect(await settle(client, move, 'applied')).toBe('23514 budget_move_approval_needed');
      expect(await settle(client, move, 'rejected')).toBe('23514 budget_move_approval_needed');
      expect(
        await attempt(client, 'UPDATE funds.fund SET closed_at = now() WHERE id = $1', [parts.to]),
      ).toBe('23514 fund_move_waiting');
      expect(
        await attempt(client, 'UPDATE funds.budget_move SET amount_minor = 1 WHERE id = $1', [
          move,
        ]),
      ).toBe('42501');
    });
  });

  it('applies once approved, and then never changes', async () => {
    const { move, request } = await committedAs(tenant.id, clerk, async (client) => {
      const asked = await ask(client, tenant, parts.version, clerk);
      return {
        request: asked,
        move: await insertRow(client, 'funds.budget_move', moveRow(tenant, clerk, parts, asked)),
      };
    });
    await committedAs(tenant.id, approver, async (client) => {
      await decide(client, tenant.id, request, approver);
      await client.query(
        "UPDATE app.approval_request SET status = 'approved', closed_by = $2 WHERE id = $1",
        [request, approver.id],
      );
    });
    await asClerk(async (client) => {
      expect(await settle(client, move, 'applied')).toBe('ok');
      expect(await settle(client, move, 'withdrawn')).toBe('23514 budget_move_settled_fixed');
    });
  });

  it('needs two different budgets that are both set', async () => {
    await asClerk(async (client) => {
      const request = await ask(client, tenant, parts.version, clerk);
      const fund = await insertRow(client, 'funds.fund', fundRow(tenant, clerk.id));
      expect(
        await adding(
          client,
          'funds.budget_move',
          moveRow(tenant, clerk, parts, request, { to_fund_id: parts.from }),
        ),
      ).toBe('23514 budget_move_two');
      expect(
        await adding(
          client,
          'funds.budget_move',
          moveRow(tenant, clerk, parts, request, { to_fund_id: fund }),
        ),
      ).toMatch(/^23503 /);
    });
  });
});
