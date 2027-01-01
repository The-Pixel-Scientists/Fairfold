// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funds held for donors (ADR 0133) through the whole API against the test
// database. The first part is the example in docs/admin/donor-funds.md: a
// real gift, a claim HMRC paid, a grant paid in part and paid back in part,
// and two charges, each figure worked out by hand. The rest is what is
// refused, what the donor said, and that another organisation sees nothing.

import { randomUUID } from 'node:crypto';

import type { Claim, Gift } from '@pixel-scientists/fundraising/contracts';
import {
  fundsMessages,
  fundsRefusals,
  shippedFundTypes,
  type AccountsFigures,
  type ChargeRuleInput,
  type ChargeRuleList,
  type ChargesTaken,
  type DonorViews,
  type DueCharge,
  type DueChargeList,
  type EntryInput,
  type EntryList,
  type Fund,
  type FundCharges,
  type FundInput,
  type FundsOverview,
  type Statement,
  type UseCheck,
  type UseDetail,
} from '@pixel-scientists/funds/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addReleased, addSubmission } from '../../../packages/db/test/grants/decision-fixtures.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused, sending } from './older-copy.ts';
import { expectRecordChanged } from './opened-at.ts';
import { answer, startProgrammeApi, type Problem, type ProgrammeApi } from './programme-api.ts';
import { events, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 60_000 });

type Staff = Member & Actor;

let t: ProgrammeApi;
let manager: Staff;
let fundraiser: Staff;
let claimer: Staff;
let reader: Staff;
let other: Staff;
let donor: { id: string; name: string };
let endowed: Fund;
let general: Fund;
let award: string;

const pounds = (amount: number) => Math.round(amount * 100);

const staff = async (tenant: ProgrammeApi['tenantA'], roles: string[]): Promise<Staff> => {
  const actor = await addActor(tenant, roles);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

const call = (
  member: Member,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
  signedInAgain = false,
) => t.send(member, method, `/console${path}`, body, 'console', signedInAgain ? new Date() : null);
const get = <T>(path: string, member: Member = manager) => answer<T>(call(member, 'GET', path));
const post = <T>(path: string, body?: unknown, status = 200) =>
  answer<T>(call(manager, 'POST', path, body), status);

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
const aFund = (change: Partial<FundInput> = {}) => post<Fund>('/funds', fundBody(change), 201);

const ruleBody = (change: Partial<ChargeRuleInput> = {}): ChargeRuleInput => ({
  name: `Synthetic charge ${randomUUID()}`,
  currency: 'GBP',
  basis: 'held',
  rate: 150,
  amountMinor: null,
  measured: 'end',
  countsGiftAid: false,
  every: 'quarter',
  fromCapital: false,
  toFundId: null,
  ...change,
});
async function aRule(change: Partial<ChargeRuleInput> = {}) {
  const body = ruleBody(change);
  const { rules } = await post<ChargeRuleList>('/fund-charge-rules', body);
  const rule = rules.find(({ name }) => name === body.name);
  if (rule === undefined) throw new Error('The rule was not added.');
  return rule;
}

const entry = (
  fund: Fund,
  kind: EntryInput['kind'],
  on: string,
  amount: number,
  change: Partial<EntryInput> = {},
) =>
  call(manager, 'POST', `/funds/${fund.id}/entries`, {
    kind,
    on,
    amountMinor: pounds(amount),
    onCapital: false,
    toFundId: null,
    note: '',
    ...change,
  } satisfies EntryInput);

const figure = (fund: Fund, asAt: string, amount: number, change: object = {}) =>
  call(manager, 'POST', `/funds/${fund.id}/accounts-figures`, {
    asAt,
    amountMinor: pounds(amount),
    overdrawn: false,
    promisedMinor: 0,
    capitalMinor: null,
    leftOut: [],
    note: '',
    ...change,
  });

const giftBody = (fund: Fund, receivedOn: string, amount: number) => ({
  donorId: donor.id,
  receivedOn,
  amountMinor: pounds(amount),
  currency: 'GBP',
  methodKey: 'transfer',
  reference: `From ${donor.name}`,
  campaignId: null,
  fundId: fund.id,
  restriction: '',
  promiseId: null,
  legacyId: null,
  askId: null,
  benefitMinor: 0,
  giftAidBar: null,
  thanksWanted: false,
  note: '',
});

const start = (fund: Fund, ruleId: string, startsOn: string) =>
  call(manager, 'POST', `/funds/${fund.id}/charges`, { ruleId, startsOn });
const dueOn = async (fund: Fund) =>
  (await get<DueChargeList>(`/fund-charges-due?fund=${fund.id}`)).due;
const take = (on: string, due: readonly DueCharge[], change: object = {}) =>
  call(manager, 'POST', '/fund-charges-due', {
    on,
    charges: due.map(({ fundChargeId, from, workedMinor }) => ({
      fundChargeId,
      from,
      workedMinor,
      amountMinor: workedMinor,
      note: '',
      ...change,
    })),
  });
const statement = (fund: Fund, from: string, to: string, member: Member = manager) =>
  call(member, 'GET', `/funds/${fund.id}/statement?from=${from}&to=${to}`);

beforeAll(async () => {
  t = await startProgrammeApi('41583');
  [manager, fundraiser, claimer, reader, other] = await Promise.all([
    staff(t.tenantA, ['funds_manager']),
    staff(t.tenantA, ['fundraiser']),
    staff(t.tenantA, ['gift_aid_claimer']),
    staff(t.tenantA, ['analyst']),
    staff(t.tenantB, ['funds_manager']),
  ]);
  for (const module of ['funds', 'fundraising']) {
    await switchModule(t.tenantA, module);
    await switchModule(t.tenantB, module);
  }
  const family = `Synthetic${randomUUID().slice(0, 6)}`;
  donor = {
    id: await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, {
        given_name: 'Robin',
        family_name: family,
        email: `${randomUUID()}@example.test`,
      }),
    ),
    name: `Robin ${family}`,
  };
  general = await aFund({ name: 'General fund', typeKey: 'unrestricted' });
  endowed = await aFund({
    name: 'Synthetic family fund',
    typeKey: 'endowment',
    donorId: donor.id,
    restriction: 'For young people on the coast.',
    keepsCapital: true,
    giftsToCapital: true,
    askDonor: true,
  });
}, 60_000);

afterAll(() => t.close());

describe('the worked example', () => {
  it('starts from the accounts, with how much of it is capital', async () => {
    const { figures, keepsCapital } = await answer<AccountsFigures>(
      figure(endowed, '2026-03-31', 100_000, { capitalMinor: pounds(90_000) }),
    );
    expect(keepsCapital).toBe(true);
    expect(figures).toMatchObject([
      { amountMinor: pounds(100_000), capitalMinor: pounds(90_000), leftOut: 0, leftOutMinor: 0 },
    ]);
  });

  it('adds a real gift and the Gift Aid HMRC paid on it to the capital', async () => {
    await answer<Gift>(
      call(fundraiser, 'POST', '/gifts', giftBody(endowed, '2026-04-10', 10_000)),
      201,
    );
    await answer(
      call(fundraiser, 'POST', '/gift-aid-declarations', {
        donorId: donor.id,
        way: 'paper',
        givenOn: '2026-04-10',
        giftId: null,
        fromOn: '2026-04-01',
        wording: 'Synthetic words a donor agreed to.',
        title: 'Mx',
        firstName: 'Robin',
        lastName: 'Synthetic',
        house: '14',
        address: 'Example Street, Exampleton',
        postcode: 'ZZ1 1ZZ',
        overseas: false,
        confirmedOn: null,
      }),
      201,
    );
    const claiming = <T>(path: string, body: unknown, status = 200) =>
      answer<T>(call(claimer, 'POST', `/gift-aid-claims${path}`, body, true), status);
    const claim = await claiming<Claim>('', { toOn: '2026-04-30' }, 201);
    await claiming(`/${claim.id}/sent`, {
      sentOn: '2026-05-01',
      hmrcReference: 'R68-0001',
      note: '',
    });
    await claiming(`/${claim.id}/settled`, {
      settledOn: '2026-05-20',
      receivedMinor: pounds(2500),
      note: '',
    });
    expect((await get<Fund>(`/funds/${endowed.id}`)).left).toMatchObject({
      receivedMinor: pounds(12_500),
      leftMinor: pounds(112_500),
      capitalMinor: pounds(102_500),
      afterMinor: pounds(10_000),
    });
  });

  it('takes a grant paid in part, and paid back in part, from what may be spent', async () => {
    const made = await asMigratorIn(t.tenantA.id, (client) => addReleased(client, t.tenantA));
    award = made.application;
    const payment = (dueOn: string, amount: number, paidOn: string | null) => ({
      dueOn,
      amountMinor: pounds(amount),
      basis: 'liability',
      paidOn,
    });
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${award}/payments`, {
        payments: [payment('2026-07-15', 4000, '2026-07-15'), payment('2027-01-15', 2000, null)],
      }),
    );
    const { payments } = await get<UseDetail>(`/award-funds/${award}`);
    for (const { id, amountMinor } of payments) {
      await answer(
        call(manager, 'PUT', `/award-funds/${award}/payments/${id}`, {
          funds: [{ fundId: endowed.id, amountMinor }],
          reason: 'Synthetic reason.',
        }),
      );
    }
    const back = await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'grants.repayment', {
        tenant_id: t.tenantA.id,
        application_id: award,
        amount_minor: pounds(150),
        received_on: '2026-11-01',
        created_by: made.manager,
      }),
    );
    await answer(
      call(manager, 'PUT', `/award-funds/${award}/payments/${back}`, {
        funds: [{ fundId: endowed.id, amountMinor: pounds(150) }],
        reason: 'Synthetic reason.',
      }),
    );
    expect((await get<Fund>(`/funds/${endowed.id}`)).left).toMatchObject({
      spentMinor: pounds(3850),
      promisedMinor: pounds(2000),
      capitalMinor: pounds(102_500),
    });
  });

  it('works out each charge, and takes it to the penny', async () => {
    const rule = await aRule({ name: 'Looking after the fund', toFundId: general.id });
    const { charges } = await answer<FundCharges>(start(endowed, rule.id, '2026-04-01'));
    expect(charges).toMatchObject([
      { startsOn: '2026-04-01', next: { from: '2026-04-01', to: '2026-06-30' } },
    ]);
    await answer(entry(endowed, 'income', '2026-06-30', 1200));
    const [spring] = await dueOn(endowed);
    expect(spring).toMatchObject({
      from: '2026-04-01',
      to: '2026-06-30',
      baseMinor: pounds(113_700),
      workedMinor: pounds(426.38),
      latestFigure: '2026-03-31',
    });
    if (spring === undefined) throw new Error('No charge is due.');
    expect((await answer<ChargesTaken>(take('2026-07-05', [spring]))).taken).toBe(1);

    await answer(entry(endowed, 'loss', '2026-09-30', 3300, { onCapital: true }));
    await answer(entry(endowed, 'release', '2026-10-01', 4000));
    const [summer] = await dueOn(endowed);
    expect(summer).toMatchObject({
      from: '2026-07-01',
      to: '2026-09-30',
      baseMinor: pounds(105_973.62),
      workedMinor: pounds(397.4),
    });
    if (summer === undefined) throw new Error('No charge is due.');
    await answer(take('2026-10-05', [summer]));
    // Someone who still has the old page open is told, and nothing is charged twice.
    await refused(take('2026-10-05', [summer]), fundsRefusals.chargeChanged);
  });

  it('says what is left to spend', async () => {
    expect((await get<Fund>(`/funds/${endowed.id}`)).left).toEqual({
      asAt: '2026-03-31',
      startMinor: pounds(100_000),
      receivedMinor: pounds(12_500),
      investedMinor: pounds(-2100),
      chargedMinor: pounds(823.78),
      chargesInMinor: 0,
      spentMinor: pounds(3850),
      leftMinor: pounds(105_726.22),
      keepsCapital: true,
      capitalMinor: pounds(95_200),
      promisedMinor: pounds(2000),
      afterMinor: pounds(8526.22),
    });
  });

  it('shows the charges coming into the fund they are paid to', async () => {
    const { entries } = await get<EntryList>(`/funds/${general.id}/entries`);
    expect(entries).toMatchObject([
      { kind: 'charge_in', amountMinor: pounds(397.4), otherFund: { id: endowed.id } },
      { kind: 'charge_in', amountMinor: pounds(426.38), otherFund: { id: endowed.id } },
    ]);
    await answer(figure(general, '2026-06-30', 1000));
    expect((await get<Fund>(`/funds/${general.id}`)).left).toMatchObject({
      chargesInMinor: pounds(823.78),
      leftMinor: pounds(1823.78),
    });
  });

  it('gives the donor a statement that adds up, the difference from the accounts shown', async () => {
    const { figures } = await answer<AccountsFigures>(
      figure(endowed, '2026-12-01', 105_800, { capitalMinor: pounds(95_250) }),
    );
    expect(figures[0]).toMatchObject({ expectedMinor: pounds(105_726.22) });
    const said = await answer<Statement>(statement(endowed, '2026-04-01', '2026-12-01'));
    expect(said).toMatchObject({
      fund: {
        name: 'Synthetic family fund',
        restriction: 'For young people on the coast.',
        donor: donor.name,
        keepsCapital: true,
      },
      opening: { totalMinor: pounds(100_000), capitalMinor: pounds(90_000) },
      lines: [
        { kind: 'gift', totalMinor: pounds(10_000), capitalMinor: pounds(10_000) },
        { kind: 'gift_aid', totalMinor: pounds(2500), capitalMinor: pounds(2500) },
        { kind: 'income', totalMinor: pounds(1200), capitalMinor: 0 },
        { kind: 'loss', totalMinor: pounds(-3300), capitalMinor: pounds(-3300) },
        { kind: 'returned', totalMinor: pounds(150), capitalMinor: 0 },
        { kind: 'spent', totalMinor: pounds(-4000), capitalMinor: 0 },
        { kind: 'charge', totalMinor: pounds(-823.78), capitalMinor: 0 },
        { kind: 'release', totalMinor: 0, capitalMinor: pounds(-4000) },
        { kind: 'difference', totalMinor: pounds(73.78), capitalMinor: pounds(50) },
      ],
      closing: { totalMinor: pounds(105_800), capitalMinor: pounds(95_250) },
      differences: [{ on: '2026-12-01', totalMinor: pounds(73.78) }],
      charges: [
        { on: '2026-07-05', name: 'Looking after the fund', amountMinor: pounds(426.38) },
        { on: '2026-10-05', from: '2026-07-01', to: '2026-09-30', amountMinor: pounds(397.4) },
      ],
      awards: [
        {
          id: award,
          awardMinor: pounds(6000),
          paidMinor: pounds(3850),
          toPayMinor: pounds(2000),
        },
      ],
      promisedMinor: pounds(2000),
      freeMinor: pounds(8550),
    });
    // In June the first payment had still to go, and so was all of it to pay.
    const june = await answer<Statement>(statement(endowed, '2026-04-01', '2026-06-30'));
    expect(june).toMatchObject({ closing: { totalMinor: pounds(113_700) }, charges: [] });
    await refused(statement(endowed, '2026-03-31', '2026-06-30'), fundsRefusals.statementStart);
    await refused(statement(endowed, '2026-04-01', '2099-01-01'), fundsMessages.statementPast, 400);
  });

  it('makes a charge that is taken out due again, worked out as it was', async () => {
    const { entries } = await get<EntryList>(`/funds/${endowed.id}/entries`);
    const autumn = entries.find(({ charge }) => charge?.from === '2026-07-01');
    const path = `/funds/${endowed.id}/entries/${autumn?.id ?? ''}/remove`;
    await post(path);
    await refused(call(manager, 'POST', path), fundsRefusals.entryRemoved);
    const again = (await dueOn(endowed)).find(({ from }) => from === '2026-07-01');
    expect(again).toMatchObject({ workedMinor: pounds(397.4), latestFigure: '2026-12-01' });
    if (again === undefined) throw new Error('No charge is due.');
    await refused(
      take('2026-10-05', [again], { amountMinor: pounds(300) }),
      fundsMessages.chargeNote,
      400,
    );
    await answer(
      take('2026-10-05', [again], { amountMinor: pounds(300), note: 'Agreed with the donor.' }),
    );
    const { charges } = await answer<Statement>(statement(endowed, '2026-10-01', '2026-12-01'));
    expect(charges).toMatchObject([{ amountMinor: pounds(300) }]);
    expect(JSON.stringify(charges)).not.toContain('Agreed with the donor');
  });
});

describe('a balance copied before the accounts had a charge', () => {
  it('still counts the charge, once', async () => {
    const fund = await aFund();
    await answer(figure(fund, '2026-05-31', 5000));
    const { entries } = await answer<EntryList>(
      entry(fund, 'charge', '2026-06-30', 200, { note: 'Synthetic review.' }),
    );
    const leftOut = entries.map(({ id }) => id);
    await refused(figure(fund, '2026-06-29', 5000, { leftOut }), fundsMessages.figureLeftOut, 400);
    const { figures } = await answer<AccountsFigures>(
      figure(fund, '2026-06-30', 5000, { leftOut }),
    );
    expect(figures[0]).toMatchObject({
      leftOut: 1,
      leftOutMinor: pounds(-200),
      expectedMinor: pounds(4800),
    });
    const left = async () => (await get<Fund>(`/funds/${fund.id}`)).left?.leftMinor;
    expect(await left()).toBe(pounds(4800));
    expect((await get<EntryList>(`/funds/${fund.id}/entries`)).entries[0]?.leftOut).toBe(true);
    // Taken out, it was never in the fund, so the balance stands as it was copied.
    await post(`/funds/${fund.id}/entries/${leftOut[0] ?? ''}/remove`);
    expect(await left()).toBe(pounds(5000));
  });
});

describe('charges', () => {
  it('are worked out from gifts and set sums too, and are nothing where nothing came in', async () => {
    const fund = await aFund();
    const share = await aRule({ basis: 'gifts', rate: 1000, measured: null, every: 'month' });
    const set = await aRule({ basis: 'set', rate: null, measured: null, amountMinor: 10_000 });
    await answer(start(fund, share.id, '2026-02-01'));
    await answer(start(fund, set.id, '2026-01-01'));
    const due = await dueOn(fund);
    const worked = (name: string) =>
      due.filter(({ rule }) => rule.name === name).map(({ workedMinor }) => workedMinor);
    expect(worked(share.name).slice(0, 2)).toEqual([0, 0]);
    expect(worked(set.name).slice(0, 3)).toEqual([2500, 2500, 2500]);
    const nothing = due.filter(({ workedMinor }) => workedMinor === 0).slice(0, 1);
    await answer(take('2026-06-01', nothing));
  });

  it('say where a gift that was charged for went back, and take nothing off', async () => {
    const fund = await aFund();
    const share = await aRule({ basis: 'gifts', rate: 500, measured: null });
    await answer(figure(fund, '2026-03-31', 0));
    await answer(start(fund, share.id, '2026-04-01'));
    const gift = await answer<Gift>(
      call(fundraiser, 'POST', '/gifts', giftBody(fund, '2026-05-10', 10_000)),
      201,
    );
    const [charged] = await dueOn(fund);
    if (charged === undefined) throw new Error('No charge is due.');
    expect(charged).toMatchObject({ workedMinor: pounds(500), givenBack: null });
    await answer(take('2026-07-05', [charged]));
    await answer(
      call(fundraiser, 'POST', `/gifts/${gift.id}/void`, {
        reason: 'refunded',
        givenBackOn: '2026-08-10',
      }),
    );
    expect((await dueOn(fund))[0]).toMatchObject({
      from: '2026-07-01',
      baseMinor: 0,
      workedMinor: 0,
      givenBack: { giftsMinor: pounds(10_000), chargeMinor: pounds(500) },
    });
  });

  it('wait for a balance where there is none to work them out from', async () => {
    const fund = await aFund();
    const rule = await aRule();
    await answer(start(fund, rule.id, '2026-01-01'));
    const [first] = await dueOn(fund);
    expect(first).toMatchObject({ workedMinor: null, baseMinor: null, latestFigure: null });
    if (first === undefined) throw new Error('No charge is due.');
    const taking = call(manager, 'POST', '/fund-charges-due', {
      on: '2026-04-01',
      charges: [
        {
          fundChargeId: first.fundChargeId,
          from: first.from,
          workedMinor: 0,
          amountMinor: 0,
          note: '',
        },
      ],
    });
    await refused(taking, fundsRefusals.chargeNoFigure);
  });

  it('are refused before the last day they are for, and in the future', async () => {
    const fund = await aFund();
    const rule = await aRule();
    await answer(figure(fund, '2025-12-31', 1000));
    await answer(start(fund, rule.id, '2026-01-01'));
    const [first] = await dueOn(fund);
    if (first === undefined) throw new Error('No charge is due.');
    await refused(take('2026-03-30', [first]), fundsMessages.chargeOn, 400);
    await refused(take('2099-03-30', [first]), fundsMessages.chargeOn, 400);
    const changed = { ...first, workedMinor: (first.workedMinor ?? 0) + 1 };
    await refused(take('2026-04-01', [changed]), fundsRefusals.chargeChanged);
  });

  it('come to the same in either order, with a balance copied in between', async () => {
    const fund = await aFund();
    const [one, two] = [await aRule(), await aRule()];
    await answer(figure(fund, '2025-12-31', 100_000));
    await answer(start(fund, one.id, '2026-01-01'));
    await answer(start(fund, two.id, '2026-01-01'));
    const first = async () => (await dueOn(fund)).filter(({ from }) => from === '2026-01-01');
    // A quarter of 1.5% of £100,000.00 is £375.00.
    expect((await first()).map(({ workedMinor }) => workedMinor)).toEqual([37_500, 37_500]);
    await answer(take('2026-03-31', (await first()).slice(0, 1)));
    await answer(figure(fund, '2026-03-31', 99_625));
    expect(await first()).toMatchObject([{ baseMinor: 10_000_000, workedMinor: 37_500 }]);
  });

  it('are never for the same days twice, and end where the organisation says', async () => {
    const fund = await aFund();
    const rule = await aRule();
    await answer(figure(fund, '2025-12-31', 1000));
    const { charges } = await answer<FundCharges>(start(fund, rule.id, '2026-01-01'));
    const charge = charges[0];
    await refused(start(fund, rule.id, '2026-04-01'), fundsRefusals.chargeOnFund);
    const [first] = await dueOn(fund);
    if (first === undefined || charge === undefined) throw new Error('No charge is due.');
    await answer(take('2026-04-01', [first]));
    const end = (endsOn: string | null) =>
      call(manager, 'POST', `/funds/${fund.id}/charges/${charge.id}/end`, { endsOn });
    await refused(end('2025-12-31'), fundsRefusals.chargeUsed);
    await refused(end('2026-04-30'), fundsMessages.chargeEnds, 400);
    const ended = await answer<FundCharges>(end('2026-03-31'));
    expect(ended.charges).toMatchObject([{ endsOn: '2026-03-31', next: null }]);
    expect(await dueOn(fund)).toEqual([]);
    await refused(start(fund, rule.id, '2026-03-01'), fundsMessages.chargeAgain, 400);
    await answer(start(fund, rule.id, '2026-06-01'));
    // The first one cannot go on now, because it would run into the second.
    await refused(end(null), fundsRefusals.chargeOnFund);
  });

  it('are not ended from a copy that somebody has changed since (#1213)', async () => {
    const fund = await aFund();
    const rule = await aRule();
    const opened = (await answer<FundCharges>(start(fund, rule.id, '2026-01-01'))).charges[0];
    const end = (endsOn: string | null, openedAt = '') =>
      t.send(
        manager,
        'POST',
        `/console/funds/${fund.id}/charges/${opened?.id ?? ''}/end`,
        { endsOn },
        'console',
        null,
        randomUUID(),
        { 'opened-at': openedAt },
      );
    const ended = await answer<FundCharges>(end('2026-03-31', opened?.updatedAt));
    await expectRecordChanged(end('2025-12-31', opened?.updatedAt));
    expect(await get<FundCharges>(`/funds/${fund.id}/charges`)).toEqual(ended);
    const goesOn = await answer<FundCharges>(end(null, ended.charges[0]?.updatedAt));
    expect(goesOn.charges).toMatchObject([{ endsOn: null }]);
  });

  it('keep the rate they were added with, and are archived to stop offering them', async () => {
    const rule = await aRule({ name: 'Synthetic yearly share' });
    await refused(
      call(manager, 'POST', '/fund-charge-rules', ruleBody({ name: 'synthetic YEARLY share' })),
      fundsRefusals.chargeNameTaken,
    );
    const change = (body: object) => call(manager, 'PUT', `/fund-charge-rules/${rule.id}`, body);
    expect((await change({ name: rule.name, archived: true, rate: 200 })).statusCode).toBe(400);
    const { rules } = await answer<ChargeRuleList>(change({ name: 'Old share', archived: true }));
    expect(rules.at(-1)).toMatchObject({ name: 'Old share', archived: true, rate: 150 });
    const fund = await aFund();
    await refused(start(fund, rule.id, '2026-01-01'), fundsRefusals.chargeArchived);
    const dollars = await aRule({ currency: 'USD' });
    await refused(start(fund, dollars.id, '2026-01-01'), fundsMessages.chargeRule, 400);
    const own = await aRule({ toFundId: fund.id });
    await refused(start(fund, own.id, '2026-01-01'), fundsRefusals.chargeSelf);
  });

  it('are not renamed from a copy that somebody has changed since (ADR 0089)', async () => {
    const rule = await aRule({ name: 'Synthetic rule before' });
    await expectOlderCopyRefused<ChargeRuleList>(sending(t, manager), {
      url: `/console/fund-charge-rules/${rule.id}`,
      read: '/console/fund-charge-rules',
      bodies: [
        { name: 'Synthetic rule archived', archived: true },
        { name: 'Synthetic rule after', archived: false },
      ],
      timeOf: ({ rules }) => rules.find(({ id }) => id === rule.id)?.updatedAt,
    });
  });

  it('are counted in what needs doing', async () => {
    const { todo } = await get<FundsOverview>('/funds-overview');
    const { due } = await get<DueChargeList>('/fund-charges-due');
    expect(due.length).toBeGreaterThan(0);
    expect(todo.chargesDue).toBe(due.length);
  });
});

describe('capital', () => {
  it('is released, and added to, only as far as there is some', async () => {
    const fund = await aFund({ keepsCapital: true });
    await answer(figure(fund, '2026-03-31', 1000, { capitalMinor: pounds(500) }));
    await refused(entry(fund, 'release', '2026-04-10', 500.01), fundsMessages.entryRelease, 400);
    await refused(entry(fund, 'keep', '2026-04-10', 500.01), fundsMessages.entryKeep, 400);
    await answer(entry(fund, 'release', '2026-04-10', 500));
    await refused(entry(fund, 'release', '2026-04-01', 0.01), fundsMessages.entryRelease, 400);
    await answer(entry(fund, 'keep', '2026-04-10', 1000));
    expect((await get<Fund>(`/funds/${fund.id}`)).left).toMatchObject({
      leftMinor: pounds(1000),
      capitalMinor: pounds(1000),
      afterMinor: 0,
    });
  });

  it('takes gifts from the day that is chosen, and leaves statements for the days before', async () => {
    const body = fundBody({ keepsCapital: true });
    const fund = await post<Fund>('/funds', body, 201);
    await answer(figure(fund, '2026-03-31', 1000, { capitalMinor: pounds(500) }));
    const given = (on: string, amount: number) =>
      answer(call(fundraiser, 'POST', '/gifts', giftBody(fund, on, amount)), 201);
    await given('2026-05-10', 300);
    await given('2026-07-10', 100);
    const change = (next: Partial<FundInput>) =>
      answer<Fund>(call(manager, 'PUT', `/funds/${fund.id}`, { ...body, ...next }));
    const capitalOn = async (to: string) =>
      (await answer<Statement>(statement(fund, '2026-04-01', to))).closing.capitalMinor;
    const both = async () => [await capitalOn('2026-05-31'), await capitalOn('2026-07-31')];
    expect(await both()).toEqual([pounds(500), pounds(500)]);

    const from = await change({ giftsToCapital: true, giftsToCapitalFrom: '2026-07-01' });
    expect(from.giftsToCapitalChangedOn).toEqual(['2026-07-01']);
    expect(await both()).toEqual([pounds(500), pounds(600)]);
    // Saving something else leaves the day alone.
    const renamed = { ...body, description: 'Synthetic words.' };
    const saved = await answer<Fund>(
      call(manager, 'PUT', `/funds/${fund.id}`, { ...renamed, giftsToCapital: true }),
    );
    expect(saved.giftsToCapitalChangedOn).toEqual(['2026-07-01']);
    // The day was wrong, and one save puts it right.
    const moved = await change({ giftsToCapital: true, giftsToCapitalFrom: '2026-05-01' });
    expect(moved.giftsToCapitalChangedOn).toEqual(['2026-05-01']);
    expect(await both()).toEqual([pounds(800), pounds(900)]);

    await change({ giftsToCapital: false, giftsToCapitalFrom: null });
    const every = await change({ giftsToCapital: true, giftsToCapitalFrom: null });
    expect(every.giftsToCapitalChangedOn).toEqual([]);
    expect(await both()).toEqual([pounds(800), pounds(900)]);
  });

  it('follows each gift with its Gift Aid, and with what is given back', async () => {
    const body = fundBody({ keepsCapital: true });
    const fund = await post<Fund>('/funds', body, 201);
    await answer(figure(fund, '2026-03-31', 1000, { capitalMinor: pounds(400) }));
    const given = (on: string, amount: number) =>
      answer<Gift>(call(fundraiser, 'POST', '/gifts', giftBody(fund, on, amount)), 201);
    const giveBack = (gift: Gift, on: string) =>
      answer(
        call(fundraiser, 'POST', `/gifts/${gift.id}/void`, { reason: 'refunded', givenBackOn: on }),
      );
    const change = (giftsToCapital: boolean, giftsToCapitalFrom: string) =>
      answer(
        call(manager, 'PUT', `/funds/${fund.id}`, { ...body, giftsToCapital, giftsToCapitalFrom }),
      );
    /** What HMRC pays on every gift not claimed on yet, in full. */
    const claimed = async (toOn: string, settledOn: string) => {
      const send = <T>(path: string, sent: unknown, status = 200) =>
        answer<T>(call(claimer, 'POST', `/gift-aid-claims${path}`, sent, true), status);
      const { id, taxMinor } = await send<Claim>('', { toOn }, 201);
      await send(`/${id}/sent`, { sentOn: settledOn, hmrcReference: 'R68-0002', note: '' });
      await send(`/${id}/settled`, { settledOn, receivedMinor: taxMinor, note: '' });
    };
    const closing = async (to: string) => {
      const said = await answer<Statement>(statement(fund, '2026-04-01', to));
      return [said.closing.totalMinor / 100, (said.closing.capitalMinor ?? 0) / 100];
    };

    // Gifts add to the capital in July and August, and may be spent before and after.
    const may = await given('2026-05-11', 300);
    const july = await given('2026-07-11', 200);
    await change(true, '2026-07-01');
    await change(false, '2026-09-01');
    expect(await closing('2026-07-31')).toEqual([1500, 600]);
    // Paid in September: £75.00 on the gift in May, to spend, and £50.00 on July's, to the capital.
    await claimed('2026-08-31', '2026-09-20');
    expect(await closing('2026-09-30')).toEqual([1625, 650]);
    await giveBack(may, '2026-10-05');
    expect(await closing('2026-10-05')).toEqual([1325, 650]);
    await giveBack(july, '2026-10-06');
    expect(await closing('2026-10-06')).toEqual([1125, 450]);
    // The next claim is £250.00 on a new gift, less the £125.00 HMRC paid on the two given back.
    await given('2026-10-10', 1000);
    await claimed('2026-10-31', '2026-11-20');
    expect(await closing('2026-11-30')).toEqual([2250, 400]);
  });

  it('is refused in a fund that keeps none', async () => {
    const fund = await aFund();
    await refused(entry(fund, 'release', '2026-01-01', 1), fundsMessages.capital, 400);
    await refused(
      entry(fund, 'gain', '2026-01-01', 1, { onCapital: true }),
      fundsMessages.capital,
      400,
    );
    await refused(figure(fund, '2026-01-01', 10, { capitalMinor: 5 }), fundsMessages.capital, 400);
    await refused(entry(fund, 'income', '2099-01-01', 1), fundsMessages.entryDay, 400);
  });

  it('never takes the gifts nobody chose a fund for', async () => {
    const settings = (incomeFundId: string) =>
      call(manager, 'PUT', '/fund-settings', {
        types: shippedFundTypes,
        warnDays: 90,
        incomeFundId,
      });
    await refused(settings(endowed.id), fundsMessages.incomeFundCapital, 400);
    // Gifts went to its capital until June, and a gift with no fund can be from before that.
    const earlier = fundBody({ keepsCapital: true, giftsToCapital: true });
    const until = await post<Fund>('/funds', earlier, 201);
    await answer(
      call(manager, 'PUT', `/funds/${until.id}`, {
        ...earlier,
        giftsToCapital: false,
        giftsToCapitalFrom: '2026-06-01',
      }),
    );
    await refused(settings(until.id), fundsMessages.incomeFundCapital, 400);
    // Its gifts are still to begin going there, which a new fund can say too.
    const later = await aFund({
      keepsCapital: true,
      giftsToCapital: true,
      giftsToCapitalFrom: '2099-01-01',
    });
    expect(later.giftsToCapitalChangedOn).toEqual(['2099-01-01']);
    await refused(settings(later.id), fundsMessages.incomeFundCapital, 400);
    await answer(settings(general.id));
    const body = fundBody({
      name: 'General fund',
      typeKey: 'unrestricted',
      keepsCapital: true,
      giftsToCapital: true,
    });
    await refused(call(manager, 'PUT', `/funds/${general.id}`, body), fundsRefusals.incomeCapital);
  });
});

describe('what the donor said', () => {
  const view = (fundId: string, answered: string, on = '2026-12-01', note = '') => ({
    fundId,
    answer: answered,
    on,
    note,
  });
  let asked: string;
  const views = () => `/award-funds/${asked}/donor-views`;

  it('is recorded on an application before it is decided', async () => {
    asked = await asMigratorIn(
      t.tenantA.id,
      async (client) => (await addSubmission(client, t.tenantA)).application,
    );
    const before = await get<DonorViews>(views());
    expect(before.views).toEqual([]);
    expect(before.funds).toEqual([
      { id: endowed.id, name: 'Synthetic family fund', donor: donor.name, asked: true },
    ]);
    const { views: said } = await post<DonorViews>(
      views(),
      view(endowed.id, 'declined', '2026-12-01', 'Synthetic words from the donor.'),
    );
    expect(said).toMatchObject([
      {
        answer: 'declined',
        donor: donor.name,
        latest: true,
        note: 'Synthetic words from the donor.',
      },
    ]);
    // The audit log has the answer, and never the note.
    const kept = JSON.stringify(await events(t.tenantA, 'funds.fund.donor_view_added'));
    expect(kept).toContain('declined');
    expect(kept).not.toContain('Synthetic words');
    await refused(
      call(manager, 'POST', views(), view(general.id, 'agreed')),
      fundsMessages.donorFund,
      400,
    );
    await refused(
      call(manager, 'POST', views(), view(endowed.id, 'agreed', '2099-01-01')),
      fundsMessages.entryDay,
      400,
    );
  });

  it('warns whoever chooses the fund, and stops nothing', async () => {
    const check = async () =>
      (
        await answer<UseCheck>(
          call(manager, 'POST', `/award-funds/${award}/check`, {
            funds: [{ fundId: endowed.id, amountMinor: 100 }],
            reason: '',
          }),
        )
      ).funds[0]?.warnings;
    expect(await check()).toContain('donor_not_asked');
    const path = `/award-funds/${award}/donor-views`;
    const { views: said } = await post<DonorViews>(path, view(endowed.id, 'declined'));
    expect(await check()).toContain('donor_declined');
    await post(path, view(endowed.id, 'agreed', '2026-12-02'));
    const after = await check();
    expect(after).not.toContain('donor_declined');
    expect(after).not.toContain('donor_not_asked');
    await post(`${path}/${said[0]?.id ?? ''}/remove`);
    await refused(
      call(manager, 'POST', `${path}/${said[0]?.id ?? ''}/remove`),
      fundsRefusals.viewRemoved,
    );
  });
});

describe('who can do what', () => {
  it('lets an analyst read, and only a member who looks after funds change anything', async () => {
    for (const path of [
      `/funds/${endowed.id}/entries`,
      `/funds/${endowed.id}/charges`,
      `/funds/${endowed.id}/statement?from=2026-04-01&to=2026-12-01`,
      '/fund-charge-rules',
      '/fund-charges-due',
      `/award-funds/${award}/donor-views`,
    ]) {
      expect((await call(reader, 'GET', path)).statusCode, path).toBe(200);
    }
    expect((await call(reader, 'POST', '/fund-charge-rules', ruleBody())).statusCode).toBe(403);
    expect((await call(reader, 'POST', `/award-funds/${award}/donor-views`, {})).statusCode).toBe(
      403,
    );
  });

  it('shows another organisation none of it', async () => {
    for (const path of [
      `/funds/${endowed.id}/entries`,
      `/funds/${endowed.id}/charges`,
      `/funds/${endowed.id}/statement?from=2026-04-01&to=2026-12-01`,
      `/award-funds/${award}/donor-views`,
    ]) {
      expect((await call(other, 'GET', path)).statusCode, path).toBe(404);
    }
    expect((await get<ChargeRuleList>('/fund-charge-rules', other)).rules).toEqual([]);
    expect((await get<DueChargeList>('/fund-charges-due', other)).due).toEqual([]);
  });
});
