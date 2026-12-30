// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grant agreements that more than one person signs (ADR 0121, migration
// 0540), through the whole API against the test database, as app_api. The
// organisation says how many sign a new agreement; the applicant and a
// colleague each sign as themselves, and the second signature accepts it.
// Nobody signs twice, or something they were not shown, and a change to the
// grant after somebody signs asks them again.

import { randomUUID } from 'node:crypto';

import type {
  ApplicantAgreement,
  ApplicationColleagues,
  Award,
  ColleagueInvitationList,
  PaymentSchedule,
  SigningSetting,
} from '@pixel-scientists/grants/contracts';
import { awardMessages, standingRefusals } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 60_000 });

let t: MessagesApi;
/** Ann's colleague: she lets Bea submit for the organisation. */
let bea: Member;

beforeAll(async () => {
  t = await startMessagesApi('41544');
  bea = {
    ...(await addMember(t.tenantA, 'portal', 'applicant')),
    email: `bea-${randomUUID()}@example.org`,
  };
}, 60_000);

afterAll(async () => {
  // Offering an agreement queues the email to the applicant; no worker runs here.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

const staff = (id: string, tail = '') => `/console/submissions/${id}${tail}`;
const mine = (id: string, tail = '') => `/portal/applications/${id}${tail}`;

const post = (id: string, tail: string, body?: unknown) =>
  t.send(t.managerA, 'POST', staff(id, tail), body);

const agreementFor = (member: Member, id: string) =>
  answer<ApplicantAgreement>(t.send(member, 'GET', mine(id, '/agreement'), undefined, 'portal'));

const sign = (member: Member, id: string, body: Record<string, unknown>) =>
  t.send(member, 'POST', mine(id, '/agreement/accept'), { confirm: true, ...body }, 'portal');

/** Signs what the member's own page shows them. */
const signAsShown = async (member: Member, id: string, role: string) =>
  answer<ApplicantAgreement>(
    sign(member, id, { role, reads: (await agreementFor(member, id)).reads }),
  );

const refused = async (response: ReturnType<typeof t.send>, detail: string) => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(409);
  expect(answered.json<Problem>().detail).toBe(detail);
};

/** An award with one payment, its decision released, and its agreement offered to this many. */
async function offered(signaturesNeeded: number) {
  const { id, round } = await t.submitted();
  await t.recorded(id, accepted(25_000));
  await answer(
    t.send(t.managerA, 'PUT', staff(id, '/payments'), {
      payments: [{ dueOn: '2027-04-01', amountMinor: 2_500_000, basis: 'liability', paidOn: null }],
    }),
  );
  await answer(
    t.send(t.managerA, 'PUT', staff(id, '/agreement'), {
      terms: 'Synthetic terms.',
      signaturesNeeded,
    }),
  );
  await answer(t.release(round.open.round.id));
  return { id, award: await answer<Award>(post(id, '/agreement/offer')) };
}

/** Puts Bea on Ann's application. */
async function withBea(id: string, maySubmit: boolean) {
  await answer<ApplicationColleagues>(
    t.send(t.ann, 'POST', mine(id, '/colleagues'), { email: bea.email, maySubmit }),
  );
  const { invitations } = await answer<ColleagueInvitationList>(
    t.send(bea, 'GET', '/portal/colleague-invitations'),
  );
  const invitation = invitations.find((one) => one.applicationId === id);
  await answer(
    t.send(bea, 'POST', '/portal/colleague-invitations', {
      invitationId: invitation?.id,
      accept: true,
    }),
  );
}

/** Bea fills in her own details. */
const nameBea = () =>
  answer(t.send(bea, 'PUT', '/portal/profile', { givenName: 'Bea', familyName: 'Holt' }));

describe('an agreement two people sign', () => {
  it('is accepted by the second of them, each signing once as themselves', async () => {
    const { id, award } = await offered(2);
    expect(award.agreement).toMatchObject({ signaturesNeeded: 2, signatures: [] });
    expect(award.signing).toMatchObject({ maySign: 1, alone: false });
    expect((await t.applicantMessages(id)).at(-1)?.body).toContain(
      '2 people at your organisation need to sign it',
    );

    const before = await agreementFor(t.ann, id);
    expect(before.you).toMatchObject({ maySign: true, signed: false });
    await refused(sign(t.ann, id, { reads: before.reads }), awardMessages.signerRole);
    await refused(sign(t.ann, id, { role: 'Chair' }), awardMessages.agreementChanged);
    await refused(
      sign(t.ann, id, { role: 'Chair', reads: '0'.repeat(64) }),
      awardMessages.agreementChanged,
    );

    const first = await signAsShown(t.ann, id, ' Chair of trustees ');
    expect(first.agreement).toMatchObject({
      state: 'offered',
      acceptedAt: null,
      signatures: [{ role: 'Chair of trustees', counts: true }],
    });
    expect(first.you).toMatchObject({ maySign: true, signed: true });
    await refused(
      sign(t.ann, id, { role: 'Chair', reads: first.reads }),
      awardMessages.alreadySigned,
    );

    // Somebody who may not submit reads it and cannot sign it.
    await withBea(id, false);
    const beside = await agreementFor(bea, id);
    expect(beside.you).toMatchObject({ maySign: false, signed: false });
    await refused(
      sign(bea, id, { role: 'Treasurer', reads: beside.reads }),
      standingRefusals.notToSubmit,
    );

    const { colleagues } = await answer<ApplicationColleagues>(
      t.send(t.ann, 'GET', mine(id, '/colleagues')),
    );
    await answer(
      t.send(t.ann, 'PUT', mine(id, `/colleagues/${colleagues.at(-1)?.id ?? ''}`), {
        maySubmit: true,
      }),
    );
    // Bea has only an address so far: her name goes with her signature.
    const unnamed = await agreementFor(bea, id);
    expect(unnamed.you).toMatchObject({ maySign: true, named: false });
    await refused(
      sign(bea, id, { role: 'Treasurer', reads: unnamed.reads }),
      awardMessages.signerName,
    );
    await nameBea();
    const done = await signAsShown(bea, id, 'Treasurer');
    expect(done.agreement?.state).toBe('accepted');
    expect(done.agreement?.signatures.map(({ role, counts }) => [role, counts])).toEqual([
      ['Chair of trustees', true],
      ['Treasurer', true],
    ]);
    expect(done.agreement?.signatures.at(-1)?.name).toBe('Bea Holt');

    // A name changed later is not the one they signed with.
    await answer(
      t.send(bea, 'PUT', '/portal/profile', { givenName: 'Beatrice', familyName: 'Hall' }),
    );
    const since = await agreementFor(bea, id);
    expect(since.agreement?.signatures.at(-1)?.name).toBe('Bea Holt');
    expect(since.agreement?.conditionsSigned).toBeNull();

    // What is agreed later leaves the signatures that accepted it as they are.
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/conditions'), {
        conditions: [{ title: 'Bank details checked', paymentId: null, reportId: null }],
      }),
    );
    const { agreement } = await answer<Award>(t.send(t.managerA, 'GET', staff(id, '/award')));
    expect(agreement?.signatures.map(({ counts }) => counts)).toEqual([true, true]);
    // Both sides see that the conditions are not the ones that were signed: there were none.
    expect(agreement?.conditionsSigned).toEqual([]);
    expect((await agreementFor(t.ann, id)).agreement?.conditionsSigned).toEqual([]);

    const events = await t.rows<{ action: string; changes: unknown }>(
      `SELECT action, changes FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'grants.application.agreement%' ORDER BY occurred_at, action DESC`,
      [id],
    );
    expect(events.map(({ action }) => action.split('.').at(-1))).toEqual([
      'agreement_saved',
      'agreement_offered',
      'agreement_signed',
      'agreement_signed',
      'agreement_accepted',
    ]);
    expect(JSON.stringify(events)).not.toContain('Treasurer');
  });

  it('asks a signer again when the grant changes, and starts over when the offer is taken back', async () => {
    const { id } = await offered(2);
    await withBea(id, true);
    await nameBea();
    const shown = await agreementFor(bea, id);
    await signAsShown(t.ann, id, 'Chair');
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/conditions'), {
        conditions: [{ title: 'Bank details checked', paymentId: null, reportId: null }],
      }),
    );

    // Bea's page is from before the change, so what she would sign is not what stands.
    await refused(
      sign(bea, id, { role: 'Treasurer', reads: shown.reads }),
      awardMessages.agreementChanged,
    );
    const lapsed = await agreementFor(t.ann, id);
    expect(lapsed.you.signed).toBe(false);
    expect(lapsed.agreement?.signatures).toMatchObject([{ role: 'Chair', counts: false }]);
    expect((await signAsShown(bea, id, 'Treasurer')).agreement?.state).toBe('offered');
    const again = await signAsShown(t.ann, id, 'Chair');
    expect(again.agreement?.state).toBe('accepted');
    expect(again.agreement?.signatures).toHaveLength(2);
    await answer(t.send(t.managerA, 'PUT', staff(id, '/conditions'), { conditions: [] }));
    expect((await agreementFor(t.ann, id)).agreement?.conditionsSigned).toEqual([
      { title: 'Bank details checked', payment: null, report: null, reportDueOn: null },
    ]);

    const other = await offered(2);
    await signAsShown(t.ann, other.id, 'Chair');
    const back = await answer<Award>(post(other.id, '/agreement/take-back'));
    expect(back.agreement).toMatchObject({ state: 'draft', signatures: [] });
    const anew = await answer<Award>(post(other.id, '/agreement/offer'));
    expect(anew.agreement?.signatures).toEqual([]);
  });

  it('is given to what each payment depends on and what each condition holds back (#800)', async () => {
    const { id } = await offered(2);
    await withBea(id, true);
    await nameBea();
    const due = (dueOn: string, condition = '') => ({
      dueOn,
      amountMinor: 1_000_000,
      basis: condition === '' ? ('liability' as const) : ('contingent' as const),
      condition,
      paidOn: null,
    });
    const schedule = async (payments: object[]) =>
      (
        await answer<PaymentSchedule>(
          t.send(t.managerA, 'PUT', staff(id, '/payments'), { payments }),
        )
      ).payments;
    const [first, second] = await schedule([due('2027-05-01'), due('2027-11-01')]);
    const conditions = async (paymentId: string | null) => {
      const now = await answer<Award>(t.send(t.managerA, 'GET', staff(id, '/award')));
      const [held] = now.conditions;
      return answer<Award>(
        t.send(t.managerA, 'PUT', staff(id, '/conditions'), {
          conditions: [
            {
              ...(held === undefined ? {} : { id: held.id }),
              title: 'Safeguarding policy seen',
              paymentId,
              reportId: null,
            },
          ],
        }),
      );
    };
    await conditions(null);
    const counts = async () =>
      (await agreementFor(t.ann, id)).agreement?.signatures.map((one) => one.counts);
    await signAsShown(t.ann, id, 'Chair');
    expect(await counts()).toEqual([true]);

    // The same words, holding back only the second payment.
    await conditions(second?.id ?? '');
    expect(await counts()).toEqual([false]);
    const now = await agreementFor(t.ann, id);
    expect(now.conditions).toMatchObject([
      { payment: { number: 2, dueOn: '2027-11-01', amountMinor: 1_000_000 }, report: null },
    ]);
    await signAsShown(t.ann, id, 'Chair');

    // The same day and amount, now only if something happens.
    await schedule([
      { ...due('2027-05-01', 'Match funding is agreed'), id: first?.id },
      { ...due('2027-11-01'), id: second?.id },
    ]);
    expect(await counts()).toEqual([false]);
    expect((await agreementFor(t.ann, id)).payments[0]?.condition).toBe('Match funding is agreed');

    await signAsShown(t.ann, id, 'Chair');
    expect((await signAsShown(bea, id, 'Treasurer')).agreement).toMatchObject({
      state: 'accepted',
      conditionsSigned: null,
    });
    // Moved after it was accepted, both sides are told what it held back.
    const signed = [
      {
        title: 'Safeguarding policy seen',
        payment: { number: 2, dueOn: '2027-11-01', amountMinor: 1_000_000 },
        report: null,
        reportDueOn: null,
      },
    ];
    expect((await conditions(first?.id ?? '')).agreement?.conditionsSigned).toEqual(signed);
    expect((await agreementFor(bea, id)).agreement?.conditionsSigned).toEqual(signed);
    expect((await conditions(second?.id ?? '')).agreement?.conditionsSigned).toBeNull();

    // A variation drops the first payment, so the second is now number 1. Nobody
    // changed a condition, and nobody is told that they did (#902).
    await t.rows('DELETE FROM grants.payment WHERE id = $1', [first?.id]);
    await t.rows('UPDATE grants.payment SET position = 1 WHERE id = $1', [second?.id]);
    const varied = await agreementFor(bea, id);
    expect(varied.conditions[0]?.payment?.number).toBe(1);
    expect(varied.agreement?.conditionsSigned).toBeNull();
    expect((await conditions(null)).agreement?.conditionsSigned).toEqual(signed);
  });

  it('is given to the day of the report that meets a condition, not only its title (#903)', async () => {
    const { id } = await offered(2);
    await withBea(id, true);
    await nameBea();
    const report = (dueOn: string) =>
      answer<{ id: string }>(
        t.send(t.managerA, 'POST', staff(id, '/progress-reports'), {
          title: 'Progress report',
          dueOn,
        }),
        201,
      );
    const june = await report('2027-06-30');
    const december = await report('2027-12-31');
    const metBy = (reportId: string) =>
      answer<Award>(
        t.send(t.managerA, 'PUT', staff(id, '/conditions'), {
          conditions: [{ title: 'The report is accepted', paymentId: null, reportId }],
        }),
      );
    await metBy(june.id);
    await signAsShown(t.ann, id, 'Chair');
    await metBy(december.id);
    const now = await agreementFor(t.ann, id);
    expect(now.agreement?.signatures).toMatchObject([{ counts: false }]);
    expect(now.conditions).toMatchObject([
      { report: 'Progress report', reportDueOn: '2027-12-31' },
    ]);

    await signAsShown(t.ann, id, 'Chair');
    expect((await signAsShown(bea, id, 'Treasurer')).agreement?.state).toBe('accepted');
    // Another day for the same report changes no condition. The other report does.
    await answer(
      t.send(t.managerA, 'PUT', staff(id, `/progress-reports/${december.id}/due-date`), {
        dueOn: '2028-01-31',
        reason: 'The hall opened late.',
      }),
    );
    expect((await agreementFor(bea, id)).agreement?.conditionsSigned).toBeNull();
    expect((await metBy(june.id)).agreement?.conditionsSigned).toEqual([
      {
        title: 'The report is accepted',
        payment: null,
        report: 'Progress report',
        reportDueOn: '2027-12-31',
      },
    ]);
  });

  it('is not signed by another applicant or from another funder', async () => {
    const { id } = await offered(2);
    const { reads } = await agreementFor(t.ann, id);
    const stranger = await sign(t.ben, id, { role: 'Chair', reads });
    expect(stranger.statusCode).toBe(404);
  });
});

describe('how many people sign a new agreement', () => {
  const setting = (member: Member) =>
    answer<SigningSetting>(t.send(member, 'GET', '/console/agreement-signing'));

  it("is one until the organisation says otherwise, and another funder's is its own", async () => {
    expect(await setting(t.managerA)).toEqual({ signaturesNeeded: 1, updatedAt: null });
    for (const signaturesNeeded of [0, 11, 1.5]) {
      const wrong = await t.send(t.managerA, 'PUT', '/console/agreement-signing', {
        signaturesNeeded,
      });
      expect(wrong.statusCode).toBe(400);
    }
    await answer(t.send(t.managerA, 'PUT', '/console/agreement-signing', { signaturesNeeded: 2 }));
    expect((await setting(t.managerA)).signaturesNeeded).toBe(2);
    expect((await setting(t.managerB)).signaturesNeeded).toBe(1);

    const { id } = await t.submitted();
    await t.recorded(id, accepted(25_000));
    const written = (body: object) =>
      answer<Award>(t.send(t.managerA, 'PUT', staff(id, '/agreement'), body));
    expect((await written({ terms: 'One.' })).agreement?.signaturesNeeded).toBe(2);
    expect(
      (await written({ terms: 'Two.', signaturesNeeded: 3 })).agreement?.signaturesNeeded,
    ).toBe(3);
    // Left out, it stays as it was written.
    expect((await written({ terms: 'Three.' })).agreement?.signaturesNeeded).toBe(3);
  });
});
