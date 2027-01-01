// SPDX-License-Identifier: AGPL-3.0-or-later
//
// More than one currency (#144), through the whole API against the test
// database, as app_api: the funder's base currency and the currencies it
// awards in, exchange rates recorded for good, a round in euros whose award
// must be in euros, and an instalment sent to Payments that keeps the euro
// amount and the pounds it was worth on the day, at the rate then in use.

import { currencyMessages } from '@pixel-scientists/domain/platform';
import { noRateMessage, programmeMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addActor } from './approvals-support.ts';
import { startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { switchModule } from './modules-on.ts';
import { answer, roundBody, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41490');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const euros = (amount: number) => ({ amountMinor: amount * 100, currency: 'EUR' });
const inEuros = {
  budget: euros(50_000),
  awardMinimum: euros(1_000),
  awardMaximum: euros(25_000),
};

interface Settings {
  base: string;
  awardCurrencies: string[];
  baseFixed: boolean;
}

interface Rates {
  base: string;
  current: { currency: string; rate: { rate: string; effectiveOn: string } | null }[];
  history: { currency: string; rate: string; effectiveOn: string; recordedBy: string }[];
}

const SETTINGS = '/console/settings/currencies';
const RATES = '/console/exchange-rates';
const today = new Date().toISOString().slice(0, 10);

const setCurrencies = (body: object, member = t.adminA) => t.send(member, 'PUT', SETTINGS, body);

describe('the currencies a funder awards in', () => {
  it('start as pounds alone, and only an administrator changes them', async () => {
    expect(await answer<Settings>(t.send(t.adminA, 'GET', SETTINGS))).toEqual({
      base: 'GBP',
      awardCurrencies: ['GBP'],
      baseFixed: false,
      updatedAt: expect.any(String) as string,
    });
    expect((await t.send(t.managerA, 'GET', SETTINGS)).statusCode).toBe(403);
    expect((await setCurrencies({ base: 'GBP', awardCurrencies: ['GBP', 'XYZ'] })).statusCode).toBe(
      400,
    );
    const saved = await answer<Settings>(
      setCurrencies({ base: 'GBP', awardCurrencies: ['GBP', 'EUR'] }),
    );
    expect(saved.awardCurrencies).toEqual(['GBP', 'EUR']);
    const [event] = await t.rows<{ changes: Record<string, unknown> }>(
      `SELECT changes FROM app.audit_event WHERE action = 'platform.currencies.updated'
          AND tenant_id = $1`,
      [t.tenantA.id],
    );
    expect(event?.changes).toMatchObject({
      'app.tenant.award_currencies': { before: 'GBP', after: 'GBP,EUR' },
    });
  });

  it('are the ones a round can be in, base first, for whoever sets up rounds', async () => {
    expect(await answer(t.send(t.managerA, 'GET', '/console/award-currencies'))).toEqual({
      base: 'GBP',
      currencies: ['GBP', 'EUR'],
    });
  });
});

describe('a round in euros', () => {
  it('is set up in one currency the funder awards in', async () => {
    const { programmeId } = await t.openRound();
    const path = `/console/programmes/${programmeId}/rounds`;
    const dollars = await t.send(
      t.managerA,
      'POST',
      path,
      roundBody({
        budget: { amountMinor: 100_000, currency: 'USD' },
        awardMinimum: { amountMinor: 1_000, currency: 'USD' },
        awardMaximum: { amountMinor: 10_000, currency: 'USD' },
      }),
    );
    expect(dollars.statusCode).toBe(400);
    expect(dollars.json<Problem>().errors).toEqual([
      { field: 'body.currency', message: programmeMessages.currencyNotTaken },
    ]);
    const mixed = await t.send(
      t.managerA,
      'POST',
      path,
      roundBody({ ...inEuros, awardMaximum: { amountMinor: 2_500_000, currency: 'GBP' } }),
    );
    expect(mixed.statusCode).toBe(400);
    expect(JSON.stringify(mixed.json())).toContain(programmeMessages.sameCurrency);
    const round = await answer<{ budget: { currency: string } }>(
      t.send(t.managerA, 'POST', path, roundBody(inEuros)),
      201,
    );
    expect(round.budget.currency).toBe('EUR');
  });

  it('awards in euros, keeps them once anyone applies, and sends euros to Payments at the day’s rate', async () => {
    const open = await t.reviewRound({ round: inEuros });
    const roundId = open.open.round.id;
    const submissionId = await t.submission(open);

    const fixed = await t.send(
      t.managerA,
      'PUT',
      `/console/rounds/${roundId}`,
      roundBody({
        opensAt: open.open.round.opensAt,
        closesAt: open.open.round.closesAt,
        budget: { amountMinor: 5_000_000, currency: 'GBP' },
        awardMinimum: { amountMinor: 100_000, currency: 'GBP' },
        awardMaximum: { amountMinor: 2_500_000, currency: 'GBP' },
      }),
    );
    expect(fixed.statusCode).toBe(409);
    expect(fixed.json<Problem>().detail).toBe(programmeMessages.currencyFixed);

    const inPounds = await t.record(submissionId, {
      outcome: 'accepted',
      amount: { amountMinor: 1_500_000, currency: 'GBP' },
    });
    expect(inPounds.statusCode).toBe(400);
    const decision = await answer<{ amount: { currency: string } }>(
      t.record(submissionId, { outcome: 'accepted', amount: euros(10_000) }),
    );
    expect(decision.amount).toEqual(euros(10_000));
    await answer(t.release(roundId));

    await switchModule(t.tenantA, 'finance');
    const schedulePath = `/console/submissions/${submissionId}/payments`;
    const schedule = await answer<{ currency: string; payments: { id: string }[] }>(
      t.send(t.managerA, 'PUT', schedulePath, {
        payments: [
          {
            dueOn: '2027-05-01',
            amountMinor: 1_000_000,
            basis: 'liability',
            condition: '',
            paidOn: null,
          },
        ],
      }),
    );
    expect(schedule.currency).toBe('EUR');
    const paymentId = schedule.payments[0]?.id ?? '';

    const noRate = await t.send(t.managerA, 'POST', `${schedulePath}/${paymentId}/send`);
    expect(noRate.statusCode).toBe(409);
    expect(noRate.json<Problem>().detail).toBe(noRateMessage('EUR'));

    // Partners' shares are in the award's currency. A random audit compares awards in the base
    // currency, so it leaves this one out until there is a rate, and says which rate is missing.
    const partners = await answer<{ currency: string; awardMinor: number }>(
      t.send(t.managerA, 'GET', `/console/submissions/${submissionId}/partners`),
    );
    expect(partners).toMatchObject({ currency: 'EUR', awardMinor: 1_000_000 });
    const programmeId = open.open.programmeId;
    const auditPool = (rules: object) =>
      answer<{
        population: number;
        awardedMinor: number;
        currency: string;
        missingRates: string[];
      }>(t.send(t.managerA, 'POST', '/console/audit-samples/pool', { programmeId, ...rules }));
    expect(await auditPool({ minAwardMinor: 1 })).toMatchObject({
      population: 0,
      currency: 'GBP',
      missingRates: ['EUR'],
    });

    // A rate for the base, or for a currency not awarded in, is refused; one for euros is kept.
    const forPounds = await t.send(t.adminA, 'POST', RATES, {
      currency: 'GBP',
      rate: '1',
      effectiveOn: today,
    });
    expect(forPounds.json<Problem>().errors).toEqual([
      { field: 'body.currency', message: currencyMessages.isBase },
    ]);
    const forYen = await t.send(t.adminA, 'POST', RATES, {
      currency: 'JPY',
      rate: '0.0052',
      effectiveOn: today,
    });
    expect(forYen.json<Problem>().errors).toEqual([
      { field: 'body.currency', message: currencyMessages.notAwarded },
    ]);
    expect(
      (
        await t.send(t.managerA, 'POST', RATES, {
          currency: 'EUR',
          rate: '0.85',
          effectiveOn: today,
        })
      ).statusCode,
    ).toBe(403);
    await answer(
      t.send(t.adminA, 'POST', RATES, { currency: 'EUR', rate: '0.85125', effectiveOn: today }),
      201,
    );
    const later = new Date(Date.now() + 86_400_000 * 30).toISOString().slice(0, 10);
    await answer(
      t.send(t.adminA, 'POST', RATES, { currency: 'EUR', rate: '0.9', effectiveOn: later }),
      201,
    );
    const rates = await answer<Rates>(t.send(t.adminA, 'GET', RATES));
    expect(rates.current).toEqual([
      {
        currency: 'EUR',
        rate: expect.objectContaining({ rate: '0.85125', effectiveOn: today }) as unknown,
      },
    ]);
    expect(rates.history.map(({ rate }) => rate)).toEqual(['0.9', '0.85125']);

    // €10,000 is £8,512.50 at today's rate: inside a band up to £9,000, outside one from it.
    expect(await auditPool({ maxAwardMinor: 900_000 })).toMatchObject({
      population: 1,
      awardedMinor: 851_250,
      missingRates: [],
    });
    expect((await auditPool({ minAwardMinor: 900_000 })).population).toBe(0);
    const sample = await answer<{ grants: { submission: { currency: string } }[] }>(
      t.send(t.managerA, 'POST', '/console/audit-samples', {
        title: 'Euro awards',
        rules: { programmeId },
        size: 1,
      }),
      201,
    );
    expect(sample.grants[0]?.submission.currency).toBe('EUR');

    // A round's dashboard is in its own currency; its programme's, in pounds at today's rate (#354).
    type Dashboard = {
      round: { programme: { id: string } };
      currency: string;
      figures: { awardedMinor: number };
    };
    const roundDashboard = await answer<Dashboard>(
      t.send(t.managerA, 'GET', `/console/rounds/${roundId}/dashboard`),
    );
    expect(roundDashboard).toMatchObject({ currency: 'EUR', figures: { awardedMinor: 1_000_000 } });
    const programmeDashboard = await answer<{
      currency: string;
      missingRates: string[];
      rounds: { id: string; awardedMinor: number; budgetMinor: number }[];
    }>(
      t.send(
        t.managerA,
        'GET',
        `/console/programmes/${roundDashboard.round.programme.id}/dashboard`,
      ),
    );
    expect(programmeDashboard.currency).toBe('GBP');
    expect(programmeDashboard.missingRates).toEqual([]);
    expect(programmeDashboard.rounds.find(({ id }) => id === roundId)?.awardedMinor).toBe(851_250);

    // Payments takes a request only from a session the database can prove (migration 0144).
    const actor = await addActor(t.tenantA, ['programme_manager']);
    const sender = {
      userId: actor.userId,
      membershipId: actor.id,
      tenant: t.tenantA,
      app: 'console' as const,
      token: actor.token,
    };
    await answer(t.send(sender, 'POST', `${schedulePath}/${paymentId}/send`));
    const [request] = await t.rows<{
      amount_minor: string;
      currency: string;
      base_currency: string;
      rate: string;
      base_amount_minor: string;
    }>(
      `SELECT amount_minor, currency, base_currency, rate, base_amount_minor
         FROM finance.payment_request WHERE source_id = $1`,
      [paymentId],
    );
    expect(request).toEqual({
      amount_minor: '1000000',
      currency: 'EUR',
      base_currency: 'GBP',
      rate: '0.85125000',
      base_amount_minor: '851250',
    });

    // With a payment asked for, the base currency is fixed; euros stay while the round is open.
    const settings = await answer<Settings>(t.send(t.adminA, 'GET', SETTINGS));
    expect(settings.baseFixed).toBe(true);
    const moved = await setCurrencies({ base: 'EUR', awardCurrencies: ['EUR', 'GBP'] });
    expect(moved.statusCode).toBe(409);
    expect(moved.json<Problem>().detail).toBe(currencyMessages.baseFixed);
    const dropped = await setCurrencies({ base: 'GBP', awardCurrencies: ['GBP'] });
    expect(dropped.statusCode).toBe(409);
    expect(dropped.json<Problem>().detail).toBe(currencyMessages.inUse('EUR'));
  });
});
