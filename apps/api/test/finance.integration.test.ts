// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A submission's budget and payment schedule, and the commitment schedule,
// through the whole API against the test database, as app_api: who may read
// and change them, the checks against the award, the totals, and that the
// audit log holds no amounts.

import { randomUUID } from 'node:crypto';

import { financeMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted, declined } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41142');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Budget {
  lines: {
    id: string;
    category: string;
    year: number;
    quarter: number | null;
    plannedMinor: number;
    contractedMinor: number | null;
    actualMinor: number | null;
  }[];
  totals: Record<string, number>;
  updatedAt?: string;
}

interface Schedule {
  awardMinor: number | null;
  payments: {
    id: string;
    dueOn: string;
    amountMinor: number;
    basis: string;
    condition: string;
    paidOn: string | null;
  }[];
  totals: { scheduledMinor: number; paidMinor: number; unscheduledMinor: number | null };
}

interface Commitments {
  months: {
    month: string;
    liabilityMinor: number;
    contingentMinor: number;
    payments: number;
    paidMinor: number;
  }[];
  later: { liabilityMinor: number; contingentMinor: number; payments: number };
  thisMonth: string;
  carriedForward: { yearEnd: string; liabilityMinor: number; contingentMinor: number };
  unscheduled: { awards: number; amountMinor: number };
}

interface CommitmentMonth {
  month: string;
  instalments: {
    submissionId: string;
    dueOn: string;
    amountMinor: number;
    basis: string;
    state: string;
    paidOn: string | null;
    organisation: { name: string };
  }[];
}

const budgetPath = (id: string) => `/console/submissions/${id}/budget`;
const paymentsPath = (id: string) => `/console/submissions/${id}/payments`;

const line = (category: string, change: object = {}) => ({
  category,
  year: 2027,
  quarter: null,
  plannedMinor: 500_000,
  contractedMinor: null,
  actualMinor: null,
  ...change,
});

const payment = (dueOn: string, amountMinor: number, change: object = {}) => ({
  dueOn,
  amountMinor,
  basis: 'liability',
  condition: '',
  paidOn: null,
  ...change,
});

/** A save that says when the copy it was made from was last changed. */
const saveOpened = (path: string, body: object, openedAt: string | undefined) =>
  t.send(
    t.managerA,
    'PUT',
    path,
    body,
    'console',
    null,
    undefined,
    openedAt === undefined ? {} : { 'opened-at': openedAt },
  );

describe('a budget', () => {
  it('starts empty, is replaced whole in order, adds up, and audits each line that changed', async () => {
    const { id } = await t.submitted();
    expect(await answer<Budget>(t.send(t.managerA, 'GET', budgetPath(id)))).toEqual({
      currency: 'GBP',
      lines: [],
      totals: { plannedMinor: 0, contractedMinor: 0, actualMinor: 0, underspendMinor: 0 },
      updatedAt: expect.any(String) as string,
    });

    const saved = await answer<Budget>(
      t.send(t.managerA, 'PUT', budgetPath(id), {
        lines: [
          // A quarter that has ended counts towards the underspend.
          line('Staff', { year: 2025, quarter: 1, contractedMinor: 400_000, actualMinor: 350_000 }),
          line('Staff', { quarter: 2 }),
          line('Equipment', { plannedMinor: 120_050, actualMinor: 120_050 }),
          // One still to end does not, whatever has been spent so far.
          line('Travel', { quarter: 4, plannedMinor: 30_000, actualMinor: 0 }),
        ],
      }),
    );
    expect(saved.lines.map(({ category, plannedMinor }) => [category, plannedMinor])).toEqual([
      ['Staff', 500_000],
      ['Staff', 500_000],
      ['Equipment', 120_050],
      ['Travel', 30_000],
    ]);
    expect(saved.totals).toEqual({
      plannedMinor: 1_150_050,
      contractedMinor: 400_000,
      actualMinor: 470_050,
      underspendMinor: 50_000,
    });
    expect(await answer<Budget>(t.send(t.managerA, 'GET', budgetPath(id)))).toEqual(saved);

    const [event] = await t.eventsOf<{ changes: object }>('grants.application.budget_changed', id);
    expect(event?.changes).toMatchObject({
      'grants.budget_line.id': { before: 0, after: 4 },
      'grants.budget_line.category': {
        before: [null, null, null, null],
        after: ['Staff', 'Staff', 'Equipment', 'Travel'],
      },
    });

    // A raised actual keeps what it was, with the line it is on, and nothing of the rest (#1071).
    const equipment = saved.lines.find(({ category }) => category === 'Equipment');
    await answer<Budget>(
      t.send(t.managerA, 'PUT', budgetPath(id), {
        lines: saved.lines.map(({ id, ...rest }) =>
          id === equipment?.id ? { ...rest, actualMinor: 130_000 } : rest,
        ),
      }),
    );
    const raised = (
      await t.eventsOf<{ changes: object }>('grants.application.budget_changed', id)
    ).map(({ changes }) => changes);
    expect(raised).toHaveLength(2);
    expect(raised).toContainEqual({
      'grants.budget_line.id': { before: 4, after: 4 },
      'grants.budget_line.category': { before: ['Equipment'], after: ['Equipment'] },
      'grants.budget_line.year': { before: [2027], after: [2027] },
      'grants.budget_line.quarter': { before: [null], after: [null] },
      'grants.budget_line.actual_minor': { before: [120_050], after: [130_000] },
    });

    // Saving it as it stands writes nothing.
    await answer(
      t.send(t.managerA, 'PUT', budgetPath(id), {
        lines: saved.lines.map((saved) => ({
          category: saved.category,
          year: saved.year,
          quarter: saved.quarter,
          plannedMinor: saved.plannedMinor,
          contractedMinor: saved.contractedMinor,
          actualMinor: saved.category === 'Equipment' ? 130_000 : saved.actualMinor,
        })),
      }),
    );
    expect(await t.eventsOf('grants.application.budget_changed', id)).toHaveLength(2);
  });

  it('refuses a save from a page opened before somebody else’s, the first save included (#1123)', async () => {
    const { id } = await t.submitted();
    const save = (spent: number, openedAt: string | undefined) =>
      saveOpened(budgetPath(id), { lines: [line('Equipment', { actualMinor: spent })] }, openedAt);
    const empty = await answer<Budget>(t.send(t.managerA, 'GET', budgetPath(id)));

    const first = await answer<Budget>(save(81_300, empty.updatedAt));
    expect((await save(0, empty.updatedAt)).statusCode).toBe(409);
    const second = await answer<Budget>(save(410_000, first.updatedAt));

    const stale = await save(90_000, first.updatedAt);
    expect(stale.statusCode).toBe(409);
    expect(stale.json<{ type: string }>().type).toBe('/problems/record-changed');
    expect(await answer<Budget>(t.send(t.managerA, 'GET', budgetPath(id)))).toEqual(second);
    // Told once, they may save it anyway.
    expect((await save(90_000, undefined)).statusCode).toBe(200);
  });

  it('refuses a category twice in one period, a bad quarter and a blank category', async () => {
    const { id } = await t.submitted();
    const response = await t.send(t.managerA, 'PUT', budgetPath(id), {
      lines: [line('Staff'), line('staff'), line(' ', { quarter: 5 })],
    });
    expect(response.statusCode).toBe(400);
    const { errors = [] } = response.json<Problem>();
    expect(errors).toEqual(
      expect.arrayContaining([
        { field: 'body.lines.1.category', message: financeMessages.lineOnce },
        { field: 'body.lines.2.category', message: financeMessages.category },
        { field: 'body.lines.2.quarter', message: financeMessages.quarter },
      ]),
    );
  });

  it('is read by anyone who views applications and changed only by those who record decisions', async () => {
    const { id } = await t.submitted();
    const reviewer = await addMember(t.tenantA, 'console', 'reviewer');
    expect((await t.send(reviewer, 'PUT', budgetPath(id), { lines: [] })).statusCode).toBe(403);
    expectLooksMissing(
      await t.send(t.managerB, 'GET', budgetPath(id)),
      await t.send(t.managerA, 'GET', budgetPath(randomUUID())),
    );
  });
});

describe('the countries of a submission', () => {
  const countriesPath = (id: string) => `/console/submissions/${id}/countries`;

  it('starts empty, keeps each list in order, refuses an unknown or repeated country, and stays in its tenant', async () => {
    const { id } = await t.submitted();
    const updatedAt = expect.any(String) as string;
    expect(await answer(t.send(t.managerA, 'GET', countriesPath(id)))).toEqual({
      work: [],
      benefit: [],
      updatedAt,
    });

    const saved = await answer(
      t.send(t.managerA, 'PUT', countriesPath(id), { work: ['KE', 'GB'], benefit: ['UG', 'KE'] }),
    );
    expect(saved).toEqual({ work: ['KE', 'GB'], benefit: ['UG', 'KE'], updatedAt });
    expect(await answer(t.send(t.managerA, 'GET', countriesPath(id)))).toEqual(saved);

    for (const body of [
      { work: ['ZZ'], benefit: [] },
      { work: ['ke'], benefit: [] },
      { work: ['KE', 'KE'], benefit: [] },
      { work: [] },
    ]) {
      expect((await t.send(t.managerA, 'PUT', countriesPath(id), body)).statusCode).toBe(400);
    }
    const reviewer = await addMember(t.tenantA, 'console', 'reviewer');
    const refused = await t.send(reviewer, 'PUT', countriesPath(id), { work: [], benefit: [] });
    expect(refused.statusCode).toBe(403);
    expectLooksMissing(
      await t.send(t.managerB, 'GET', countriesPath(id)),
      await t.send(t.managerA, 'GET', countriesPath(randomUUID())),
    );

    const cleared = await answer(
      t.send(t.managerA, 'PUT', countriesPath(id), { work: [], benefit: [] }),
    );
    expect(cleared).toEqual({ work: [], benefit: [], updatedAt });

    // Each change keeps the countries taken off and added, named with their list.
    await answer(t.send(t.managerA, 'PUT', countriesPath(id), { work: ['GB'], benefit: ['GB'] }));
    await answer(t.send(t.managerA, 'PUT', countriesPath(id), { work: ['GB'], benefit: ['KE'] }));
    const changes = await t.rows<{ changes: Record<string, unknown> }>(
      `SELECT changes FROM app.audit_event
        WHERE action = 'grants.application.countries_changed' AND entity_id = $1
        ORDER BY occurred_at, id`,
      [id],
    );
    expect(changes.map((row) => row.changes['grants.application_country.country_code'])).toEqual([
      { before: [], after: ['work KE', 'work GB', 'benefit UG', 'benefit KE'] },
      { before: ['work KE', 'work GB', 'benefit UG', 'benefit KE'], after: [] },
      { before: [], after: ['work GB', 'benefit GB'] },
      { before: ['benefit GB'], after: ['benefit KE'] },
    ]);
  });

  it('refuses a list made from an older copy, and notices one that was emptied', async () => {
    const { id } = await t.submitted();
    const kenya = { work: ['KE'], benefit: ['KE'] };
    const none = { work: [], benefit: [] };
    for (const bodies of [
      [kenya, { work: ['GB'], benefit: [] }],
      [none, kenya],
    ] as const) {
      await expectOlderCopyRefused(t, { member: t.managerA, url: countriesPath(id), bodies });
    }
  });
});

describe('a payment schedule', () => {
  it('needs an award, never adds up to more than it, and says what is left', async () => {
    const { id } = await t.submitted();
    const refused = await t.send(t.managerA, 'PUT', paymentsPath(id), {
      payments: [payment('2027-04-15', 100_000)],
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<Problem>().detail).toBe(financeMessages.notAwarded);

    await t.recorded(id, accepted(25_000));
    const over = await t.send(t.managerA, 'PUT', paymentsPath(id), {
      payments: [payment('2027-04-15', 2_000_000), payment('2027-10-15', 600_000)],
    });
    expect(over.statusCode).toBe(409);
    expect(over.json<Problem>().detail).toBe(financeMessages.overAward);

    const saved = await answer<Schedule>(
      t.send(t.managerA, 'PUT', paymentsPath(id), {
        payments: [
          payment('2027-04-15', 1_000_000, { paidOn: '2026-04-14' }),
          payment('2027-10-15', 600_000, {
            basis: 'contingent',
            condition: 'Progress report accepted',
          }),
        ],
      }),
    );
    expect(saved.awardMinor).toBe(2_500_000);
    expect(saved.totals).toEqual({
      scheduledMinor: 1_600_000,
      paidMinor: 1_000_000,
      unscheduledMinor: 900_000,
    });
    expect(saved.payments.map(({ basis, paidOn }) => [basis, paidOn])).toEqual([
      ['liability', '2026-04-14'],
      ['contingent', null],
    ]);
    const [event] = await t.eventsOf<{ changes: object }>(
      'grants.application.payments_changed',
      id,
    );
    expect(event?.changes).toMatchObject({ 'grants.payment.id': { before: 0, after: 2 } });

    // A changed instalment keeps the day and amount it had (#1071).
    const [first, second] = saved.payments;
    await answer<Schedule>(
      t.send(t.managerA, 'PUT', paymentsPath(id), {
        payments: [first, second].map((row) => ({
          id: row?.id,
          basis: row?.basis,
          condition: row?.condition,
          paidOn: row?.paidOn,
          ...(row === second
            ? { dueOn: '2027-12-01', amountMinor: 500_000 }
            : { dueOn: row?.dueOn, amountMinor: row?.amountMinor }),
        })),
      }),
    );
    expect(
      (await t.eventsOf<{ changes: object }>('grants.application.payments_changed', id)).map(
        ({ changes }) => changes,
      ),
    ).toContainEqual({
      'grants.payment.id': { before: 2, after: 2 },
      'grants.payment.due_on': { before: ['2027-10-15'], after: ['2027-12-01'] },
      'grants.payment.amount_minor': { before: [600_000], after: [500_000] },
    });
  });

  it('refuses a payment said to be paid on a day that has not come', async () => {
    const { id } = await t.submitted();
    await t.recorded(id, accepted(25_000));
    const early = await t.send(t.managerA, 'PUT', paymentsPath(id), {
      payments: [payment('2027-04-15', 1_000_000, { paidOn: '2099-04-14' })],
    });
    expect(early.statusCode).toBe(400);
    expect(early.json<Problem>().errors).toEqual([
      { field: 'body.payments.0.paidOn', message: financeMessages.paidInFuture },
    ]);
  });

  it('refuses a contingent payment with no condition, and a liability with one', async () => {
    const { id } = await t.submitted();
    await t.recorded(id, accepted(25_000));
    const response = await t.send(t.managerA, 'PUT', paymentsPath(id), {
      payments: [
        payment('2027-04-15', 100, { basis: 'contingent' }),
        payment('2027-04-15', 100, { condition: 'Something' }),
      ],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<Problem>().errors).toEqual([
      { field: 'body.payments.0.condition', message: financeMessages.condition },
      { field: 'body.payments.1.condition', message: financeMessages.noCondition },
    ]);
  });
});

describe('the commitment schedule', () => {
  it('adds up the payments not made, month by month, liabilities and contingent apart', async () => {
    const months = (from: string) =>
      answer<Commitments>(t.send(t.managerA, 'GET', `/console/commitments?from=${from}&months=3`));
    const before = await months('2031-01');

    const { id } = await t.submitted();
    await t.recorded(id, accepted(25_000));
    await answer(
      t.send(t.managerA, 'PUT', paymentsPath(id), {
        payments: [
          payment('2030-12-01', 100_000),
          payment('2031-01-31', 200_000),
          payment('2031-02-01', 300_000, { basis: 'contingent', condition: 'Report in' }),
          payment('2031-02-02', 400_000, { paidOn: '2026-02-02' }),
          payment('2031-06-01', 400_000),
        ],
      }),
    );
    const after = await months('2031-01');
    const added = after.months.map((month, index) => ({
      month: month.month,
      liabilityMinor: month.liabilityMinor - (before.months[index]?.liabilityMinor ?? 0),
      contingentMinor: month.contingentMinor - (before.months[index]?.contingentMinor ?? 0),
    }));
    expect(added).toEqual([
      { month: '2031-01', liabilityMinor: 300_000, contingentMinor: 0 },
      { month: '2031-02', liabilityMinor: 0, contingentMinor: 300_000 },
      { month: '2031-03', liabilityMinor: 0, contingentMinor: 0 },
    ]);
    expect(after.later.liabilityMinor - before.later.liabilityMinor).toBe(400_000);
    // The rest of the award is in no payment, which the figures say (#1077).
    expect(after.unscheduled).toEqual({
      awards: before.unscheduled.awards + 1,
      amountMinor: before.unscheduled.amountMinor + 1_100_000,
    });

    // A decision changed away from an award takes its payments out.
    await t.recorded(id, declined);
    expect(await months('2031-01')).toEqual(before);
  });

  it('counts what was paid by the month it was paid, and opens a month into its instalments', async () => {
    const { id } = await t.submitted();
    await t.recorded(id, accepted(25_000));
    await answer(
      t.send(t.managerA, 'PUT', paymentsPath(id), {
        payments: [
          payment('2019-01-10', 100_000, { paidOn: '2019-02-03' }),
          payment('2018-12-20', 200_000),
          payment('2019-02-15', 300_000, { basis: 'contingent', condition: 'Report in' }),
        ],
      }),
    );
    const schedule = await answer<Commitments>(
      t.send(t.managerA, 'GET', '/console/commitments?from=2019-01&months=2'),
    );
    expect(schedule.months.find((month) => month.month === '2019-02')?.paidMinor).toBe(100_000);
    expect(schedule.carriedForward.yearEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const opened = (query: string) =>
      answer<CommitmentMonth>(t.send(t.managerA, 'GET', `/console/commitments/month?${query}`));
    const mine = (month: CommitmentMonth) =>
      month.instalments
        .filter((row) => row.submissionId === id)
        .map(({ dueOn, amountMinor, state }) => ({ dueOn, amountMinor, state }));
    // February holds the instalment paid in it and the one due in it.
    expect(mine(await opened('month=2019-02'))).toEqual([
      { dueOn: '2019-01-10', amountMinor: 100_000, state: 'paid' },
      { dueOn: '2019-02-15', amountMinor: 300_000, state: 'scheduled' },
    ]);
    // January, as the first month shown, also holds the one past due.
    expect(mine(await opened('month=2019-01&from=2019-01'))).toEqual([
      { dueOn: '2018-12-20', amountMinor: 200_000, state: 'scheduled' },
    ]);
    expect(mine(await opened('month=2019-01'))).toEqual([]);

    // Another programme's grants are left out.
    const other = await t.aProgramme();
    expect(mine(await opened(`month=2019-02&programme=${other.id}`))).toEqual([]);
    await t.recorded(id, declined);
  });

  it('refuses a month that is not one and too many months', async () => {
    for (const query of ['from=2031-13', 'months=37', 'months=0']) {
      expect((await t.send(t.managerA, 'GET', `/console/commitments?${query}`)).statusCode).toBe(
        400,
      );
    }
  });
});
