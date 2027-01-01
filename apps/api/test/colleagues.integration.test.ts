// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Colleagues on an application, handing it over, and a grantee asking to
// change their grant (#242, migration 0381), through the whole API against
// the test database, as app_api. The applicant invites a colleague by email;
// they accept in the portal and work on the application with their own
// sign-in, but submitting stays with those allowed to speak for the
// organisation. A colleague asks to take it over and staff approve; the last
// applicant stays on. A grantee asks for more time, and staff answer with a
// reply that reaches them as a message. The audit holds ids and states,
// never an address or the words of an ask.

import { randomUUID } from 'node:crypto';

import type { ContactGrants } from '@pixel-scientists/domain/platform/subject-access';
import type {
  ApplicationColleagues,
  ColleagueInvitationList,
  HandoverQueue,
  Submission,
  SubmissionColleagues,
  VariationRequestList,
} from '@pixel-scientists/grants/contracts';
import {
  colleagueMessages,
  standingRefusals,
  variationRequestMessages,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { complete } from './applications-api.ts';
import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember, type Member } from './settings-api.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 60_000 });

let t: MessagesApi;
/** Two people at ann's organisation, signed in with their own addresses. */
let bea: Member;
let dan: Member;

const withEmail = async (name: string): Promise<Member> => ({
  ...(await addMember(t.tenantA, 'portal', 'applicant')),
  email: `${name}-${randomUUID()}@example.org`,
});

beforeAll(async () => {
  t = await startMessagesApi('41540');
  bea = await withEmail('bea');
  dan = await withEmail('dan');
}, 60_000);

afterAll(async () => {
  // Answering an ask queues the message's email; no worker runs here.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

const mine = (id: string, tail = '') => `/portal/applications/${id}${tail}`;

/** The address a member signs in with; ann's is the test sessions' own. */
const emailOf = (member: Member) => member.email ?? 'jo@example.org';

const refused = async (
  response: ReturnType<typeof t.send>,
  detail: string,
  status = 409,
): Promise<void> => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(detail);
};

/** Invites `member` onto ann's application and has them accept; answers the colleague's id. */
async function joined(applicationId: string, member: Member, maySubmit = false) {
  const invited = await answer<ApplicationColleagues>(
    t.send(t.ann, 'POST', mine(applicationId, '/colleagues'), {
      email: emailOf(member),
      maySubmit,
    }),
  );
  const { invitations } = await answer<ColleagueInvitationList>(
    t.send(member, 'GET', '/portal/colleague-invitations'),
  );
  const invitation = invitations.find((one) => one.applicationId === applicationId);
  if (invitation === undefined) throw new Error('The invitation is not waiting.');
  await answer(
    t.send(member, 'POST', '/portal/colleague-invitations', {
      invitationId: invitation.id,
      accept: true,
    }),
  );
  const colleague = invited.colleagues.at(-1);
  if (colleague === undefined) throw new Error('No colleague.');
  return colleague.id;
}

describe('colleagues on an application', () => {
  it('lets an invited colleague work on the application and keeps submitting to those allowed', async () => {
    const round = await t.reviewRound();
    const draft = await t.aDraft(t.ann, round.open.round.id);
    const sent = t.sent.length;
    const colleagueId = await joined(draft.id, bea);
    // The invitation went by email, to the address and nowhere else.
    const address = emailOf(bea);
    const email = t.sent.slice(sent).find((one) => one.to === address);
    expect(email?.text).toContain('/applications');

    const read = await answer<ApplicationColleagues>(
      t.send(bea, 'GET', mine(draft.id, '/colleagues')),
    );
    expect(read.you).toEqual({ part: 'colleague', maySubmit: false });
    expect(read.colleagues).toMatchObject([
      { id: colleagueId, state: 'working', email: null, you: true },
    ]);

    // Bea reads and saves the draft, but may not submit it or invite anyone.
    const application = await answer<{ answersVersion: number }>(
      t.send(bea, 'GET', mine(draft.id)),
    );
    await answer(
      t.send(bea, 'PUT', mine(draft.id, '/answers'), {
        basedOn: application.answersVersion,
        answers: complete,
      }),
    );
    const saved = await answer<{ answersVersion: number }>(t.send(bea, 'GET', mine(draft.id)));
    await refused(
      t.send(bea, 'POST', mine(draft.id, '/submit'), { basedOn: saved.answersVersion }),
      standingRefusals.notToSubmit,
    );
    await refused(
      t.send(bea, 'POST', mine(draft.id, '/colleagues'), { email: 'x@example.org' }),
      standingRefusals.notApplicant,
    );

    // Somebody not on the application is not told whether it has changed.
    const change = mine(draft.id, `/colleagues/${colleagueId}`);
    const outside = await t.send(
      dan,
      'PUT',
      change,
      { maySubmit: true },
      'portal',
      null,
      undefined,
      { 'opened-at': '2020-01-01T00:00:00.000Z' },
    );
    expect(outside.statusCode).toBe(404);

    // Let them submit, and they do. A change made from an older list is refused.
    await expectOlderCopyRefused<ApplicationColleagues>(t, {
      member: t.ann,
      url: change,
      read: mine(draft.id, '/colleagues'),
      bodies: [{ maySubmit: true }, { maySubmit: false }],
      timeOf: ({ colleagues }) => colleagues.find(({ id }) => id === colleagueId)?.updatedAt,
    });
    await answer(t.send(t.ann, 'PUT', change, { maySubmit: true }));
    await answer(t.send(bea, 'POST', mine(draft.id, '/submit'), { basedOn: saved.answersVersion }));

    // Another tenant's applicant learns nothing.
    expect((await t.send(t.cat, 'GET', mine(draft.id, '/colleagues'))).statusCode).toBe(404);
    // Someone not on it learns nothing either.
    expect((await t.send(dan, 'GET', mine(draft.id))).statusCode).toBe(404);

    const events = await t.rows<{ action: string; changes: object }>(
      `SELECT action, changes FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'grants.application.colleague_%' ORDER BY occurred_at, id`,
      [draft.id],
    );
    expect(events.map(({ action }) => action)).toEqual([
      'grants.application.colleague_invited',
      'grants.application.colleague_joined',
      'grants.application.colleague_changed',
      'grants.application.colleague_changed',
      'grants.application.colleague_changed',
    ]);
    expect(JSON.stringify(events)).not.toContain('@');
  });

  it('refuses the applicant themselves, a second invitation to one address, and an individual', async () => {
    const round = await t.reviewRound();
    const draft = await t.aDraft(t.ann, round.open.round.id);
    await refused(
      t.send(t.ann, 'POST', mine(draft.id, '/colleagues'), { email: emailOf(t.ann) }),
      colleagueMessages.yourself,
    );
    await refused(
      t.send(t.ann, 'POST', mine(draft.id, '/colleagues'), {
        email: emailOf(t.ann).replace('@', '+second@'),
      }),
      colleagueMessages.yourself,
    );
    await answer(
      t.send(t.ann, 'POST', mine(draft.id, '/colleagues'), { email: 'Someone@Example.org' }),
    );
    await refused(
      t.send(t.ann, 'POST', mine(draft.id, '/colleagues'), { email: 'someone@example.org' }),
      colleagueMessages.already,
    );
  });

  it('lets a colleague decline, and leave', async () => {
    const round = await t.reviewRound();
    const draft = await t.aDraft(t.ann, round.open.round.id);
    await answer(t.send(t.ann, 'POST', mine(draft.id, '/colleagues'), { email: emailOf(dan) }));
    const { invitations } = await answer<ColleagueInvitationList>(
      t.send(dan, 'GET', '/portal/colleague-invitations'),
    );
    const invitation = invitations.find((one) => one.applicationId === draft.id);
    const after = await answer<ColleagueInvitationList>(
      t.send(dan, 'POST', '/portal/colleague-invitations', {
        invitationId: invitation?.id,
        accept: false,
      }),
    );
    expect(after.invitations.some((one) => one.applicationId === draft.id)).toBe(false);
    expect((await t.send(dan, 'GET', mine(draft.id))).statusCode).toBe(404);

    const colleagueId = await joined(draft.id, bea);
    await answer(t.send(bea, 'DELETE', mine(draft.id, `/colleagues/${colleagueId}`)));
    expect((await t.send(bea, 'GET', mine(draft.id))).statusCode).toBe(404);
  });
});

describe('handing an application over', () => {
  it('lets a colleague ask, staff approve, and keeps the last applicant on', async () => {
    const made = await t.submitted();
    const colleagueId = await joined(made.id, bea);
    const before = t.sent.length;
    const asked = await answer<ApplicationColleagues>(
      t.send(bea, 'POST', mine(made.id, '/handover')),
    );
    expect(asked.handover).toMatchObject({ byYou: true });
    // Ann is told, by email, that somebody wants the application.
    const told = (subject: RegExp, from: number) =>
      t.sent
        .slice(from)
        .filter((one) => subject.test(one.subject))
        .map((one) => one.to);
    expect(told(/asked to take over/, before)).toHaveLength(1);
    await refused(
      t.send(bea, 'POST', mine(made.id, '/handover')),
      colleagueMessages.handoverWaiting,
    );

    const queue = await answer<HandoverQueue>(
      t.send(t.managerA, 'GET', '/console/application-handovers'),
    );
    const waiting = queue.handovers.find((one) => one.applicationId === made.id);
    expect(waiting).toMatchObject({ submitted: true, from: 'Ada' });
    await answer(
      t.send(t.managerA, 'POST', `/console/application-handovers/${waiting?.id ?? ''}`, {
        approve: true,
      }),
    );

    expect(told(/no longer the applicant/, before)).toEqual(told(/asked to take over/, before));
    expect(told(/now the applicant/, before)).toEqual([emailOf(bea)]);

    const now = await answer<ApplicationColleagues>(
      t.send(bea, 'GET', mine(made.id, '/colleagues')),
    );
    expect(now.you).toEqual({ part: 'applicant', maySubmit: true });
    expect(now.colleagues).toMatchObject([{ name: 'Ada', maySubmit: true, state: 'working' }]);
    expect(now.colleagues.some((one) => one.id === colleagueId)).toBe(false);

    const staff = await answer<SubmissionColleagues>(
      t.send(t.managerA, 'GET', `/console/submissions/${made.id}/colleagues`),
    );
    expect(staff.handovers).toMatchObject([{ state: 'approved' }]);
    // Ann still reads the application as a colleague, and may no longer invite.
    expect((await t.send(t.ann, 'GET', mine(made.id))).statusCode).toBe(200);
    await refused(
      t.send(t.ann, 'POST', mine(made.id, '/colleagues'), { email: 'x@example.org' }),
      standingRefusals.notApplicant,
    );

    // Staff move it back, without an ask.
    await answer(
      t.send(t.managerA, 'POST', `/console/submissions/${made.id}/applicant`, {
        colleagueId: now.colleagues[0]?.id,
      }),
    );
    const back = await answer<ApplicationColleagues>(
      t.send(t.ann, 'GET', mine(made.id, '/colleagues')),
    );
    expect(back.you.part).toBe('applicant');
  });
});

describe('a contact who is to be erased (#1127)', () => {
  it('has no grant to hand over once its offer is withdrawn (#1207)', async () => {
    const made = await t.submitted();
    await t.recorded(made.id, accepted(25_000));
    await answer(t.release(made.round.open.round.id));
    const { contact } = await answer<Submission>(
      t.send(t.managerA, 'GET', `/console/submissions/${made.id}`),
    );
    const listed = async () =>
      (
        await answer<ContactGrants>(
          t.send(t.adminA, 'GET', `/console/people/${contact.personId}/live-grants`),
        )
      ).grants.some(({ id }) => id === made.id);
    expect(await listed()).toBe(true);
    await answer(
      t.send(t.managerA, 'POST', `/console/submissions/${made.id}/lifecycle/status`, {
        status: 'offer_withdrawn',
        effectiveOn: '2026-12-01',
      }),
    );
    expect(await listed()).toBe(false);
  });

  it('has their open grants listed first, and leaves one that says it needs a new contact', async () => {
    const made = await t.submitted();
    await t.recorded(made.id, accepted(25_000));
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${made.id}/payments`, {
        payments: [
          { dueOn: '2027-04-01', amountMinor: 2_500_000, basis: 'liability', paidOn: null },
        ],
      }),
    );
    const read = () =>
      answer<Submission>(t.send(t.managerA, 'GET', `/console/submissions/${made.id}`));
    const { contact } = await read();
    expect(contact.email).toContain('@');
    const list = async () =>
      (
        await answer<ContactGrants>(
          t.send(t.adminA, 'GET', `/console/people/${contact.personId}/live-grants`),
        )
      ).grants.filter(({ id }) => id === made.id);
    // Nothing shows of a decision before it is released.
    expect(await list()).toEqual([]);
    await answer(t.release(made.round.open.round.id));
    expect(await list()).toMatchObject([{ unpaidMinor: 2_500_000, hasColleague: false }]);
    const colleagueId = await joined(made.id, bea);
    expect(await list()).toMatchObject([{ hasColleague: true }]);
    const path = `/console/people/${contact.personId}/live-grants`;
    expect((await t.send(t.managerA, 'GET', path)).statusCode).toBe(403);

    // A person of their own, so that erasing them leaves the other tests' applicant alone.
    const eve = randomUUID();
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query(
        "INSERT INTO party.party (tenant_id, id, kind) VALUES ($1, $2, 'person')",
        [t.tenantA.id, eve],
      );
      await client.query('INSERT INTO party.person (tenant_id, id, email) VALUES ($1, $2, $3)', [
        t.tenantA.id,
        eve,
        `${eve}@erased.invalid`,
      ]);
      await client.query('UPDATE grants.application SET applicant_person_id = $2 WHERE id = $1', [
        made.id,
        eve,
      ]);
      await client.query("UPDATE party.party SET status = 'erased' WHERE id = $1", [eve]);
    });
    expect((await read()).contact).toMatchObject({ givenName: null, email: null });

    // Their place on it can no longer change (ADR 0027), and that is said rather than failing.
    const { open } = await answer<SubmissionColleagues>(
      t.send(t.managerA, 'GET', `/console/submissions/${made.id}/colleagues`),
    );
    expect(open).toBe(false);
    await refused(
      t.send(t.managerA, 'POST', `/console/submissions/${made.id}/applicant`, { colleagueId }),
      colleagueMessages.applicantErased,
    );
    await refused(
      t.send(bea, 'POST', mine(made.id, '/handover')),
      colleagueMessages.applicantErased,
    );
  });
});

describe('asking to change a grant', () => {
  it('takes an ask once the award is released and gives the grantee the reply', async () => {
    const made = await t.submitted();
    await t.recorded(made.id, accepted(25_000));
    const before = await answer<VariationRequestList>(
      t.send(t.ann, 'GET', mine(made.id, '/variation-requests')),
    );
    expect(before).toMatchObject({ open: false, mayAsk: true, requests: [] });
    const ask = {
      kind: 'time',
      details: 'The roofer cannot start until the spring.',
      proposedEndOn: '2027-09-30',
    };
    await refused(
      t.send(t.ann, 'POST', mine(made.id, '/variation-requests'), ask),
      variationRequestMessages.notOpen,
    );
    await answer(t.release(made.round.open.round.id));

    // More time ends later than the grant does, and another award is not the same one (#1078).
    const asking = (change: object) =>
      t.send(t.ann, 'POST', mine(made.id, '/variation-requests'), { ...ask, ...change });
    await refused(asking({ proposedEndOn: '2020-09-30' }), variationRequestMessages.endPassed, 400);
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${made.id}/dates`, {
        startsOn: '2026-10-01',
        endsOn: '2027-08-31',
        startedOn: null,
        endedOn: null,
      }),
    );
    await refused(
      asking({ proposedEndOn: '2027-08-31' }),
      'The grant finishes on 31 August 2027 already. Enter a later date.',
      400,
    );
    await refused(
      asking({ kind: 'amount', proposedEndOn: null, proposedAwardMinor: 2_500_000 }),
      variationRequestMessages.sameAmountAsked,
      400,
    );

    const asked = await answer<VariationRequestList>(
      t.send(t.ann, 'POST', mine(made.id, '/variation-requests'), ask),
    );
    expect(asked.requests).toMatchObject([
      {
        kind: 'time',
        state: 'waiting',
        details: ask.details,
        proposedEndOn: '2027-09-30',
        by: null,
      },
    ]);
    await refused(
      t.send(t.ann, 'POST', mine(made.id, '/variation-requests'), ask),
      variationRequestMessages.waiting,
    );

    const staff = await answer<VariationRequestList>(
      t.send(t.managerA, 'GET', `/console/submissions/${made.id}/variation-requests`),
    );
    const request = staff.requests[0];
    expect(request).toMatchObject({ by: 'Ada', details: ask.details });
    await answer(
      t.send(
        t.managerA,
        'POST',
        `/console/submissions/${made.id}/variation-requests/${request?.id ?? ''}`,
        { outcome: 'declined', reply: 'We need the work done by June.' },
      ),
    );
    const answered = await answer<VariationRequestList>(
      t.send(t.ann, 'GET', mine(made.id, '/variation-requests')),
    );
    expect(answered.requests).toMatchObject([
      { state: 'declined', reply: 'We need the work done by June.' },
    ]);
    expect((await t.applicantMessages(made.id)).at(-1)?.body).toContain('We cannot agree');

    const events = await t.rows<{ action: string; changes: object }>(
      `SELECT action, changes FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'grants.application.variation_ask%'
        ORDER BY occurred_at, id`,
      [made.id],
    );
    expect(events.map(({ action }) => action)).toEqual([
      'grants.application.variation_asked',
      'grants.application.variation_ask_answered',
    ]);
    expect(JSON.stringify(events)).not.toContain('roofer');
  });
});
