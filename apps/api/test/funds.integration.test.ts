// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's routes through the whole API against the test database,
// as app_api: sessions proved to the database, the policy, the module
// switch, the approval service, row-level security, the triggers of
// migration 0409 and the audit log, for two organisations. Awards are made
// and released in the grant tool, and their payments scheduled and paid
// there; Fund Accounting reads them through it.

import { randomUUID } from 'node:crypto';

import {
  fundsMessages,
  fundsRefusals,
  shippedFundTypes,
  type Fund,
  type FundBudgets,
  type FundChoices,
  type FundInput,
  type FundList,
  type FundMonths,
  type FundSettings,
  type FundsOverview,
  type FundUseList,
  type Move,
  type MoveList,
  type Period,
  type PeriodBudgets,
  type UseCheck,
  type UseDetail,
  type UseList,
} from '@pixel-scientists/funds/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addReleased, addSubmission } from '../../../packages/db/test/grants/decision-fixtures.ts';
import { addOrganisation } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { decisionRow } from '../../../packages/db/test/grants/decision-fixtures.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused, sending } from './older-copy.ts';
import { answer, startProgrammeApi, type Problem, type ProgrammeApi } from './programme-api.ts';
import { events, type Member } from './settings-api.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

type Staff = Member & Actor;

let t: ProgrammeApi;
let manager: Staff;
let approver: Staff;
let reader: Staff;
let otherTenant: Staff;

const staff = async (tenant: ProgrammeApi['tenantA'], roles: string[]): Promise<Staff> => {
  const actor = await addActor(tenant, roles);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

beforeAll(async () => {
  t = await startProgrammeApi('41541');
  manager = await staff(t.tenantA, ['funds_manager']);
  approver = await staff(t.tenantA, ['funds_approver']);
  reader = await staff(t.tenantA, ['analyst']);
  otherTenant = await staff(t.tenantB, ['funds_manager']);
  await switchModule(t.tenantA, 'funds');
  await switchModule(t.tenantB, 'funds');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const call = (
  member: Member,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
  signedInAgain = false,
) => t.send(member, method, `/console${path}`, body, 'console', signedInAgain ? new Date() : null);

const get = <T>(path: string, member: Member = manager) => answer<T>(call(member, 'GET', path));
const put = <T>(path: string, body: unknown, member: Member = manager) =>
  answer<T>(call(member, 'PUT', path, body));
const post = <T>(path: string, body: unknown, status = 201, member: Member = manager) =>
  answer<T>(call(member, 'POST', path, body), status);

const refused = async (response: ReturnType<typeof call>, detail: string, status = 409) => {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  expect(got.json<Problem>().detail).toBe(detail);
};

const fundBody = (change: Partial<FundInput> = {}): FundInput => ({
  name: `Synthetic fund ${randomUUID()}`,
  code: null,
  typeKey: 'restricted',
  currency: 'GBP',
  description: '',
  restriction: '',
  donorId: null,
  uses: ['grants'],
  programmeIds: [],
  spendFrom: null,
  spendBy: null,
  keepsCapital: false,
  giftsToCapital: false,
  giftsToCapitalFrom: null,
  askDonor: false,
  ...change,
});

const aFund = (change: Partial<FundInput> = {}) => post<Fund>('/funds', fundBody(change));

const setBudget = (fund: Fund, period: Period, amountMinor: number) =>
  put<FundBudgets>(`/funds/${fund.id}/budgets/${period.id}`, { amountMinor, note: '' });

/** A released award of £15,000, with £5,000 due on each of `due`. */
async function anAward(...due: string[]): Promise<{ id: string; programme: string }> {
  const made = await asMigratorIn(t.tenantA.id, (client) => addReleased(client, t.tenantA));
  if (due.length > 0) {
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${made.application}/payments`, {
        payments: due.map((dueOn) => ({
          dueOn,
          amountMinor: 500_000,
          basis: 'liability',
          paidOn: null,
        })),
      }),
    );
  }
  return { id: made.application, programme: made.programme };
}

const split = (funds: readonly (readonly [Fund, number])[], reason = '') => ({
  funds: funds.map(([fund, amountMinor]) => ({ fundId: fund.id, amountMinor })),
  reason,
});

let year: Period;
let nextYear: Period;

describe('settings and periods', () => {
  it('ship four types of fund, which an organisation words and adds to but never removes', async () => {
    const shipped = await get<FundSettings>('/fund-settings');
    expect(shipped).toEqual({
      types: shippedFundTypes,
      warnDays: 90,
      incomeFundId: null,
      updatedAt: null,
    });

    const own = {
      key: 'hardship',
      label: 'Hardship appeals',
      treatment: 'restricted',
      description: '',
      archived: false,
    };
    const types = [...shipped.types, own];
    const saved = await put<FundSettings>('/fund-settings', {
      types,
      warnDays: 60,
      incomeFundId: null,
    });
    expect(saved.types.at(-1)).toEqual(own);
    await refused(
      call(manager, 'PUT', '/fund-settings', {
        types: shipped.types,
        warnDays: 60,
        incomeFundId: null,
      }),
      fundsMessages.typeKept,
      400,
    );
    const choices = await get<FundChoices>('/fund-choices');
    expect(choices.types.map(({ label }) => label)).toContain('Hardship appeals');
    expect(choices.currencies).toContain('GBP');
    // Another organisation keeps its own.
    expect((await get<FundSettings>('/fund-settings', otherTenant)).warnDays).toBe(90);
  });

  it('never share a day, and keep their budgets once closed', async () => {
    const make = (name: string, startsOn: string, endsOn: string) =>
      post<Period>('/fund-periods', { name, startsOn, endsOn });
    year = await make('2027 to 2028', '2027-04-01', '2028-03-31');
    nextYear = await make('2028 to 2029', '2028-04-01', '2029-03-31');
    await refused(
      call(manager, 'POST', '/fund-periods', {
        name: 'Overlap',
        startsOn: '2028-03-31',
        endsOn: '2028-05-01',
      }),
      fundsRefusals.periodOverlap,
    );
    await refused(
      call(manager, 'POST', '/fund-periods', {
        name: '2027 TO 2028',
        startsOn: '2030-01-01',
        endsOn: '2030-02-01',
      }),
      fundsRefusals.periodNameTaken,
    );

    const old = await make('2020 to 2021', '2020-04-01', '2021-03-31');
    const fund = await aFund();
    await setBudget(fund, old, 100);
    await post<Period>(`/fund-periods/${old.id}/close`, undefined, 200);
    await refused(
      call(manager, 'PUT', `/funds/${fund.id}/budgets/${old.id}`, { amountMinor: 1, note: '' }),
      fundsRefusals.periodClosed,
    );
    const open = await post<Period>(`/fund-periods/${old.id}/reopen`, undefined, 200);
    expect(open.closedAt).toBeNull();
    await setBudget(fund, old, 200);
  });
});

describe('a fund', () => {
  it('names its donor and programmes, keeps a history, and closes and opens again', async () => {
    const donorId = await asMigratorIn(t.tenantA.id, (client) =>
      addOrganisation(client, t.tenantA),
    );
    const programme = await t.aProgramme();
    const body = fundBody({
      code: 'R-204',
      donorId,
      restriction: 'Only for halls in the north of the county.',
      programmeIds: [programme.id],
      spendBy: '2028-06-30',
    });
    const fund = await post<Fund>('/funds', body);
    expect(fund).toMatchObject({
      type: { key: 'restricted', treatment: 'restricted' },
      donor: { id: donorId },
      programmes: [{ id: programme.id, title: programme.title }],
      figures: { budgetMinor: null, spentMinor: 0, promisedMinor: 0, freeMinor: null },
    });
    expect(fund.donor?.name).not.toBe('');

    await refused(
      call(manager, 'POST', '/funds', { ...fundBody(), name: body.name.toUpperCase() }),
      fundsRefusals.nameTaken,
    );
    await refused(
      call(manager, 'POST', '/funds', fundBody({ code: 'r-204' })),
      fundsRefusals.codeTaken,
    );
    // A donor or programme of another organisation reads as one that does not exist.
    const elsewhere = await asMigratorIn(t.tenantB.id, (client) =>
      addOrganisation(client, t.tenantB),
    );
    await refused(
      call(manager, 'POST', '/funds', fundBody({ donorId: elsewhere })),
      fundsMessages.donor,
      400,
    );

    const changed = await put<Fund>(`/funds/${fund.id}`, {
      ...body,
      restriction: 'Only for halls.',
      spendBy: '2028-07-31',
    });
    expect(changed.spendBy).toBe('2028-07-31');
    const [event] = await events(t.tenantA, 'funds.fund.changed');
    expect(event?.changes).toEqual({
      'funds.fund.spend_by': { before: '2028-06-30', after: '2028-07-31' },
      'funds.fund.restriction': { before: body.restriction, after: 'Only for halls.' },
    });
    const history = await get<{ events: { action: string }[] }>(`/funds/${fund.id}/history`);
    expect(history.events.map(({ action }) => action)).toEqual([
      'funds.fund.changed',
      'funds.fund.created',
    ]);

    expect((await post<Fund>(`/funds/${fund.id}/close`, undefined, 200)).closedAt).not.toBeNull();
    await refused(call(manager, 'PUT', `/funds/${fund.id}`, body), fundsRefusals.fundClosed);
    expect((await post<Fund>(`/funds/${fund.id}/reopen`, undefined, 200)).closedAt).toBeNull();
  });

  it('is read by a member who views funds, changed only by one who looks after them, and missing elsewhere', async () => {
    const fund = await aFund();
    expect((await get<Fund>(`/funds/${fund.id}`, reader)).id).toBe(fund.id);
    expect((await call(reader, 'POST', '/funds', fundBody())).statusCode).toBe(403);
    expect((await call(otherTenant, 'GET', `/funds/${fund.id}`)).statusCode).toBe(404);
    expect((await call(otherTenant, 'PUT', `/funds/${fund.id}`, fundBody())).statusCode).toBe(404);
    const list = await get<FundList>(`/funds?show=all`, otherTenant);
    expect(list.funds).toEqual([]);
  });
});

describe('the funds an award draws on', () => {
  it('share each payment in proportion, to the penny, in the period it is due or paid', async () => {
    const [first, second] = [await aFund(), await aFund()];
    await setBudget(first, year, 2_000_000);
    await setBudget(second, year, 1_000_000);
    await setBudget(first, nextYear, 0);
    const award = await anAward('2027-05-01', '2027-11-01');

    const before = await get<UseDetail>(`/award-funds/${award.id}`, reader);
    expect(before).toMatchObject({ state: 'none', amountMinor: 1_500_000, undatedMinor: 500_000 });

    // £10,000.01 and £4,999.99 of £15,000.
    const saved = await put<UseDetail>(
      `/award-funds/${award.id}`,
      split([
        [first, 1_000_001],
        [second, 499_999],
      ]),
    );
    expect(saved.state).toBe('matched');
    for (const payment of saved.payments) {
      expect(payment.own).toBe(false);
      const parts = payment.funds.map(({ amountMinor }) => amountMinor);
      expect(parts.reduce((total, part) => total + part, 0)).toBe(500_000);
    }

    // Pay the first instalment in the grant tool, on a day in the year.
    const schedule = await answer<{ payments: { id: string }[] }>(
      t.send(t.managerA, 'GET', `/console/submissions/${award.id}/payments`),
    );
    const [paying] = schedule.payments;
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query("UPDATE grants.payment SET paid_on = '2027-05-03' WHERE id = $1", [paying?.id]),
    );
    const after = await get<Fund>(`/funds/${first.id}`);
    expect(after.figures.spentMinor + after.figures.promisedMinor).toBe(1_000_001);
    expect(after.figures.spentMinor).toBeGreaterThan(333_000);
    expect(after.undatedMinor).toBeGreaterThan(333_000);

    const budgets = await get<FundBudgets>(`/funds/${first.id}/budgets`);
    const inYear = budgets.budgets.find(({ period }) => period.id === year.id);
    // The part with no date yet is in no period.
    expect((inYear?.figures.spentMinor ?? 0) + (inYear?.figures.promisedMinor ?? 0)).toBe(
      1_000_001 - after.undatedMinor,
    );
    const months = await get<FundMonths>(`/funds/${first.id}/months`);
    expect(months.months.map(({ month }) => month)).toEqual([
      '2027-05',
      '2027-06',
      '2027-07',
      '2027-08',
      '2027-09',
      '2027-10',
      '2027-11',
    ]);
    const uses = await get<FundUseList>(`/funds/${first.id}/uses`);
    expect(uses.uses).toEqual([
      expect.objectContaining({
        id: award.id,
        path: `/grants/${award.id}`,
        allocatedMinor: 1_000_001,
      }),
    ]);

    // One payment with a fund of its own leaves the others sharing as before.
    const other = saved.payments[1];
    await refused(
      call(
        manager,
        'PUT',
        `/award-funds/${award.id}/payments/${other?.id ?? ''}`,
        split([[second, 1]]),
      ),
      fundsRefusals.notPayment,
    );
    const own = await put<UseDetail>(
      `/award-funds/${award.id}/payments/${other?.id ?? ''}`,
      split([[second, 500_000]]),
    );
    expect(own.payments[1]).toMatchObject({
      own: true,
      funds: [{ fundId: second.id, amountMinor: 500_000 }],
    });
    expect(own.payments[0]?.own).toBe(false);
  });

  it('are checked, and break a limit only with a reason, which is kept', async () => {
    const programme = await t.aProgramme();
    const fund = await aFund({
      programmeIds: [programme.id],
      uses: ['activities'],
      spendFrom: '2027-06-01',
      spendBy: '2027-10-31',
    });
    await setBudget(fund, year, 100);
    const award = await anAward('2027-05-01', '2027-11-01', '2030-01-01');
    const all = split([[fund, 1_500_000]]);

    const found = await post<UseCheck>(`/award-funds/${award.id}/check`, all, 200);
    expect(found.funds).toEqual([
      {
        fundId: fund.id,
        warnings: ['before_start', 'after_end', 'other_programme', 'other_use', 'over_budget'],
      },
    ]);
    await refused(call(manager, 'PUT', `/award-funds/${award.id}`, all), fundsRefusals.warned, 400);
    const reason = 'The donor agreed to this in writing.';
    const saved = await put<UseDetail>(`/award-funds/${award.id}`, { ...all, reason });
    expect(saved.funds[0]).toMatchObject({ reason, warnings: found.funds[0]?.warnings });

    const warned = await get<UseList>('/award-funds?show=warned');
    expect(warned.uses.map(({ id }) => id)).toContain(award.id);
    const event = (await events(t.tenantA, 'funds.allocation.set')).at(-1);
    expect(event?.entity_id).toBe(award.id);
    expect(JSON.stringify(event?.changes)).not.toContain('donor');

    // The fund's own history has it by name, with the amount and the reason (#1110).
    interface History {
      events: { action: string; changes: Record<string, { before?: unknown; after?: unknown }> }[];
    }
    const latest = async () => (await get<History>(`/funds/${fund.id}/history`)).events[0];
    const name = (await get<UseDetail>(`/award-funds/${award.id}`)).name;
    expect(await latest()).toMatchObject({
      action: 'funds.fund.award_added',
      changes: {
        'funds.allocation.source_id': { after: name },
        'funds.allocation.amount_minor': { after: 1_500_000 },
        'funds.allocation.reason': { after: reason },
      },
    });
    expect(
      JSON.stringify((await events(t.tenantA, 'funds.fund.award_added')).map((e) => e.changes)),
    ).not.toContain('donor');
    await put<UseDetail>(`/award-funds/${award.id}`, split([]));
    expect(await latest()).toMatchObject({
      action: 'funds.fund.award_removed',
      changes: {
        'funds.allocation.source_id': { before: name },
        'funds.allocation.amount_minor': { before: 1_500_000 },
        'funds.allocation.reason': { before: reason },
      },
    });
    await put<UseDetail>(`/award-funds/${award.id}`, { ...all, reason });

    const over = await get<FundList>('/funds?show=over&period=' + year.id);
    expect(over.funds.map(({ id }) => id)).toContain(fund.id);
  });

  it('stay as they were in a year that is closed (#1103)', async () => {
    const [first, second] = [await aFund(), await aFund()];
    const past = await post<Period>('/fund-periods', {
      name: '2022 to 2023',
      startsOn: '2022-04-01',
      endsOn: '2023-03-31',
    });
    await Promise.all([setBudget(first, past, 2_000_000), setBudget(second, past, 2_000_000)]);
    const award = await anAward('2022-06-01', '2027-11-01', '2027-12-01');
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        "UPDATE grants.payment SET paid_on = '2022-06-01' WHERE application_id = $1 AND due_on = '2022-06-01'",
        [award.id],
      ),
    );
    const reason = 'No budget is set for the later year.';
    const on = (fund: Fund) => split([[fund, 1_500_000]], reason);
    await put<UseDetail>(`/award-funds/${award.id}`, on(first));
    await post<Period>(`/fund-periods/${past.id}/close`, undefined, 200);
    await refused(
      call(manager, 'PUT', `/award-funds/${award.id}`, on(second)),
      fundsRefusals.yearClosed,
    );
    // What is not yet paid can still come from somewhere else.
    const next = (await get<UseDetail>(`/award-funds/${award.id}`)).payments[1]?.id ?? '';
    await post<Period>(`/fund-periods/${past.id}/reopen`, undefined, 200);
    await put<UseDetail>(`/award-funds/${award.id}`, on(second));
    await post<Period>(`/fund-periods/${past.id}/close`, undefined, 200);
    expect(
      (
        await put<UseDetail>(
          `/award-funds/${award.id}/payments/${next}`,
          split([[second, 500_000]], reason),
        )
      ).payments[1]?.own,
    ).toBe(true);
  });

  it('never add up to more than the award, and are open funds in its currency', async () => {
    const [fund, closed, euros] = [await aFund(), await aFund(), await aFund({ currency: 'EUR' })];
    await post(`/funds/${closed.id}/close`, undefined, 200);
    const award = await anAward();
    await refused(
      call(manager, 'PUT', `/award-funds/${award.id}`, split([[fund, 1_500_001]])),
      fundsRefusals.overAward,
    );
    for (const wrong of [closed, euros]) {
      await refused(
        call(manager, 'PUT', `/award-funds/${award.id}`, split([[wrong, 1]])),
        fundsMessages.fund,
        400,
      );
    }
    expect(
      (await call(reader, 'PUT', `/award-funds/${award.id}`, split([[fund, 1]]))).statusCode,
    ).toBe(403);
    expect((await call(otherTenant, 'PUT', `/award-funds/${award.id}`, split([]))).statusCode).toBe(
      404,
    );
  });

  it('leave out an award the applicant has not been told of', async () => {
    const made = await asMigratorIn(t.tenantA.id, async (client) => {
      const submission = await addSubmission(client, t.tenantA);
      await insertRow(client, 'grants.decision', decisionRow(t.tenantA, submission));
      return submission;
    });
    expect((await call(manager, 'GET', `/award-funds/${made.application}`)).statusCode).toBe(404);
    expect((await get<UseList>(`/award-funds?show=all&use=${made.application}`)).total).toBe(0);
  });
});

describe('a move between budgets', () => {
  let from: Fund;
  let to: Fund;

  const ask = (change: object = {}) => ({
    fromFundId: from.id,
    fromPeriodId: year.id,
    toFundId: to.id,
    toPeriodId: year.id,
    amountMinor: 250_000,
    reason: 'More halls than planned.',
    ...change,
  });
  const budgetOf = async (fund: Fund) =>
    (await get<FundBudgets>(`/funds/${fund.id}/budgets`)).budgets.find(
      ({ period }) => period.id === year.id,
    );

  beforeAll(async () => {
    from = await aFund();
    to = await aFund({ typeKey: 'unrestricted' });
    await setBudget(from, year, 1_000_000);
  });

  it('changes both budgets only when someone else approves it', async () => {
    const move = await post<Move>('/fund-moves', ask());
    expect(move).toMatchObject({
      status: 'requested',
      warnings: ['from_bound'],
      approval: { approvals: 0, requiredApprovals: 1, canDecide: false, canWithdraw: true },
    });
    expect((await budgetOf(from))?.movedMinor).toBe(0);
    expect((await get<FundsOverview>('/funds-overview')).todo.movesWaiting).toBe(1);

    // Whoever asked cannot approve, and an approver signs in again first.
    expect((await call(manager, 'POST', `/fund-moves/${move.id}/approve`)).statusCode).toBe(403);
    const stale = await call(approver, 'POST', `/fund-moves/${move.id}/approve`);
    expect(stale.statusCode).toBe(403);
    await refused(call(manager, 'POST', `/funds/${to.id}/close`), fundsRefusals.moveWaiting);

    const inbox = await answer<{ approvals: { id: string }[] }>(
      t.send(approver, 'GET', '/console/approvals'),
    );
    expect(JSON.stringify(inbox)).toContain(move.id);

    const applied = await answer<Move>(
      call(approver, 'POST', `/fund-moves/${move.id}/approve`, undefined, true),
    );
    expect(applied).toMatchObject({ status: 'applied', approval: { approvals: 1 } });
    expect(await budgetOf(from)).toMatchObject({
      setMinor: 1_000_000,
      movedMinor: -250_000,
      figures: { budgetMinor: 750_000 },
    });
    expect(await budgetOf(to)).toMatchObject({ setMinor: 0, figures: { budgetMinor: 250_000 } });
    await refused(
      call(approver, 'POST', `/fund-moves/${move.id}/approve`, undefined, true),
      fundsRefusals.moveSettled,
    );
  });

  it('is checked again on the day, and confirmed when it has become worse (#1107)', async () => {
    const [short, other] = [await aFund({ typeKey: 'unrestricted' }), await aFund()];
    await setBudget(short, year, 1_000_000);
    const { id } = await post<Move>(
      '/fund-moves',
      ask({ fromFundId: short.id, toFundId: other.id }),
    );
    const read = () => get<Move>(`/fund-moves/${id}`, approver);
    expect(await read()).toMatchObject({
      warnings: [],
      now: { warnings: [], freeAfterMinor: 750_000, worse: false },
    });
    // £10,000 of an award is put on the fund while the move waits.
    const award = await anAward('2027-05-01', '2027-11-01');
    await put<UseDetail>(
      `/award-funds/${award.id}`,
      split([[short, 1_000_000]], 'It is all this fund has.'),
    );
    expect(await read()).toMatchObject({
      warnings: [],
      now: { warnings: ['leaves_short'], freeAfterMinor: -250_000, worse: true },
    });
    const approve = (query = '') =>
      call(approver, 'POST', `/fund-moves/${id}/approve${query}`, undefined, true);
    await refused(approve(), fundsRefusals.moveWorse);
    expect((await read()).approval.approvals).toBe(0);
    expect(await answer<Move>(approve('?confirmed=yes'))).toMatchObject({
      status: 'applied',
      now: null,
    });
    const [event] = (await events(t.tenantA, 'funds.budget_move.applied')).slice(-1);
    expect(event?.changes).toEqual({ 'funds.budget_move.warnings': { after: ['leaves_short'] } });
  });

  it('is rejected or withdrawn with no change, and never takes more than the budget', async () => {
    const first = await post<Move>('/fund-moves', ask());
    const rejected = await answer<Move>(
      call(
        approver,
        'POST',
        `/fund-moves/${first.id}/reject`,
        { reasonCode: 'missing_evidence' },
        true,
      ),
    );
    expect(rejected.status).toBe('rejected');
    const second = await post<Move>('/fund-moves', ask());
    const withdrawn = await post<Move>(`/fund-moves/${second.id}/withdraw`, undefined, 200);
    expect(withdrawn.status).toBe('withdrawn');
    expect((await budgetOf(from))?.figures.budgetMinor).toBe(750_000);

    await refused(
      call(manager, 'POST', '/fund-moves', ask({ amountMinor: 750_001 })),
      fundsRefusals.budgetShort,
    );
    await refused(
      call(manager, 'POST', '/fund-moves', ask({ fromPeriodId: nextYear.id })),
      fundsRefusals.budgetMissing,
    );
    const list = await get<MoveList>(`/fund-moves?fund=${from.id}`);
    expect(list.moves.map(({ status }) => status)).toEqual(['withdrawn', 'rejected', 'applied']);
    expect((await call(otherTenant, 'GET', `/fund-moves/${first.id}`)).statusCode).toBe(404);
  });
});

describe("the landing page and the year's budgets", () => {
  it('count what each list holds', async () => {
    // A closed award with no fund is nobody's job, so neither the count nor the list has it.
    const closed = await anAward();
    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'grants.closeout', {
        tenant_id: t.tenantA.id,
        application_id: closed.id,
        award_minor: 1_500_000,
        paid_minor: 0,
        released_minor: 1_500_000,
        underspend_minor: 0,
        closed_by: t.managerA.membershipId,
      }),
    );
    const unfunded = await get<UseList>('/award-funds?show=none');
    expect(unfunded.uses.map(({ id }) => id)).not.toContain(closed.id);
    const overview = await get<FundsOverview>('/funds-overview');
    const total = async (path: string) => (await get<{ total: number }>(path)).total;
    expect(overview.todo.awardsUnfunded).toBe(await total('/award-funds?show=none'));
    expect(overview.todo.fundsOver).toBe(await total('/funds?show=over'));
    expect(overview.todo.fundsUnbudgeted).toBe(await total('/funds?show=unbudgeted'));
    expect(overview.openFunds).toBe(await total('/funds?show=open'));
  });

  it('show every fund with the year before it', async () => {
    const next = await get<PeriodBudgets>(`/fund-budgets?period=${nextYear.id}`);
    expect(next.previous?.id).toBe(year.id);
    expect(next.budgets.length).toBeGreaterThan(5);
    expect(next.budgets.some(({ previousFigures }) => previousFigures?.spentMinor !== 0)).toBe(
      true,
    );
  });
});

describe('a save from a copy somebody has changed since (ADR 0089)', () => {
  const sendIt = () => sending(t, manager);
  const url = (path: string) => `/console${path}`;

  it('is refused for a period', async () => {
    const dates = { startsOn: '2040-04-01', endsOn: '2041-03-31' };
    const made = await post<Period>('/fund-periods', { name: '2040 to 2041', ...dates });
    await expectOlderCopyRefused<{ periods: Period[] }, Period>(sendIt(), {
      url: url(`/fund-periods/${made.id}`),
      read: url('/fund-periods'),
      bodies: [
        { name: 'Forty', ...dates },
        { name: 'Forty-one', ...dates },
      ],
      timeOf: ({ periods }) => periods.find(({ id }) => id === made.id)?.updatedAt,
      savedAt: ({ updatedAt }) => updatedAt,
    });
  });

  it('is refused for a budget, the first one too, and its history keeps the note it had', async () => {
    const fund = await aFund();
    const bodies = [
      { amountMinor: 100, note: 'Agreed by trustees.' },
      { amountMinor: 200, note: 'Agreed by nobody.' },
    ] as const;
    await expectOlderCopyRefused<FundBudgets>(sendIt(), {
      url: url(`/funds/${fund.id}/budgets/${year.id}`),
      read: url(`/funds/${fund.id}/budgets`),
      bodies,
      timeOf: ({ budgets }) => budgets.find(({ period }) => period.id === year.id)?.updatedAt,
    });
    const history = await get<object>(`/funds/${fund.id}/history`);
    expect(JSON.stringify(history)).toContain('Agreed by trustees.');
  });

  it('is refused for the funds of an award and of one payment, also where one was only taken off', async () => {
    const award = await anAward('2026-10-01');
    const [kept, other] = [await aFund(), await aFund()];
    const path = `/award-funds/${award.id}`;
    await expectOlderCopyRefused<UseDetail>(sendIt(), {
      url: url(path),
      bodies: [
        split(
          [
            [kept, 100],
            [other, 200],
          ],
          'Synthetic reason.',
        ),
        split([[kept, 100]], 'Synthetic reason.'),
      ],
    });
    const both = split(
      [
        [kept, 100],
        [other, 200],
      ],
      'Synthetic reason.',
    );
    await put(path, both);
    // A closed fund keeps its part as it was, so only the other's going says that anything changed.
    await post(`/funds/${kept.id}/close`, undefined, 200);
    await expectOlderCopyRefused<UseDetail>(sendIt(), {
      url: url(path),
      bodies: [split([[kept, 100]], 'Synthetic reason.'), split([])],
    });

    const { payments } = await get<UseDetail>(path);
    const payment = payments[0];
    await expectOlderCopyRefused<UseDetail>(sendIt(), {
      url: url(`${path}/payments/${payment?.id ?? ''}`),
      read: url(path),
      bodies: [split([[other, 500_000]], 'Synthetic reason.'), split([])],
      timeOf: (detail) => detail.payments[0]?.updatedAt,
    });
  });
});

describe('with the tool off', () => {
  it('answers no route', async () => {
    await switchModule(t.tenantB, 'funds', false);
    expect((await call(otherTenant, 'GET', '/funds-overview')).statusCode).toBe(404);
  });
});
