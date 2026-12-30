// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funds tables' own rules (migrations 0409, 0500 and 0563): periods never
// share a day, a closed period or fund keeps its budgets, an award draws on
// an open fund in its own currency, a warning is kept only with a reason, and
// a move between budgets settles once, as its approval did. A figure from the
// accounts, an entry on a fund and what a donor said are each taken out once
// and never changed. How a charge is worked out never changes, and no day is
// charged for twice under one rule.

import { randomUUID } from 'node:crypto';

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
  donorViewRow,
  entryRow,
  figureRow,
  fundChargeRow,
  fundRow,
  moveRow,
  ruleRow,
  type Member,
  type MoveParts,
} from './fixtures.ts';

let tenant: TestTenant;
let clerk: Member;
let approver: Member;
let parts: MoveParts;
let donor: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  clerk = await addStaff(tenant);
  approver = await addStaff(tenant);
  parts = await addMoveParts(tenant, clerk);
  donor = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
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
    const fund = await asMigratorIn(tenant.id, (client) => addFund(client, tenant, clerk.id));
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

describe('what a fund keeps as capital', { timeout: 60_000 }, () => {
  it('has gifts added to it only where the fund keeps some, and is fixed in a closed fund', async () => {
    await asClerk(async (client) => {
      const fund = await insertRow(client, 'funds.fund', fundRow(tenant, clerk.id));
      const set = (change: string) =>
        attempt(client, `UPDATE funds.fund SET ${change} WHERE id = $1`, [fund], true);
      expect(await set('gifts_to_capital = true')).toBe('23514 fund_gifts_to_capital');
      expect(await set('keeps_capital = true, gifts_to_capital = true, ask_donor = true')).toBe(
        'ok',
      );
      expect(await set('keeps_capital = false')).toBe('23514 fund_gifts_to_capital');
      const changedOn = (days: string) => set(`gifts_to_capital_changed_on = '${days}'`);
      expect(await changedOn('{2026-06-01}')).toBe('ok');
      expect(await changedOn('{2026-06-01,NULL}')).toBe('23514 fund_gifts_changed_days');
      expect(await set('keeps_capital = false, gifts_to_capital = false')).toBe(
        '23514 fund_gifts_changed_capital',
      );
      expect(await set('closed_at = now()')).toBe('ok');
      expect(await changedOn('{}')).toBe('23514 fund_closed');
      expect(await set('keeps_capital = false, gifts_to_capital = false')).toBe(
        '23514 fund_closed',
      );
      expect(await set('gifts_to_capital = false')).toBe('23514 fund_closed');
      expect(await set('ask_donor = false')).toBe('23514 fund_closed');
    });
  });

  it('is not known until someone says, and can be more than the whole figure', async () => {
    await asClerk(async (client) => {
      const row = figureRow(tenant, clerk.id, parts.to);
      const figure = await insertRow(client, 'funds.accounts_figure', row);
      const { rows } = await client.query<{ capital_minor: string | null }>(
        'SELECT capital_minor FROM funds.accounts_figure WHERE id = $1',
        [figure],
      );
      expect(rows).toEqual([{ capital_minor: null }]);
      const add = (change: Row) =>
        adding(client, 'funds.accounts_figure', { ...row, as_at: '2026-04-30', ...change });
      expect(await add({ capital_minor: 0 })).toBe('ok');
      expect(await add({ capital_minor: 95_000 })).toBe('ok');
      expect(await add({ capital_minor: -1 })).toBe('23514 accounts_figure_capital');
    });
  });
});

describe('funds.charge_rule', { timeout: 60_000 }, () => {
  it('is worked out in one way, with only what that way needs', async () => {
    await asClerk(async (client) => {
      const add = (change: Row) =>
        adding(client, 'funds.charge_rule', ruleRow(tenant, clerk.id, change));
      const gifts = { basis: 'gifts', measured: null };
      const set = { basis: 'set', rate: null, measured: null, amount_minor: 60_000 };
      expect(await add({})).toBe('ok');
      expect(await add({ ...gifts, counts_gift_aid: true })).toBe('ok');
      expect(await add(set)).toBe('ok');
      for (const wrong of [
        { rate: null },
        { measured: null },
        { amount_minor: 60_000 },
        { counts_gift_aid: true },
        { ...gifts, rate: null },
        { ...gifts, measured: 'end' },
        { ...gifts, amount_minor: 60_000 },
        { ...set, amount_minor: null },
        { ...set, rate: 150 },
        { ...set, measured: 'end' },
        { ...set, counts_gift_aid: true },
      ]) {
        expect(await add(wrong), JSON.stringify(wrong)).toBe('23514 charge_rule_worked');
      }
      expect(await add({ rate: 10_000 })).toBe('ok');
      expect(await add({ rate: 0 })).toBe('23514 charge_rule_rate');
      expect(await add({ rate: 10_001 })).toBe('23514 charge_rule_rate');
      expect(await add({ ...set, amount_minor: 0 })).toBe('23514 charge_rule_amount');
      expect(await add({ basis: 'other' })).toBe('23514 charge_rule_basis');
      expect(await add({ measured: 'middle' })).toBe('23514 charge_rule_measured');
      expect(await add({ every: 'week' })).toBe('23514 charge_rule_every');
      expect(await add({ currency: 'gbp' })).toBe('23514 charge_rule_currency');
      expect(await add({ name: '' })).toBe('23514 charge_rule_name_length');
      expect(await add({ name: ' Administration' })).toBe('23514 charge_rule_name_text');
    });
  });

  it('never changes how it works, and is archived so that its name can be used again', async () => {
    await asClerk(async (client) => {
      const row = ruleRow(tenant, clerk.id, { name: 'Synthetic administration' });
      const rule = await insertRow(client, 'funds.charge_rule', row);
      const set = (change: string) =>
        attempt(client, `UPDATE funds.charge_rule SET ${change} WHERE id = $1`, [rule], true);
      for (const change of [
        'rate = 200',
        "basis = 'gifts'",
        "measured = 'end'",
        'amount_minor = 1',
        'counts_gift_aid = true',
        "every = 'year'",
        'from_capital = true',
        'to_fund_id = NULL',
        "currency = 'EUR'",
      ]) {
        expect(await set(change), change).toBe('42501');
      }
      const again = { ...row, name: 'SYNTHETIC ADMINISTRATION' };
      expect(await adding(client, 'funds.charge_rule', again)).toBe('23505 charge_rule_name_once');
      expect(await set(`archived_at = now(), updated_by = '${clerk.id}'`)).toBe('ok');
      expect(await adding(client, 'funds.charge_rule', again)).toBe('ok');
      expect(await set("name = 'Synthetic charge renamed'")).toBe('ok');
      expect(await attempt(client, 'DELETE FROM funds.charge_rule')).toBe('42501');
    });
  });

  it('is paid to a fund in its own currency', async () => {
    await asClerk(async (client) => {
      const add = (change: Row) =>
        adding(client, 'funds.charge_rule', ruleRow(tenant, clerk.id, change));
      expect(await add({ to_fund_id: parts.to })).toBe('ok');
      expect(await add({ to_fund_id: parts.to, currency: 'EUR' })).toMatch(/^23503 /);
    });
  });
});

describe('funds.fund_charge', { timeout: 60_000 }, () => {
  it('starts on a day every month has, and a fund is under a rule once at a time', async () => {
    await asClerk(async (client) => {
      const rule = await insertRow(client, 'funds.charge_rule', ruleRow(tenant, clerk.id));
      const row = fundChargeRow(tenant, clerk.id, { fund: parts.from, rule });
      const add = (change: Row = {}) => adding(client, 'funds.fund_charge', { ...row, ...change });
      expect(await add({ starts_on: '2026-04-28' })).toBe('ok');
      expect(await add({ starts_on: '2026-04-29' })).toBe('23514 fund_charge_starts');
      expect(await add({ starts_on: '1999-12-01' })).toBe('23514 fund_charge_starts');
      expect(await add({ starts_on: '2101-01-01' })).toBe('23514 fund_charge_starts');
      expect(await add({ currency: 'EUR' })).toMatch(/^23503 /);
      expect(await add({ currency: 'gbp' })).toBe('23514 fund_charge_currency');

      const charge = await insertRow(client, 'funds.fund_charge', row);
      const set = (change: string) =>
        attempt(client, `UPDATE funds.fund_charge SET ${change} WHERE id = $1`, [charge], true);
      expect(await add()).toBe('23505 fund_charge_once');
      expect(await set("starts_on = '2026-05-01'")).toBe('42501');
      expect(await set("ends_on = '2026-03-30'")).toBe('23514 fund_charge_order');
      expect(await set("ends_on = '2102-01-01'")).toBe('23514 fund_charge_ends');
      // One that ends the day before it starts was never charged.
      expect(await set("ends_on = '2026-03-31'")).toBe('ok');
      expect(await add()).toBe('ok');
      expect(await attempt(client, 'DELETE FROM funds.fund_charge')).toBe('42501');
    });
  });

  it('is under a rule in the currency of the fund', async () => {
    await asClerk(async (client) => {
      const rule = await insertRow(
        client,
        'funds.charge_rule',
        ruleRow(tenant, clerk.id, { currency: 'EUR' }),
      );
      const row = fundChargeRow(tenant, clerk.id, { fund: parts.from, rule });
      expect(await adding(client, 'funds.fund_charge', row)).toMatch(/^23503 .*rule_id/);
      expect(await adding(client, 'funds.fund_charge', { ...row, currency: 'EUR' })).toMatch(
        /^23503 .*fund_id/,
      );
    });
  });
});

describe('funds.entry', { timeout: 60_000 }, () => {
  /** A fund that keeps capital, charged from April, and the first month's charge. */
  async function charged(client: Client) {
    const fund = await insertRow(
      client,
      'funds.fund',
      fundRow(tenant, clerk.id, { keeps_capital: true }),
    );
    const rule = await insertRow(client, 'funds.charge_rule', ruleRow(tenant, clerk.id));
    const fundCharge = await insertRow(
      client,
      'funds.fund_charge',
      fundChargeRow(tenant, clerk.id, { fund, rule }),
    );
    const due = entryRow(tenant, clerk.id, fund, {
      kind: 'charge',
      moved_on: '2026-05-04',
      fund_charge_id: fundCharge,
      covers_from: '2026-04-01',
      covers_to: '2026-04-30',
      base_minor: 2_000_000,
      worked_minor: 2_500,
    });
    return { fund, rule, fundCharge, due };
  }

  const add = (client: Client, row: Row, change: Row = {}, keep = false) =>
    adding(client, 'funds.entry', { ...row, ...change }, keep);

  const takeOut = `UPDATE funds.entry SET removed_at = '2001-01-01', removed_by = created_by
                    WHERE id = $1`;

  it('charges for the same days once, until that charge is taken out', async () => {
    await asClerk(async (client) => {
      const { due } = await charged(client);
      const taken = await insertRow(client, 'funds.entry', due);
      expect(await add(client, due)).toBe('23505 entry_charged_once');
      expect(await add(client, due, { covers_from: '2026-05-01', covers_to: '2026-05-04' })).toBe(
        'ok',
      );
      expect(await attempt(client, takeOut, [taken], true)).toBe('ok');
      expect(await add(client, due, {}, true)).toBe('ok');
      expect(await add(client, due)).toBe('23505 entry_charged_once');
    });
  });

  it('charges for no day twice under one rule, though the fund came under it again', async () => {
    await asClerk(async (client) => {
      const { fund, rule, fundCharge, due } = await charged(client);
      const april = await insertRow(client, 'funds.entry', due);
      await client.query("UPDATE funds.fund_charge SET ends_on = '2026-04-30' WHERE id = $1", [
        fundCharge,
      ]);
      const under = (change: Row) =>
        insertRow(
          client,
          'funds.fund_charge',
          fundChargeRow(tenant, clerk.id, { fund, rule }, { starts_on: '2026-03-15', ...change }),
        );
      const again = await under({});
      const days = (from: string, to: string, change: Row = {}) =>
        add(client, due, {
          fund_charge_id: again,
          covers_from: from,
          covers_to: to,
          moved_on: '2026-06-30',
          ...change,
        });
      for (const [from, to] of [
        ['2026-04-01', '2026-04-30'],
        ['2026-03-15', '2026-04-01'],
        ['2026-04-30', '2026-05-14'],
        ['2026-04-10', '2026-04-12'],
        ['2026-03-15', '2026-05-14'],
      ] as const) {
        expect(await days(from, to), `${from} to ${to}`).toBe('23505 entry_charged_once');
      }
      expect(await days('2026-03-15', '2026-03-31')).toBe('ok');
      expect(await days('2026-05-01', '2026-05-14')).toBe('ok');

      const other = await insertRow(client, 'funds.charge_rule', ruleRow(tenant, clerk.id));
      const otherRule = await under({ rule_id: other });
      expect(await days('2026-04-01', '2026-04-30', { fund_charge_id: otherRule })).toBe('ok');
      const second = await insertRow(client, 'funds.fund', fundRow(tenant, clerk.id));
      const otherFund = await under({ fund_id: second });
      expect(
        await days('2026-04-01', '2026-04-30', { fund_id: second, fund_charge_id: otherFund }),
      ).toBe('ok');

      expect(await attempt(client, takeOut, [april], true)).toBe('ok');
      expect(await days('2026-04-10', '2026-05-09')).toBe('ok');
    });
  });

  it('is on an open fund, whichever side of a charge the fund is on', async () => {
    await asClerk(async (client) => {
      const [open, closed] = [
        await insertRow(client, 'funds.fund', fundRow(tenant, clerk.id)),
        await insertRow(client, 'funds.fund', fundRow(tenant, clerk.id)),
      ];
      const charge = { kind: 'charge', to_fund_id: closed };
      const row = entryRow(tenant, clerk.id, open);
      expect(await add(client, row, charge)).toBe('ok');
      const kept = await insertRow(client, 'funds.entry', { ...row, fund_id: closed });
      await client.query('UPDATE funds.fund SET closed_at = now() WHERE id = $1', [closed]);
      expect(await add(client, row)).toBe('ok');
      expect(await add(client, row, charge)).toBe('23514 entry_fund_closed');
      expect(await add(client, row, { fund_id: closed })).toBe('23514 entry_fund_closed');
      expect(await add(client, row, { ...charge, fund_id: closed, to_fund_id: open })).toBe(
        '23514 entry_fund_closed',
      );
      // One entered wrongly can still be taken out.
      expect(await attempt(client, takeOut, [kept])).toBe('ok');
    });
  });

  it('moves capital only in a fund that keeps some', async () => {
    await asClerk(async (client) => {
      const none = entryRow(tenant, clerk.id, parts.from);
      for (const change of [{ on_capital: true }, { kind: 'release' }, { kind: 'keep' }]) {
        expect(await add(client, none, change)).toBe('23514 entry_no_capital');
      }
      const { fund } = await charged(client);
      const some = { ...none, fund_id: fund };
      for (const change of [{ on_capital: true }, { kind: 'release' }, { kind: 'keep' }]) {
        expect(await add(client, some, change)).toBe('ok');
      }
      // A move between the two has no side of its own.
      expect(await add(client, some, { kind: 'release', on_capital: true })).toBe(
        '23514 entry_no_side',
      );
      expect(await add(client, some, { kind: 'keep', on_capital: true })).toBe(
        '23514 entry_no_side',
      );
    });
  });

  it('comes to nothing only as a charge that was due, and says why it differs from its rule', async () => {
    await asClerk(async (client) => {
      const { fund, due } = await charged(client);
      const row = entryRow(tenant, clerk.id, fund);
      expect(await add(client, due, { base_minor: 0, worked_minor: 0, amount_minor: 0 })).toBe(
        'ok',
      );
      expect(await add(client, row, { amount_minor: 0 })).toBe('23514 entry_some');
      expect(await add(client, row, { kind: 'charge', amount_minor: 0 })).toBe('23514 entry_some');
      expect(await add(client, row, { amount_minor: -1 })).toBe('23514 entry_amount');
      expect(await add(client, due, { amount_minor: 2_000 })).toBe('23514 entry_reasoned');
      expect(await add(client, due, { amount_minor: 0 })).toBe('23514 entry_reasoned');
      expect(await add(client, due, { amount_minor: 2_000, note: 'Synthetic reason.' })).toBe('ok');
      expect(await add(client, row, { note: 'Synthetic note. ' })).toBe('23514 entry_note_text');
      expect(await add(client, row, { note: 'x'.repeat(1001) })).toBe('23514 entry_note_length');
    });
  });

  it('holds what a charge was for and worked out on, whole, and only for a charge', async () => {
    await asClerk(async (client) => {
      const { fund, due } = await charged(client);
      const row = entryRow(tenant, clerk.id, fund);
      for (const change of [
        { covers_from: null },
        { covers_to: null },
        { worked_minor: null },
        { covers_from: '2026-05-01' },
      ]) {
        expect(await add(client, due, change), JSON.stringify(change)).toBe('23514 entry_due');
      }
      // A set sum is worked out on nothing.
      expect(await add(client, due, { base_minor: null })).toBe('ok');
      expect(await add(client, row, { base_minor: 1 })).toBe('23514 entry_due');
      expect(await add(client, row, { worked_minor: 2_500 })).toBe('23514 entry_due');
      expect(await add(client, due, { base_minor: -1 })).toBe('23514 entry_base');
      expect(await add(client, due, { worked_minor: -1, note: 'Synthetic.' })).toBe(
        '23514 entry_worked',
      );
      expect(await add(client, due, { moved_on: '2026-04-29' })).toBe('23514 entry_after');
      expect(await add(client, due, { kind: 'loss' })).toBe('23514 entry_charge_only');
      expect(await add(client, row, { to_fund_id: parts.to })).toBe('23514 entry_charge_only');
      expect(await add(client, row, { kind: 'charge', to_fund_id: fund })).toBe(
        '23514 entry_two_funds',
      );
      expect(await add(client, row, { kind: 'transfer' })).toBe('23514 entry_kind');
      expect(await add(client, row, { moved_on: '1999-12-31' })).toBe('23514 entry_moved_on');
      // The charge is one this fund is under, not another's.
      expect(await add(client, due, { fund_id: parts.from })).toMatch(/^23503 .*fund_charge_id/);
    });
  });

  it('is in the currency of its fund, and of the fund a charge is paid to', async () => {
    await asClerk(async (client) => {
      const euros = await insertRow(
        client,
        'funds.fund',
        fundRow(tenant, clerk.id, { currency: 'EUR' }),
      );
      const row = entryRow(tenant, clerk.id, parts.from);
      expect(await add(client, row, { currency: 'EUR' })).toMatch(/^23503 .*fund_id/);
      expect(await add(client, row, { currency: 'gbp' })).toBe('23514 entry_currency');
      expect(await add(client, row, { kind: 'charge', to_fund_id: euros })).toMatch(
        /^23503 .*to_fund_id/,
      );
    });
  });

  it('is never changed, and stays out once taken out, at the time the database took it out', async () => {
    await asClerk(async (client) => {
      const row = entryRow(tenant, clerk.id, parts.from);
      const entry = await insertRow(client, 'funds.entry', row);
      const set = (change: string) =>
        attempt(client, `UPDATE funds.entry SET ${change} WHERE id = $1`, [entry], true);
      for (const change of ['amount_minor = 1', "note = 'Changed'", "moved_on = '2026-05-01'"]) {
        expect(await set(change), change).toBe('42501');
      }
      expect(await set('removed_at = now()')).toBe('23514 entry_removed');
      expect(await attempt(client, takeOut, [entry], true)).toBe('ok');
      expect(await set('removed_at = NULL, removed_by = NULL')).toBe('23514 entry_is_removed');
      const { rows } = await client.query<{ now: boolean }>(
        'SELECT removed_at = now() AS now FROM funds.entry WHERE id = $1',
        [entry],
      );
      expect(rows).toEqual([{ now: true }]);
      expect(await attempt(client, 'DELETE FROM funds.entry')).toBe('42501');
    });
  });
});

describe('funds.figure_left_out', { timeout: 60_000 }, () => {
  it('names an entry once for a figure, and never changes', async () => {
    await asClerk(async (client) => {
      const row = {
        tenant_id: tenant.id,
        figure_id: await insertRow(
          client,
          'funds.accounts_figure',
          figureRow(tenant, clerk.id, parts.from),
        ),
        entry_id: await insertRow(
          client,
          'funds.entry',
          entryRow(tenant, clerk.id, parts.from, { moved_on: '2026-03-31' }),
        ),
      };
      expect(await adding(client, 'funds.figure_left_out', row, true)).toBe('ok');
      expect(await adding(client, 'funds.figure_left_out', row)).toBe('23505 figure_left_out_once');
      expect(await attempt(client, 'UPDATE funds.figure_left_out SET entry_id = entry_id')).toBe(
        '42501',
      );
      expect(await attempt(client, 'DELETE FROM funds.figure_left_out')).toBe('42501');
    });
  });
});

describe('funds.donor_view', { timeout: 60_000 }, () => {
  it('is one of four answers, and as many as the donor gave', async () => {
    await asClerk(async (client) => {
      const row = donorViewRow(tenant, clerk.id, { fund: parts.from, donor });
      const add = (change: Row = {}, keep = false) =>
        adding(client, 'funds.donor_view', { ...row, ...change }, keep);
      expect(await add({}, true)).toBe('ok');
      expect(await add({ answer: 'declined' })).toBe('ok');
      expect(await add({ donor_party_id: null })).toBe('23502');
      expect(await add({ donor_party_id: randomUUID() })).toMatch(/^23503 .*donor_party_id/);
      expect(await add({ answer: 'maybe' })).toBe('23514 donor_view_answer');
      expect(await add({ given_on: '1999-12-31' })).toBe('23514 donor_view_given_on');
      expect(await add({ source_module: 'Grants' })).toBe('23514 donor_view_source_module');
      expect(await add({ source_kind: 'an award' })).toBe('23514 donor_view_source_kind');
      expect(await add({ note: ' ' })).toBe('23514 donor_view_note_text');
      expect(await add({ note: 'x'.repeat(1001) })).toBe('23514 donor_view_note_length');
    });
  });

  it('is never changed, and stays out once taken out, at the time the database took it out', async () => {
    await asClerk(async (client) => {
      const view = await insertRow(
        client,
        'funds.donor_view',
        donorViewRow(tenant, clerk.id, { fund: parts.from, donor }, { note: 'Synthetic words.' }),
      );
      const set = (change: string) =>
        attempt(client, `UPDATE funds.donor_view SET ${change} WHERE id = $1`, [view], true);
      expect(await set("answer = 'declined'")).toBe('42501');
      expect(await set("note = ''")).toBe('42501');
      expect(await set('removed_at = now()')).toBe('23514 donor_view_removed');
      expect(await set(`removed_at = '2001-01-01', removed_by = '${clerk.id}'`)).toBe('ok');
      expect(await set('removed_at = NULL, removed_by = NULL')).toBe('23514 donor_view_is_removed');
      const { rows } = await client.query<{ now: boolean }>(
        'SELECT removed_at = now() AS now FROM funds.donor_view WHERE id = $1',
        [view],
      );
      expect(rows).toEqual([{ now: true }]);
      expect(await attempt(client, 'DELETE FROM funds.donor_view')).toBe('42501');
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
