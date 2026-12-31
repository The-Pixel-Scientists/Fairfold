// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What was first agreed on a grant, what is agreed now and what happened
// (ADR 0098), through the whole API against the test database, as app_api:
// the dates change directly until the grantee accepts the agreement, which
// keeps them; a grant agreed before Fairfold kept them says so and takes its
// first dates by hand; and a report's due date moves with a reason.
// payments.integration.test.ts asks for new dates and approves them, with
// real sessions, and reminders.integration.test.ts chases a moved report.

import { randomUUID } from 'node:crypto';

import { staleProblem } from '@pixel-scientists/domain/api';
import { termsMessages, type Terms } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41163');
}, 60_000);

afterAll(async () => {
  // Offering an agreement queues the email to the applicant; no worker runs here.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

const staff = (id: string, tail: string) => `/console/submissions/${id}${tail}`;

const read = (id: string) => answer<Terms>(t.send(t.managerA, 'GET', staff(id, '/terms')));

const DATES = { startsOn: '2026-01-01', endsOn: '2026-12-31', startedOn: null, endedOn: null };

const saveDates = (id: string, body: object) =>
  t.send(t.managerA, 'PUT', staff(id, '/dates'), { ...DATES, ...body });

const move = (id: string, reportId: string, dueOn: string, reason = 'The evaluation runs late.') =>
  t.send(t.managerA, 'PUT', staff(id, `/progress-reports/${reportId}/due-date`), {
    dueOn,
    reason,
  });

const refused = async (response: ReturnType<typeof saveDates>, detail: string, status = 409) => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(detail);
};

/** An award of £25,000 in two payments, its decision released. */
async function awarded() {
  const made = await t.submitted();
  await t.recorded(made.id, accepted(25_000));
  await answer(
    t.send(t.managerA, 'PUT', staff(made.id, '/payments'), {
      payments: [
        { dueOn: '2027-04-01', amountMinor: 1_500_000, basis: 'liability', paidOn: null },
        { dueOn: '2027-10-01', amountMinor: 1_000_000, basis: 'liability', paidOn: null },
      ],
    }),
  );
  await answer(t.release(made.round.open.round.id));
  return made.id;
}

async function agree(id: string) {
  await answer(t.send(t.managerA, 'PUT', staff(id, '/agreement'), { terms: 'Synthetic terms.' }));
  await answer(t.send(t.managerA, 'POST', staff(id, '/agreement/offer')));
  await answer(
    t.send(
      t.ann,
      'POST',
      `/portal/applications/${id}/agreement/accept`,
      { confirm: true },
      'portal',
    ),
  );
}

describe('the dates and values of a grant', () => {
  it('follow what is agreed until the grantee accepts, then keep what was first agreed', async () => {
    const id = await awarded();
    expect(await read(id)).toMatchObject({
      fixed: null,
      dates: { heldBy: 'grant', change: 'directly', mayEnterOriginal: false },
      award: { originalMinor: 2_500_000, agreedMinor: 2_500_000, actualMinor: 0 },
    });
    await answer(saveDates(id, {}));
    const later = await answer<Terms>(saveDates(id, { endsOn: '2027-03-31' }));
    // Nothing is first agreed yet: the dates still change freely.
    expect(later.dates.endsOn).toEqual({ original: null, agreed: '2027-03-31', actual: null });

    await agree(id);
    const agreed = await read(id);
    expect(agreed.fixed?.because).toBe('agreement');
    expect(agreed.dates).toMatchObject({ change: 'by_variation', mayEnterOriginal: false });
    expect(agreed.dates.endsOn.original).toBe('2027-03-31');
    expect(agreed.payments.originalKnown).toBe(true);
    expect(agreed.payments.rows.map(({ original, agreed: now }) => [original, now])).toEqual([
      [
        { dueOn: '2027-04-01', amountMinor: 1_500_000 },
        { dueOn: '2027-04-01', amountMinor: 1_500_000 },
      ],
      [
        { dueOn: '2027-10-01', amountMinor: 1_000_000 },
        { dueOn: '2027-10-01', amountMinor: 1_000_000 },
      ],
    ]);

    // Agreed dates now need approval; what happened is recorded as it happens.
    await refused(saveDates(id, { endsOn: '2027-06-30' }), termsMessages.useNewDates);
    const started = await answer<Terms>(
      saveDates(id, { endsOn: '2027-03-31', startedOn: '2026-01-12' }),
    );
    expect(started.dates.startsOn).toEqual({
      original: '2026-01-01',
      agreed: '2026-01-01',
      actual: '2026-01-12',
    });
    await refused(
      saveDates(id, { endsOn: '2027-03-31', startedOn: '2099-01-12' }),
      termsMessages.notYet,
      400,
    );
    await refused(
      saveDates(id, { endsOn: '2027-03-31', original: { startsOn: null, endsOn: '2030-01-01' } }),
      termsMessages.originalFixed,
    );
  });

  it('say what nobody recorded, and take the first dates by hand', async () => {
    const id = await awarded();
    await agree(id);
    // As a grant agreed before Fairfold kept its first terms.
    await t.rows('DELETE FROM grants.original_terms WHERE application_id = $1', [id]);
    const before = await read(id);
    expect(before.fixed?.because).toBe('agreement');
    expect(before.dates).toMatchObject({ mayEnterOriginal: true, change: 'by_variation' });
    expect(before.dates.endsOn).toEqual({ original: null, agreed: null, actual: null });

    // A date nobody had recorded is filled in, and is not taken for the first one.
    const filled = await answer<Terms>(saveDates(id, {}));
    expect(filled.dates.endsOn).toEqual({ original: null, agreed: '2026-12-31', actual: null });

    const original = { startsOn: '2026-01-01', endsOn: '2026-09-30' };
    const entered = await answer<Terms>(saveDates(id, { original }));
    expect(entered.dates.endsOn).toEqual({
      original: '2026-09-30',
      agreed: '2026-12-31',
      actual: null,
    });
    // Entered by hand, so it can be put right by hand.
    const corrected = await answer<Terms>(
      saveDates(id, { original: { ...original, endsOn: '2026-10-31' } }),
    );
    expect(corrected.dates.endsOn.original).toBe('2026-10-31');
    expect(corrected.award.originalMinor).toBe(2_500_000);
  });

  it('refuse a new end too far off to be meant, and still save one kept from before (#1078)', async () => {
    const id = await awarded();
    await answer(saveDates(id, {}));
    await refused(saveDates(id, { endsOn: '2198-12-31' }), termsMessages.farOff, 400);
    await t.rows(`UPDATE grants.grant_dates SET ends_on = '2198-12-31' WHERE application_id = $1`, [
      id,
    ]);
    const kept = await answer<Terms>(
      saveDates(id, { endsOn: '2198-12-31', startedOn: '2026-01-12' }),
    );
    expect(kept.dates.startsOn.actual).toBe('2026-01-12');
    await answer(saveDates(id, { endsOn: '2027-03-31' }));
  });

  it('refuse a copy somebody else has saved over', async () => {
    const id = await awarded();
    const first = await answer<Terms>(saveDates(id, {}));
    await answer(saveDates(id, { endsOn: '2027-01-31' }));
    const stale = t.send(
      t.managerA,
      'PUT',
      staff(id, '/dates'),
      { ...DATES, endsOn: '2027-02-28' },
      'console',
      null,
      randomUUID(),
      { 'opened-at': first.updatedAt ?? '' },
    );
    expect(await answer<Problem>(stale, 409)).toMatchObject({ type: staleProblem.type });
    expect((await read(id)).dates.endsOn.agreed).toBe('2027-01-31');
  });

  it('are kept by the first payment where there is no agreement', async () => {
    const id = await awarded();
    await answer(saveDates(id, {}));
    const { payments } = await answer<{ payments: { id: string }[] }>(
      t.send(t.managerA, 'GET', staff(id, '/payments')),
    );
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/payments'), {
        payments: [
          {
            id: payments[0]?.id,
            dueOn: '2027-04-01',
            amountMinor: 1_500_000,
            basis: 'liability',
            paidOn: '2026-12-02',
          },
          {
            id: payments[1]?.id,
            dueOn: '2027-10-01',
            amountMinor: 1_000_000,
            basis: 'liability',
            paidOn: null,
          },
        ],
      }),
    );
    const paid = await read(id);
    expect(paid.fixed?.because).toBe('payment');
    expect(paid.award.actualMinor).toBe(1_500_000);
    expect(paid.payments.rows[0]?.actual).toEqual({
      paidOn: '2026-12-02',
      amountMinor: 1_500_000,
    });
    // With no agreement nobody has to approve a new end, and the first one stays.
    const extended = await answer<Terms>(saveDates(id, { endsOn: '2027-06-30' }));
    expect(extended.dates.endsOn).toMatchObject({ original: '2026-12-31', agreed: '2027-06-30' });
  });

  it("move a report's due date with a reason, keeping the first", async () => {
    const id = await awarded();
    await agree(id);
    const report = await answer<{ id: string }>(
      t.send(
        t.managerA,
        'POST',
        staff(id, '/progress-reports'),
        { title: 'Year 1 report', dueOn: '2027-06-30' },
        'console',
        null,
        randomUUID(),
      ),
      201,
    );
    await answer(move(id, report.id, '2027-07-31'));
    await answer(move(id, report.id, '2027-08-31', 'Synthetic: and again.'));
    await refused(move(id, report.id, '2027-08-31'), termsMessages.sameDueDate);
    const [row] = (await read(id)).reports;
    expect(row).toMatchObject({ original: '2027-06-30', agreed: '2027-08-31', actual: null });
    expect(row?.moves.map(({ from, to, reason }) => [from, to, reason])).toEqual([
      ['2027-07-31', '2027-08-31', 'Synthetic: and again.'],
      ['2027-06-30', '2027-07-31', 'The evaluation runs late.'],
    ]);
    const audited = await t.rows(
      `SELECT changes FROM app.audit_event
        WHERE entity_id = $1 AND action = 'grants.application.progress_report_moved'`,
      [id],
    );
    expect(audited).toHaveLength(2);
    expect(JSON.stringify(audited)).not.toContain('Synthetic');
  });

  it('refuse a report due before the grant starts, scheduled or moved (#727)', async () => {
    const id = await awarded();
    await answer(saveDates(id, { startsOn: '2027-04-01', endsOn: '2028-03-31' }));
    const schedule = (dueOn: string) =>
      t.send(
        t.managerA,
        'POST',
        staff(id, '/progress-reports'),
        { title: 'Year 1 report', dueOn },
        'console',
        null,
        randomUUID(),
      );
    const words =
      'A report cannot be due before the grant starts, on 1 April 2027. Enter that day or a later one.';
    await refused(schedule('2027-03-31'), words);
    const report = await answer<{ id: string }>(schedule('2027-04-01'), 201);
    await refused(move(id, report.id, '2026-12-01'), words);
    await answer(move(id, report.id, '2027-05-01'));

    // A grant that did start earlier than agreed takes a report from that day.
    await answer(
      saveDates(id, { startsOn: '2026-12-01', endsOn: '2027-11-30', startedOn: '2026-11-15' }),
    );
    await answer(move(id, report.id, '2026-11-20'));
    const answered = await move(id, report.id, '2026-11-14');
    expect(answered.statusCode).toBe(409);
    expect(answered.json<Problem>().errors?.[0]).toMatchObject({ field: 'body.dueOn' });
    expect(answered.json<Problem>().detail).toContain('on 15 November 2026');
  });

  it('stay as they are once the award is closed', async () => {
    const id = await awarded();
    await answer(t.send(t.managerA, 'POST', staff(id, '/close'), { underspendMinor: 0 }));
    // A date nobody had recorded may still be filled in, and then stays.
    await answer(saveDates(id, {}));
    await refused(saveDates(id, { endsOn: '2027-01-31' }), termsMessages.closedDates);
    const closed = await read(id);
    expect(closed.fixed?.because).toBe('closeout');
    expect(closed.dates.endsOn).toMatchObject({ original: null, agreed: '2026-12-31' });
  });
});
