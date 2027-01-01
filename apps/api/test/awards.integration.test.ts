// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An award after it is made (v0.5.0), through the whole API against the test
// database, as app_api: staff write and offer an agreement once the decision
// is released, and the grantee accepts it in the portal; conditions are met
// or waived; once agreed, the schedule changes only through a variation; and
// the award closes, releasing what was never paid. The audit log holds ids
// and states, never the terms or a reason. payments.integration.test.ts sends
// instalments against an agreement and its conditions, and asks for,
// approves and applies a variation, with real sessions, and writes money
// back. Money paid back is recorded and voided here (migration 0304).

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { awardMessages, financeMessages } from '@pixel-scientists/grants/contracts';
import { organisationFigures } from '@pixel-scientists/grants/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { registerHandlers } from '../../../modules/grants/src/server/finance/register.ts';
import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';
import type { Member } from './settings-api.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

// The API's own role, for the board pack's figures, which grants lends the pack outside any route.
const apiSettings = databaseSettings('app_api', 2);
const asApi = createDatabase<unknown>({
  host: apiSettings.host,
  port: apiSettings.port,
  database: apiSettings.database,
  password: apiSettings.password,
  role: 'app_api',
  maxConnections: 2,
  applicationName: 'tps-api-tests',
});

beforeAll(async () => {
  t = await startMessagesApi('41161');
}, 60_000);

afterAll(async () => {
  // Offering an agreement queues the email to the applicant; no worker runs here.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await asApi.destroy();
  await t.close();
});

interface Award {
  awardMinor: number | null;
  decidedMinor: number | null;
  released: boolean;
  paidMinor: number;
  repaidMinor: number;
  writtenBackMinor: number;
  stillToPayMinor: number;
  repayments: { id: string; amountMinor: number; status: string; reference: string | null }[];
  agreement: { terms: string; state: string; acceptedAt: string | null } | null;
  conditions: { id: string; title: string; paymentId: string | null; state: string }[];
  variations: {
    id: string;
    status: string;
    awardAfterMinor: number;
    mine: boolean;
    approval: { canDecide: boolean } | null;
  }[];
  closeout: { releasedMinor: number; paidMinor: number; underspendMinor: number } | null;
  closeBlockers: string[];
}

interface Schedule {
  awardMinor: number | null;
  payments: { id: string; amountMinor: number; dueOn: string; sent: { status: string } | null }[];
}

const staff = (id: string, tail = '') => `/console/submissions/${id}${tail}`;
const mine = (id: string, tail = '') => `/portal/applications/${id}${tail}`;

const read = (id: string, member: Member = t.managerA) =>
  answer<Award>(t.send(member, 'GET', staff(id, '/award')));

const post = (id: string, tail: string, body?: unknown, member: Member = t.managerA) =>
  t.send(member, 'POST', staff(id, tail), body);

const refused = async (response: ReturnType<typeof post>, detail: string, status = 409) => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(detail);
};

/** An award of £25,000 with two instalments, its decision released. */
async function awarded() {
  const made = await t.submitted();
  await t.recorded(made.id, accepted(25_000));
  const schedule = await answer<Schedule>(
    t.send(t.managerA, 'PUT', staff(made.id, '/payments'), {
      payments: [
        { dueOn: '2027-04-01', amountMinor: 1_500_000, basis: 'liability', paidOn: null },
        { dueOn: '2027-10-01', amountMinor: 1_000_000, basis: 'liability', paidOn: null },
      ],
    }),
  );
  return { ...made, schedule };
}

describe('an award after it is made', () => {
  it('is offered with an agreement, accepted, its condition met, and closed', async () => {
    const { id, round, schedule } = await awarded();
    const [first, second] = schedule.payments;
    if (first === undefined || second === undefined) throw new Error('No instalments.');

    expect(await read(id)).toMatchObject({
      awardMinor: 2_500_000,
      released: false,
      agreement: null,
      conditions: [],
    });

    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/agreement'), {
        terms: 'Synthetic terms.\n\nSpend the grant on the hall roof.',
      }),
    );
    // The grantee is offered nothing before they are told of the award.
    await refused(post(id, '/agreement/offer'), awardMessages.notReleased);
    await answer(t.release(round.open.round.id));
    const offered = await answer<Award>(post(id, '/agreement/offer'));
    expect(offered.agreement?.state).toBe('offered');
    expect((await t.applicantMessages(id)).at(-1)?.body).toContain('Grant agreement');

    // An offered agreement keeps its terms.
    const changed = await t.send(t.managerA, 'PUT', staff(id, '/agreement'), { terms: 'Other.' });
    expect(changed.statusCode).toBe(409);

    // A condition on the first instalment.
    const withCondition = await answer<Award>(
      t.send(t.managerA, 'PUT', staff(id, '/conditions'), {
        conditions: [{ title: 'A signed bank mandate', paymentId: first.id }],
      }),
    );
    const [condition] = withCondition.conditions;
    if (condition === undefined) throw new Error('No condition.');

    const seen = await answer<{ agreement: { state: string } | null; conditions: unknown[] }>(
      t.send(t.ann, 'GET', mine(id, '/agreement'), undefined, 'portal'),
    );
    expect(seen.agreement?.state).toBe('offered');
    expect(seen.conditions).toHaveLength(1);
    const unconfirmed = await t.send(t.ann, 'POST', mine(id, '/agreement/accept'), {}, 'portal');
    expect(unconfirmed.statusCode).toBe(400);
    const agreed = await answer<{ agreement: { state: string } }>(
      t.send(t.ann, 'POST', mine(id, '/agreement/accept'), { confirm: true }, 'portal'),
    );
    expect(agreed.agreement.state).toBe('accepted');

    const met = await answer<Award>(
      post(id, `/conditions/${condition.id}/decide`, { outcome: 'met' }),
    );
    expect(met.conditions[0]?.state).toBe('met');
    await refused(
      post(id, `/conditions/${condition.id}/decide`, { outcome: 'waived' }),
      awardMessages.conditionDecided,
    );
    // An instalment with a condition stays on the schedule.
    expect(met.conditions[0]?.paymentId).toBe(first.id);

    // Once agreed, the schedule changes through a variation alone.
    const direct = t.send(t.managerA, 'PUT', staff(id, '/payments'), { payments: [] });
    await refused(direct, awardMessages.agreedUseVariation);
    // (payments.integration.test.ts asks for, approves and applies a variation with real sessions.)

    await refused(
      post(id, '/close', { underspendMinor: 1 }),
      awardMessages.underspendTooLarge,
      400,
    );
    const closed = await answer<Award>(post(id, '/close', { underspendMinor: 0, note: '' }));
    expect(closed.closeout).toMatchObject({ paidMinor: 0, releasedMinor: 2_500_000 });
    await refused(post(id, '/close', { underspendMinor: 0 }), awardMessages.closed);

    const [listed] = (
      await answer<
        { status: string; id: string }[] | { applications: { id: string; status: string }[] }
      >(t.send(t.ann, 'GET', '/portal/applications', undefined, 'portal')).then((answered) =>
        Array.isArray(answered) ? answered : answered.applications,
      )
    ).filter((application) => application.id === id);
    expect(listed?.status).toBe('closed');

    const events = await t.rows<{ action: string; changes: object }>(
      `SELECT action, changes FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'grants.application.%'
        ORDER BY occurred_at, id`,
      [id],
    );
    const actions = events.map((event) => event.action);
    for (const action of [
      'agreement_saved',
      'agreement_offered',
      'agreement_accepted',
      'conditions_changed',
      'condition_decided',
      'closed',
    ]) {
      expect(actions).toContain(`grants.application.${action}`);
    }
    expect(JSON.stringify(events)).not.toContain('Synthetic');
  });

  it('takes money paid back, open or closed, never more than was paid', async () => {
    const made = await t.submitted();
    await t.recorded(made.id, accepted(25_000));
    await answer<Schedule>(
      t.send(t.managerA, 'PUT', staff(made.id, '/payments'), {
        payments: [
          { dueOn: '2026-04-01', amountMinor: 1_500_000, basis: 'liability', paidOn: '2026-04-02' },
          { dueOn: '2027-10-01', amountMinor: 1_000_000, basis: 'liability', paidOn: null },
        ],
      }),
    );
    await answer(t.release(made.round.open.round.id));
    const { id } = made;
    expect(await read(id)).toMatchObject({
      paidMinor: 1_500_000,
      repaidMinor: 0,
      writtenBackMinor: 0,
      stillToPayMinor: 1_000_000,
      repayments: [],
    });

    const back = (
      amountMinor: number,
      receivedOn = '2026-12-01',
      reference: string | null = null,
    ) => post(id, '/repayments', { amountMinor, receivedOn, reference });
    await refused(back(20_000, '2099-01-01'), awardMessages.receivedOn, 400);
    // A wrong century is refused in words, not by the database with a failure nobody can read.
    for (const slip of ['1999-12-01', '0026-12-01']) {
      const answered = await back(20_000, slip);
      expect(answered.statusCode, slip).toBe(400);
      expect(answered.json<Problem>().errors, slip).toEqual([
        { field: 'body.receivedOn', message: awardMessages.receivedOn },
      ]);
    }
    // Money cannot come back before any of it was paid (#1078).
    await refused(
      back(20_000, '2026-04-01'),
      'Nothing was paid before 2 April 2026, so nothing can have come back. Enter that day or a later one.',
      400,
    );
    await refused(back(1_500_001), awardMessages.repaymentTooLarge, 400);
    const repaid = await answer<Award>(back(20_000, '2026-12-01', 'BACS 1201'));
    expect(repaid.repaidMinor).toBe(20_000);
    expect(repaid.repayments[0]).toMatchObject({ amountMinor: 20_000, status: 'recorded' });
    // The same amount, day and reference again is asked about first (#1166).
    await refused(back(20_000, '2026-12-01', 'BACS 1201'), awardMessages.repaymentAgain);
    const both = await answer<Award>(
      post(id, '/repayments', {
        amountMinor: 20_000,
        receivedOn: '2026-12-01',
        reference: 'BACS 1201',
        another: true,
      }),
    );
    expect(both.repaidMinor).toBe(40_000);
    await answer(post(id, `/repayments/${both.repayments[0]?.id ?? ''}/void`));
    // No more can come back than was paid, counting what came back already.
    await refused(back(1_480_001), awardMessages.repaymentTooLarge, 400);

    const repayment = repaid.repayments[0]?.id ?? '';
    const voided = await answer<Award>(post(id, `/repayments/${repayment}/void`));
    expect(voided.repaidMinor).toBe(0);
    expect(voided.repayments[0]?.status).toBe('voided');
    await refused(post(id, `/repayments/${repayment}/void`), awardMessages.repaymentVoided);
    expect((await answer<Award>(back(20_000))).repaidMinor).toBe(20_000);

    const events = await t.rows<{ action: string; changes: object }>(
      `SELECT action, changes FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'grants.application.%'
        ORDER BY occurred_at, id`,
      [id],
    );
    const actions = events.map((event) => event.action);
    expect(actions).toContain('grants.application.repayment_recorded');
    expect(actions).toContain('grants.application.repayment_voided');
    expect(JSON.stringify(events)).not.toContain('BACS');
  });

  it('saves and varies a schedule around an instalment kept with a year typed short (#579)', async () => {
    const { id, schedule } = await awarded();
    const [first, second] = schedule.payments;
    // What an earlier version kept when the year was typed short.
    await t.rows(`UPDATE grants.payment SET due_on = '0026-04-01' WHERE id = $1`, [first?.id]);
    const old = {
      id: first?.id,
      dueOn: '0026-04-01',
      amountMinor: 1_500_000,
      basis: 'liability',
      paidOn: null,
    };
    const later = {
      id: second?.id,
      dueOn: '2027-10-01',
      amountMinor: 500_000,
      basis: 'liability',
      paidOn: null,
    };
    const added = { dueOn: '2028-04-01', amountMinor: 500_000, basis: 'liability', paidOn: null };
    const save = (payments: unknown[]) =>
      t.send(t.managerA, 'PUT', staff(id, '/payments'), { payments });

    // The row nobody touched goes back as it is kept, and the rows around it are saved.
    const saved = await answer<Schedule>(save([old, later, added]));
    expect(saved.payments.map(({ dueOn }) => dueOn)).toEqual([
      '0026-04-01',
      '2027-10-01',
      '2028-04-01',
    ]);
    // A new day, or a changed one, is still held to the range, each in its own box.
    const slips = await save([
      { ...old, dueOn: '0027-04-01' },
      later,
      { ...added, id: saved.payments[2]?.id, paidOn: '0026-04-02' },
      { ...added, dueOn: '0029-04-01', amountMinor: 1 },
    ]);
    expect(slips.statusCode, slips.body).toBe(400);
    expect(slips.json<Problem>().errors).toEqual([
      { field: 'body.payments.0.dueOn', message: financeMessages.dueOn },
      { field: 'body.payments.2.paidOn', message: financeMessages.paidOn },
      { field: 'body.payments.3.dueOn', message: financeMessages.dueOn },
    ]);
    // And the day that was typed short can be put right.
    const right = await answer<Schedule>(
      save([{ ...old, dueOn: '2026-04-01' }, later, { ...added, id: saved.payments[2]?.id }]),
    );
    expect(right.payments[0]?.dueOn).toBe('2026-04-01');
  });

  it('asks for a variation around an instalment kept with a year typed short (#579)', async () => {
    const { id, schedule } = await awarded();
    const [first, second] = schedule.payments;
    await t.rows(`UPDATE grants.payment SET due_on = '0026-04-01' WHERE id = $1`, [first?.id]);
    const row = (payment: (typeof schedule.payments)[number] | undefined, change: object = {}) => ({
      id: payment?.id,
      dueOn: payment?.dueOn,
      amountMinor: payment?.amountMinor,
      basis: 'liability',
      paidOn: null,
      ...change,
    });
    const ask = (payments: unknown[]) =>
      post(id, '/variations', {
        kind: 'move',
        reason: 'The second instalment moves to the new year.',
        awardMinor: 2_500_000,
        payments,
      });

    const slip = await ask([
      row(first, { dueOn: '0026-04-01' }),
      row(second, { dueOn: '0028-01-15' }),
    ]);
    expect(slip.statusCode, slip.body).toBe(400);
    expect(slip.json<Problem>().errors).toEqual([
      { field: 'body.payments.1.dueOn', message: financeMessages.dueOn },
    ]);
    const asked = await ask([
      row(first, { dueOn: '0026-04-01' }),
      row(second, { dueOn: '2028-01-15' }),
    ]);
    // Its days are taken. (This member cannot ask for an approval: payments.integration.test.ts
    // asks for, approves and applies a variation with real sessions.)
    expect([400, 500], asked.body).not.toContain(asked.statusCode);
  });

  it('is in the grants register with what it is worth, what is paid and what is due next', async () => {
    const { id, schedule } = await awarded();
    const [first, second] = schedule.payments;
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/payments'), {
        payments: [
          {
            id: first?.id,
            dueOn: '2027-04-01',
            amountMinor: 1_500_000,
            basis: 'liability',
            paidOn: '2026-04-02',
          },
          {
            id: second?.id,
            dueOn: '2027-10-01',
            amountMinor: 1_000_000,
            basis: 'liability',
            paidOn: null,
          },
        ],
      }),
    );
    type Register = {
      totals: { grants: number; awardedMinor: number; paidMinor: number };
      grants: {
        id: string;
        organisation: { id: string };
        programme: { id: string };
        status: string;
        awardMinor: number;
        paidMinor: number;
        remainingMinor: number;
        nextPayment: { dueOn: string; amountMinor: number } | null;
      }[];
      pages: number;
    };
    const register = await answer<Register>(
      t.send(t.managerA, 'GET', '/console/grants?sort=decided'),
    );
    const row = register.grants.find((grant) => grant.id === id);
    // The decision is recorded but not yet sent to the applicant.
    expect(row).toMatchObject({
      status: 'to_release',
      awardMinor: 2_500_000,
      paidMinor: 1_500_000,
      remainingMinor: 1_000_000,
      nextPayment: { dueOn: '2027-10-01', amountMinor: 1_000_000 },
    });
    expect(register.totals.grants).toBeGreaterThanOrEqual(1);
    expect(register.totals.paidMinor).toBeGreaterThanOrEqual(1_500_000);

    // The programmes list adds up the same grants, programme by programme (#277).
    const programmeId = row?.programme.id ?? '';
    const ofProgramme = await answer<Register & { totals: { live: number } }>(
      t.send(t.managerA, 'GET', `/console/grants?programme=${programmeId}`),
    );
    const figures = await answer<{
      currency: string;
      programmes: {
        id: string;
        grants: number;
        live: number;
        awardedMinor: number;
        paidMinor: number;
      }[];
    }>(t.send(t.managerA, 'GET', '/console/programme-figures'));
    expect(figures.currency).toBe('GBP');
    expect(figures.programmes.find((found) => found.id === programmeId)).toEqual({
      id: programmeId,
      grants: ofProgramme.totals.grants,
      live: ofProgramme.totals.live,
      awardedMinor: ofProgramme.totals.awardedMinor,
      paidMinor: ofProgramme.totals.paidMinor,
    });
    const elsewhere = await answer<{ programmes: { id: string }[] }>(
      t.send(t.managerB, 'GET', '/console/programme-figures'),
    );
    expect(elsewhere.programmes.map((found) => found.id)).not.toContain(programmeId);

    // One organisation's grants, as its record in CRM shows them.
    const organisationId = row?.organisation.id ?? '';
    const theirs = await answer<Register>(
      t.send(t.managerA, 'GET', `/console/grants?organisation=${organisationId}`),
    );
    expect(theirs.grants.map((grant) => grant.id)).toContain(id);
    expect(theirs.grants.every((grant) => grant.organisation.id === organisationId)).toBe(true);
    const nobody = await answer<Register>(
      t.send(
        t.managerA,
        'GET',
        '/console/grants?organisation=00000000-0000-4000-8000-000000000000',
      ),
    );
    expect(nobody.totals.grants).toBe(0);
    const applied = await answer<{ submissions: { id: string; organisation: { id: string } }[] }>(
      t.send(t.managerA, 'GET', `/console/submissions?organisationId=${organisationId}`),
    );
    expect(applied.submissions.map((submission) => submission.id)).toContain(id);
    expect(
      applied.submissions.every((submission) => submission.organisation.id === organisationId),
    ).toBe(true);

    // One person's applications, as their record in CRM shows them.
    const [applicant] = await t.rows<{ applicant_person_id: string }>(
      'SELECT applicant_person_id FROM grants.application WHERE id = $1',
      [id],
    );
    const made = await answer<{ submissions: { id: string }[]; total: number }>(
      t.send(
        t.managerA,
        'GET',
        `/console/submissions?applicantPersonId=${applicant?.applicant_person_id ?? ''}`,
      ),
    );
    expect(made.submissions.map((submission) => submission.id)).toContain(id);
    const none = await answer<{ total: number }>(
      t.send(
        t.managerA,
        'GET',
        '/console/submissions?applicantPersonId=00000000-0000-4000-8000-000000000000',
      ),
    );
    expect(none.total).toBe(0);

    const closed = await answer<Register>(
      t.send(t.managerA, 'GET', '/console/grants?status=closed'),
    );
    expect(closed.grants.map((grant) => grant.id)).not.toContain(id);
    const other = await answer<Register>(t.send(t.managerB, 'GET', '/console/grants'));
    expect(other.grants.map((grant) => grant.id)).not.toContain(id);
    const bad = await t.send(t.managerA, 'GET', '/console/grants?status=paused');
    expect(bad.statusCode).toBe(400);
  });

  it('gives a board pack what was paid however it was paid, and the year’s grant-making (#347)', async () => {
    const { id, round, schedule } = await awarded();
    const [first, second] = schedule.payments;
    if (first === undefined || second === undefined) throw new Error('No instalments.');
    await answer(t.release(round.open.round.id));
    const today = new Date().toISOString().slice(0, 10);
    // One recorded paid on the grant today; one sent to Payments, which paid it.
    await t.rows('UPDATE grants.payment SET paid_on = $2 WHERE id = $1', [first.id, today]);
    await t.rows(
      `UPDATE grants.payment SET requested_at = now(),
              requested_by = (SELECT id FROM app.membership LIMIT 1)
        WHERE id = $1`,
      [second.id],
    );
    const [owner] = await t.rows<{ organisation_id: string }>(
      'SELECT organisation_id FROM grants.application WHERE id = $1',
      [id],
    );
    const organisationId = owner?.organisation_id ?? '';
    const paidThroughPayments = (_tx: unknown, ids: readonly string[]) =>
      Promise.resolve(
        new Map(ids.map((paymentId) => [paymentId, { status: 'paid' as const, paidOn: today }])),
      );
    const figures = (states?: typeof paidThroughPayments) =>
      withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
        organisationFigures(tx as never, [organisationId], states),
      );
    const [without] = await figures();
    const [withPayments] = await figures(paidThroughPayments);
    expect(withPayments?.paidMinor).toBe((without?.paidMinor ?? 0) + 1_000_000);

    const year = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      registerHandlers({ payments: undefined }).grantMakingYear(tx as never),
    );
    expect((year?.from ?? '') <= today && today <= (year?.to ?? '')).toBe(true);
    const [inRound] = await t.rows<{ programme_id: string }>(
      'SELECT programme_id FROM grants.round WHERE id = $1',
      [round.open.round.id],
    );
    const line = year?.programmes.find(({ id: programme }) => programme === inRound?.programme_id);
    // Awarded and paid today; the other instalment is with Payments, which says nothing here.
    expect(line).toMatchObject({ awarded: 1, awardedMinor: 2_500_000 });
    expect(line?.paidMinor).toBeGreaterThanOrEqual(1_500_000);

    // An offer withdrawn is no grant any more, though what was paid on it was paid (#1207).
    await t.rows(
      `INSERT INTO grants.grant_status (tenant_id, application_id, status, effective_on, recorded_by)
       VALUES ($1, $2, 'offer_withdrawn', '2026-12-01', $3)`,
      [t.tenantA.id, id, t.managerA.membershipId],
    );
    const [withdrawn] = await figures();
    expect(withdrawn).toMatchObject({
      funded: (without?.funded ?? 0) - 1,
      awardedMinor: (without?.awardedMinor ?? 0) - 2_500_000,
      paidMinor: without?.paidMinor,
    });
  });

  it('counts in what the funder awarded and paid each year (#281)', async () => {
    type Years = {
      currency: string;
      missingRates: string[];
      years: {
        year: number;
        name: string;
        awarded: number;
        awardedMinor: number;
        paidMinor: number;
      }[];
    };
    const yearsOf = (member: Member = t.managerA) =>
      answer<Years>(t.send(member, 'GET', '/console/grant-years'));
    const before = await yearsOf();
    const { id, schedule } = await awarded();
    const [first] = schedule.payments;
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/payments'), {
        payments: schedule.payments.map((payment) => ({
          id: payment.id,
          dueOn: payment.dueOn,
          amountMinor: payment.amountMinor,
          basis: 'liability',
          paidOn: payment.id === first?.id ? '2019-04-02' : null,
        })),
      }),
    );
    const after = await yearsOf();
    expect(after.currency).toBe('GBP');
    const [decided] = await t.rows<{ year: number }>(
      // The financial year it was decided in, which starts in April here (#349).
      `SELECT (extract(year FROM recorded_at AT TIME ZONE 'UTC')
                - CASE WHEN extract(month FROM recorded_at AT TIME ZONE 'UTC') < 4 THEN 1 ELSE 0 END
              )::int AS year
         FROM grants.decision WHERE application_id = $1`,
      [id],
    );
    const year = (answered: Years, wanted: number) =>
      answered.years.find((row) => row.year === wanted) ?? {
        awarded: 0,
        awardedMinor: 0,
        paidMinor: 0,
      };
    const awardedIn = decided?.year ?? 0;
    expect(year(after, awardedIn).awarded - year(before, awardedIn).awarded).toBe(1);
    expect(year(after, awardedIn).awardedMinor - year(before, awardedIn).awardedMinor).toBe(
      2_500_000,
    );
    // Paid in the year it was paid, not the year it was awarded or due.
    expect(year(after, 2019).paidMinor - year(before, 2019).paidMinor).toBe(1_500_000);
    expect(after.years.find((row) => row.year === 2019)?.name).toBe('2019/20');
    expect(after.years.map((row) => row.year)).toEqual(
      [...after.years.map((row) => row.year)].sort((a, b) => a - b),
    );
    // Another funder's years never hold this grant.
    const other = await yearsOf(t.managerB);
    expect(year(other, 2019).paidMinor).toBe(0);
  });

  it("puts an award in the financial year of the funder's own day, not the day in UTC (#855)", async () => {
    type Years = { years: { year: number; awarded: number }[] };
    const { id, round } = await awarded();
    // Half past midnight on 1 April 2018 in London, still 31 March in UTC.
    await t.rows('UPDATE grants.decision SET recorded_at = $2 WHERE application_id = $1', [
      id,
      '2018-03-31T23:30:00Z',
    ]);
    const [inRound] = await t.rows<{ programme_id: string }>(
      'SELECT programme_id FROM grants.round WHERE id = $1',
      [round.open.round.id],
    );
    const programme = `/console/programmes/${inRound?.programme_id ?? ''}/dashboard`;
    for (const path of ['/console/grant-years', programme]) {
      const { years } = await answer<Years>(t.send(t.managerA, 'GET', path));
      expect(years.find(({ year }) => year === 2018)?.awarded, path).toBe(1);
      expect(
        years.some(({ year }) => year === 2017),
        path,
      ).toBe(false);
    }
  });

  it("sums up the funder's grants for Home in one read (#294)", async () => {
    await awarded();
    type Totals = {
      grants: number;
      live: number;
      awardedMinor: number;
      unreleasedMinor: number;
      paidMinor: number;
    };
    const overview = await answer<{
      totals: Totals;
      unreleased: number;
      mine: { live: number; late: number };
      years: { year: number }[];
    }>(t.send(t.managerA, 'GET', '/console/grant-overview'));
    const all = await answer<{ totals: Totals }>(t.send(t.managerA, 'GET', '/console/grants'));
    const unsent = await answer<{ totals: Totals }>(
      t.send(t.managerA, 'GET', '/console/grants?status=to_release'),
    );
    const mine = await answer<{ totals: Totals }>(
      t.send(t.managerA, 'GET', '/console/grants?officer=me&status=live'),
    );
    const late = await answer<{ totals: Totals }>(
      t.send(t.managerA, 'GET', '/console/grants?officer=me&status=live&late=yes'),
    );
    const years = await answer<{ years: unknown[] }>(
      t.send(t.managerA, 'GET', '/console/grant-years'),
    );
    // The same figures the register gives, filter by filter.
    expect(overview.totals).toEqual(all.totals);
    expect(overview.unreleased).toBe(unsent.totals.grants);
    expect(overview.unreleased).toBeGreaterThanOrEqual(1);
    // How much of what was awarded is not yet released (#955).
    expect(overview.totals.unreleasedMinor).toBe(unsent.totals.awardedMinor);
    expect(overview.totals.unreleasedMinor).toBeGreaterThan(0);
    expect(mine.totals.unreleasedMinor).toBe(0);
    expect(overview.mine).toEqual({ live: mine.totals.grants, late: late.totals.grants });
    expect(overview.years).toEqual(years.years);
    // Another funder sees only its own.
    const other = await answer<{ totals: Totals }>(
      t.send(t.managerB, 'GET', '/console/grant-overview'),
    );
    const theirs = await answer<{ totals: Totals }>(t.send(t.managerB, 'GET', '/console/grants'));
    expect(other.totals).toEqual(theirs.totals);
  });

  it('refuses terms, conditions, a finance reference or spending made from an older copy', async () => {
    const { id, round, schedule } = await awarded();
    const budget = await answer<{ lines: { id: string }[] }>(
      t.send(t.managerA, 'PUT', staff(id, '/budget'), {
        lines: [{ category: 'Staff', year: 2027, quarter: null, plannedMinor: 2_500_000 }].map(
          (line) => ({ contractedMinor: null, actualMinor: null, ...line }),
        ),
      }),
    );
    const paymentId = schedule.payments[0]?.id;
    const titled = (title: string) => ({ conditions: [{ title, paymentId }] });
    const parts = [
      ['agreement', '/agreement', { terms: 'First terms.' }, { terms: 'Second terms.' }],
      ['conditions', '/conditions', titled('A bank mandate'), titled('A safeguarding policy')],
      // Taking the last one off moves the time as well.
      ['conditions', '/conditions', { conditions: [] }, titled('A budget')],
      ['financeReference', '/finance-reference', { reference: 'F-1' }, { reference: 'F-2' }],
    ] as const;
    for (const [part, tail, first, second] of parts) {
      await expectOlderCopyRefused<{ changed: Record<typeof part, string> }>(t, {
        member: t.managerA,
        url: staff(id, tail),
        read: staff(id, '/award'),
        bodies: [first, second],
        timeOf: ({ changed }) => changed[part],
      });
    }

    await answer(t.release(round.open.round.id));
    const spent = (actualMinor: number) => ({
      lines: [{ id: budget.lines[0]?.id, actualMinor }],
      periodEnd: '2026-10-31',
    });
    await expectOlderCopyRefused(t, {
      member: t.ann,
      url: mine(id, '/spend'),
      bodies: [spent(100_000), spent(200_000)],
    });
  });

  it('keeps what the terms of an agreement not yet offered said before', async () => {
    const { id } = await awarded();
    for (const terms of ['First terms.', 'Second terms.']) {
      await answer(t.send(t.managerA, 'PUT', staff(id, '/agreement'), { terms }));
    }
    expect(
      await t.rows(
        `SELECT value FROM app.earlier_value WHERE entity_id = $1 AND field_id = 'grants.agreement.terms'`,
        [id],
      ),
    ).toEqual([{ value: 'First terms.' }]);
  });

  it('is out of reach of another funder and of another applicant', async () => {
    const { id } = await awarded();
    const other = await t.send(t.managerB, 'GET', staff(id, '/award'));
    expect(other.statusCode).toBe(404);
    const stranger = await t.send(t.ben, 'GET', mine(id, '/agreement'), undefined, 'portal');
    expect(stranger.statusCode).toBe(404);
    const spend = await t.send(t.ben, 'GET', mine(id, '/spend'), undefined, 'portal');
    expect(spend.statusCode).toBe(404);
  });

  it('is reported spent, line by line, by the grantee, until it is closed', async () => {
    const { id, round } = await awarded();
    const budget = await answer<{ lines: { id: string }[] }>(
      t.send(t.managerA, 'PUT', staff(id, '/budget'), {
        lines: [
          { category: 'Staff', year: 2027, quarter: null, plannedMinor: 2_000_000 },
          { category: 'Equipment', year: 2027, quarter: null, plannedMinor: 500_000 },
        ].map((line) => ({ contractedMinor: null, actualMinor: null, ...line })),
      }),
    );
    const [staffLine, kit] = budget.lines;
    if (staffLine === undefined || kit === undefined) throw new Error('No budget lines.');

    // Nothing to report on before the award is released.
    const early = await t.send(t.ann, 'GET', mine(id, '/spend'), undefined, 'portal');
    expect(early.statusCode).toBe(404);
    await answer(t.release(round.open.round.id));

    const reported = await answer<{
      lines: { id: string; actualMinor: number | null }[];
      totals: { actualMinor: number };
      closed: boolean;
    }>(
      t.send(
        t.ann,
        'PUT',
        mine(id, '/spend'),
        { lines: [{ id: staffLine.id, actualMinor: 1_250_050 }] },
        'portal',
      ),
    );
    expect(reported.lines.map((line) => line.actualMinor)).toEqual([1_250_050, null]);
    expect(reported.totals.actualMinor).toBe(1_250_050);
    expect(reported.closed).toBe(false);

    // Staff see it against the plan.
    const seen = await answer<{ lines: { actualMinor: number | null }[] }>(
      t.send(t.managerA, 'GET', staff(id, '/budget')),
    );
    expect(seen.lines.map((line) => line.actualMinor)).toEqual([1_250_050, null]);

    // Each save is a report up to a date; a second save for the same date
    // replaces it, and a date in the future is refused.
    const dated = (periodEnd: string, actualMinor: number) =>
      t.send(
        t.ann,
        'PUT',
        mine(id, '/spend'),
        { lines: [{ id: staffLine.id, actualMinor }], periodEnd },
        'portal',
      );
    await answer(dated('2026-10-31', 400_000));
    // Neither changes what has been spent by the later date reported already.
    const earlier = await answer<{
      totals: { actualMinor: number };
      history: { periodEnd: string; replacedFrom: string | null }[];
    }>(dated('2026-10-31', 500_000));
    expect(earlier.totals.actualMinor).toBe(1_250_050);
    expect(earlier.history.map(({ replacedFrom }) => replacedFrom !== null)).toEqual([true, false]);
    // The report that was replaced is kept in the grant's history.
    const [replacing] = await t.rows<{ changes: Record<string, unknown> }>(
      `SELECT changes FROM app.audit_event
        WHERE entity_id = $1 AND action = 'grants.application.spend_reported'
        ORDER BY occurred_at DESC LIMIT 1`,
      [id],
    );
    expect(replacing?.changes).toMatchObject({
      'grants.spend_report.period_end': { before: '2026-10-31', after: '2026-10-31' },
      'grants.spend_report.actual_minor': { before: 400_000, after: 500_000 },
      'grants.spend_report.lines': {
        before: ['Staff, 2027: £4,000', 'Equipment, 2027: nothing entered'],
        after: ['Staff, 2027: £5,000', 'Equipment, 2027: nothing entered'],
      },
    });
    const future = await dated('2999-01-01', 1);
    expect(future.statusCode).toBe(400);
    expect(future.json<Problem>().detail).toBe(awardMessages.spendDate);
    const history = await answer<{
      work: { startsOn: string | null; endsOn: string | null };
      reports: {
        periodEnd: string;
        actualMinor: number;
        committedMinor: number;
        lines: { category: string; actualMinor: number | null }[];
      }[];
    }>(t.send(t.managerA, 'GET', staff(id, '/spend-history')));
    // With no dates of its own, the work runs from the day the grant went live.
    expect(history.work.startsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(history.work.endsOn).toBeNull();
    expect(history.reports.map(({ periodEnd, actualMinor }) => [periodEnd, actualMinor])).toEqual([
      ['2026-10-31', 500_000],
      [new Date().toISOString().slice(0, 10), 1_250_050],
    ]);
    expect(history.reports[0]?.committedMinor).toBe(2_500_000);
    expect(history.reports[0]?.lines).toEqual([
      {
        category: 'Staff',
        year: 2027,
        quarter: null,
        committedMinor: 2_000_000,
        actualMinor: 500_000,
      },
      {
        category: 'Equipment',
        year: 2027,
        quarter: null,
        committedMinor: 500_000,
        actualMinor: null,
      },
    ]);
    // Saving again for the latest date replaces it.
    await answer(dated(new Date().toISOString().slice(0, 10), 1_250_050));
    const mineToo = await answer<{ history: { periodEnd: string }[] }>(
      t.send(t.ann, 'GET', mine(id, '/spend'), undefined, 'portal'),
    );
    expect(mineToo.history).toHaveLength(2);
    // Another tenant's staff cannot read it.
    const other = await t.send(t.managerB, 'GET', staff(id, '/spend-history'));
    expect(other.statusCode).toBe(404);

    // A line that is not on this budget is refused, and nothing changes.
    const stray = await t.send(
      t.ann,
      'PUT',
      mine(id, '/spend'),
      {
        lines: [
          { id: kit.id, actualMinor: 1 },
          { id: '00000000-0000-4000-8000-000000000000', actualMinor: 1 },
        ],
      },
      'portal',
    );
    expect(stray.statusCode).toBe(409);
    expect(stray.json<Problem>().detail).toBe(awardMessages.spendLineGone);

    // Nothing is spent on a grant before the day it starts, once that is agreed.
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/dates'), {
        startsOn: '2026-11-01',
        endsOn: '2027-10-31',
        startedOn: null,
        endedOn: null,
      }),
    );
    const before = await dated('2026-10-31', 600_000);
    expect(before.statusCode).toBe(400);
    expect(before.json<Problem>().detail).toBe(awardMessages.spendBeforeStart);

    await answer(post(id, '/close', { underspendMinor: 0 }));
    const late = await t.send(
      t.ann,
      'PUT',
      mine(id, '/spend'),
      { lines: [{ id: kit.id, actualMinor: 1 }] },
      'portal',
    );
    expect(late.statusCode).toBe(409);
    expect(late.json<Problem>().detail).toBe(awardMessages.closed);
    const events = await t.rows<{ action: string }>(
      `SELECT action FROM app.audit_event
        WHERE entity_id = $1 AND action = 'grants.application.spend_reported'`,
      [id],
    );
    expect(events).toHaveLength(4);
  });
});
