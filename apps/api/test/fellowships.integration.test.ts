// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fellowships (#119), through the whole API against the test database, as
// app_api: a person awarded a fellowship is set up with a host and dates,
// people who support them, reviews and a stipend on the award's own payment
// schedule; the end date moves only through a change; the fellow sees their
// own without staff's notes; and another tenant sees none of it.

import { randomUUID } from 'node:crypto';

import {
  addDays,
  fellowshipMessages,
  type FellowshipList,
  type FellowshipView,
  type OwnFellowship,
  type PaymentSchedule,
} from '@pixel-scientists/grants/contracts';
import { asWarehouseReader, createDatabase, withTenant } from '@pixel-scientists/db';
import { grantsWarehouse } from '@pixel-scientists/grants/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { readTables } from '../src/platform/warehouse/history.ts';
import { complete } from './applications-api.ts';
import { accepted, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { expectLooksMissing } from './support.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41541');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const today = new Date().toISOString().slice(0, 10);
const path = (id: string, tail = '') => `/console/submissions/${id}/fellowship${tail}`;
const view = (id: string) => answer<FellowshipView>(t.send(t.managerA, 'GET', path(id)));
const post = (id: string, tail: string, body: object) =>
  t.send(t.managerA, 'POST', path(id, tail), body);
const changed = (id: string, tail: string, body: object) =>
  answer<FellowshipView>(post(id, tail, body));

async function refused(response: ReturnType<typeof t.send>, status: number, detail: string) {
  const given = await response;
  expect(given.statusCode).toBe(status);
  expect(given.json<Problem>().detail).toBe(detail);
}

/** Ann awarded £24,000 in a round of a fellowship programme, or a grant programme. */
async function awarded(kind: 'fellowship' | 'grant' = 'fellowship') {
  const { round } = await t.openRound();
  const [programme] = await t.rows<{ id: string; title: string }>(
    `SELECT p.id, p.title FROM grants.programme p
       JOIN grants.round r ON r.programme_id = p.id WHERE r.id = $1`,
    [round.id],
  );
  const programmeId = programme?.id ?? '';
  await t.rows('UPDATE grants.programme SET kind = $2 WHERE id = $1', [programmeId, kind]);
  await answer(
    t.send(t.managerA, 'PUT', `/console/rounds/${round.id}/entry`, {
      access: 'open',
      interestRoundId: null,
      reapplyAfterMonths: null,
      applicants: 'individuals',
      host: 'optional',
    }),
  );
  const hostId = await t.organisationOf(t.ann, `Harbour Institute ${round.id.slice(0, 8)}`);
  const draft = await answer<{ id: string }>(
    t.send(t.ann, 'POST', t.startPath(round.id), { hostOrganisationId: hostId }),
    201,
  );
  await t.personOf(t.ann, 'Ann', 'ann@example.org');
  await answer(t.submit(t.ann, await t.saved(t.ann, draft as never, complete)));
  await t.recorded(draft.id, accepted(24_000));
  await answer(t.release(round.id));
  return { id: draft.id, hostId, programmeId };
}

/** The same, set up to have started `ago` days ago and end `left` days from now. */
async function underWay(ago = 100, left = 300) {
  const award = await awarded();
  const dates = { startsOn: addDays(today, -ago), endsOn: addDays(today, left) };
  await answer(
    t.send(t.managerA, 'PUT', path(award.id), {
      title: 'Kelp and coastal light',
      hostOrganisationId: award.hostId,
      ...dates,
    }),
  );
  return { ...award, ...dates };
}

describe('setting a fellowship up', () => {
  it('suggests the host the applicant named, and names the cohort from the start', async () => {
    const award = await awarded();
    const empty = await view(award.id);
    expect(empty).toMatchObject({
      applies: true,
      fellowship: null,
      suggestedHost: { id: award.hostId, current: true },
      stipend: { awardMinor: 2_400_000, scheduledMinor: 0, changes: 'directly' },
    });
    expect(empty.submission.fellow.name).toContain('Ann');
    await refused(
      post(award.id, '/people', { personId: randomUUID(), role: 'mentor' }),
      409,
      fellowshipMessages.notSetUp,
    );

    const set = await answer<FellowshipView>(
      t.send(t.managerA, 'PUT', path(award.id), {
        hostOrganisationId: award.hostId,
        startsOn: '2031-10-01',
        endsOn: '2033-09-30',
        timePercent: 60,
      }),
    );
    expect(set.fellowship).toMatchObject({
      cohort: '2031',
      standing: 'upcoming',
      timePercent: 60,
      host: { id: award.hostId },
    });
    const backwards = await t.send(t.managerA, 'PUT', path(award.id), {
      startsOn: '2031-10-01',
      endsOn: '2031-10-01',
    });
    expect(backwards.statusCode).toBe(400);
  });

  it('is only for an award in a fellowship programme', async () => {
    const award = await awarded('grant');
    expect((await view(award.id)).applies).toBe(false);
    await refused(
      t.send(t.managerA, 'PUT', path(award.id), { startsOn: '2027-01-01', endsOn: '2028-01-01' }),
      409,
      fellowshipMessages.notFellowship,
    );
  });

  it('lays the stipend out on the payment schedule, never past what is left', async () => {
    const { id, startsOn } = await underWay(0, 364);
    const laidOut = await changed(id, '/stipend', {
      totalMinor: 2_000_000,
      firstOn: startsOn,
      everyMonths: 3,
    });
    expect(laidOut.stipend.scheduledMinor).toBe(2_000_000);
    const schedule = await answer<PaymentSchedule>(
      t.send(t.managerA, 'GET', `/console/submissions/${id}/payments`),
    );
    expect(schedule.payments.map((payment) => payment.amountMinor)).toEqual([
      500_000, 500_000, 500_000, 500_000,
    ]);
    await refused(
      post(id, '/stipend', { totalMinor: 400_001, firstOn: startsOn, everyMonths: 12 }),
      400,
      fellowshipMessages.stipendLeft,
    );
    // No instalment falls before the fellowship starts (#1150).
    await refused(
      post(id, '/stipend', { totalMinor: 400_000, firstOn: addDays(startsOn, -1), everyMonths: 3 }),
      400,
      fellowshipMessages.outsideDates,
    );
  });

  it('refuses its details, or a person on it, saved from an older copy', async () => {
    const { id, hostId, startsOn, endsOn } = await underWay();
    const titled = (title: string) => ({ title, hostOrganisationId: hostId, startsOn, endsOn });
    await expectOlderCopyRefused(t, {
      member: t.managerA,
      url: path(id),
      bodies: [titled('Seagrass'), titled('Eelgrass')],
    });

    const [mentor] = await t.rows<{ id: string }>(
      'SELECT id FROM party.person WHERE tenant_id = $1 AND user_id IS DISTINCT FROM $2 LIMIT 1',
      [t.ann.tenant.id, t.ann.userId],
    );
    const added = await changed(id, '/people', { personId: mentor?.id, role: 'mentor' });
    const person = added.fellowship?.people[0]?.id ?? '';
    await expectOlderCopyRefused<FellowshipView>(t, {
      member: t.managerA,
      url: path(id, `/people/${person}`),
      read: path(id),
      bodies: [
        { role: 'supervisor', startsOn, endsOn: null },
        { role: 'mentor', startsOn, endsOn: today },
      ],
      timeOf: ({ fellowship }) => fellowship?.people[0]?.updatedAt,
    });
  });

  it('keeps what its title, cohort and hours were before a change', async () => {
    const { id, hostId, startsOn, endsOn } = await underWay();
    await answer(
      t.send(t.managerA, 'PUT', path(id), {
        title: 'Seagrass',
        hostOrganisationId: hostId,
        startsOn,
        endsOn,
        timePercent: 60,
        cohort: '2030',
      }),
    );
    const events = await t.events<{ changes: Record<string, unknown> }>(
      'grants.application.fellowship_set',
      [id],
    );
    expect(events.at(-1)?.changes).toMatchObject({
      'grants.fellowship.title': { before: 'Kelp and coastal light', after: 'Seagrass' },
      'grants.fellowship.cohort': { before: startsOn.slice(0, 4), after: '2030' },
      'grants.fellowship.time_percent': { before: 100, after: 60 },
    });
  });
});

describe('through a fellowship', () => {
  it('keeps who supports the fellow, and when', async () => {
    const { id, startsOn } = await underWay();
    const [mentor] = await t.rows<{ id: string }>(
      'SELECT id FROM party.person WHERE tenant_id = $1 AND user_id IS DISTINCT FROM $2 LIMIT 1',
      [t.ann.tenant.id, t.ann.userId],
    );
    const [fellow] = await t.rows<{ id: string }>(
      'SELECT id FROM party.person WHERE user_id = $1',
      [t.ann.userId],
    );
    await refused(
      post(id, '/people', { personId: fellow?.id, role: 'mentor' }),
      400,
      fellowshipMessages.personIsFellow,
    );
    const personId = mentor?.id ?? '';
    expect(personId).not.toBe('');
    const added = await changed(id, '/people', { personId, role: 'mentor' });
    const row = added.fellowship?.people[0];
    expect(row).toMatchObject({ role: 'mentor', startsOn, endsOn: null });
    await refused(
      post(id, '/people', { personId, role: 'mentor' }),
      409,
      fellowshipMessages.personTwice,
    );
    const stopped = await answer<FellowshipView>(
      t.send(t.managerA, 'PUT', path(id, `/people/${row?.id ?? ''}`), {
        role: 'supervisor',
        startsOn,
        endsOn: today,
      }),
    );
    expect(stopped.fellowship?.people[0]).toMatchObject({ role: 'supervisor', endsOn: today });
    const gone = await answer<FellowshipView>(
      t.send(t.managerA, 'DELETE', path(id, `/people/${row?.id ?? ''}`)),
    );
    expect(gone.fellowship?.people).toEqual([]);
  });

  it('holds a review once, for good, and tells the fellow how it came out but not the note', async () => {
    const { id } = await underWay();
    const planned = await changed(id, '/reviews', {
      reviews: [
        { title: 'First review', dueOn: addDays(today, -10) },
        { title: 'Second review', dueOn: addDays(today, 200) },
      ],
    });
    const [first, second] = planned.fellowship?.reviews ?? [];
    expect([first?.overdue, second?.overdue]).toEqual([true, false]);
    const outcomePath = `/reviews/${first?.id ?? ''}/outcome`;
    await refused(
      post(id, outcomePath, { heldOn: addDays(today, 1), outcome: 'on_track' }),
      400,
      fellowshipMessages.heldInFuture,
    );
    const held = await changed(id, outcomePath, {
      heldOn: addDays(today, -2),
      outcome: 'needs_support',
      note: 'Wants a second boat day.',
    });
    expect(held.fellowship?.reviews.at(-1)?.held).toMatchObject({
      outcome: 'needs_support',
      note: 'Wants a second boat day.',
    });
    await refused(
      post(id, outcomePath, { heldOn: today, outcome: 'on_track' }),
      409,
      fellowshipMessages.reviewHeld,
    );
    await expect(
      asMigratorIn(t.ann.tenant.id, (client) =>
        client.query("UPDATE grants.fellowship_review SET note = 'Changed' WHERE id = $1", [
          first?.id,
        ]),
      ),
    ).rejects.toThrow('never changes');

    const own = await answer<{ fellowship: OwnFellowship | null }>(
      t.send(t.ann, 'GET', `/portal/applications/${id}/fellowship`),
    );
    expect(own.fellowship).toMatchObject({ title: 'Kelp and coastal light', standing: 'active' });
    expect(own.fellowship?.reviews.map((review) => review.outcome)).toContain('needs_support');
    expect(JSON.stringify(own)).not.toContain('boat day');
    const events = await t.events<{ changes: object }>(
      'grants.application.fellowship_review_recorded',
      [id],
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain('boat day');
  });

  it('pauses, returns with a later end, extends and ends early, keeping every step', async () => {
    const { id, startsOn, endsOn } = await underWay();
    const began = addDays(today, -40);
    const away = await changed(id, '/changes', {
      kind: 'pause',
      reason: 'agreed_leave',
      effectiveOn: began,
      expectedBackOn: addDays(today, -5),
    });
    expect(away.fellowship).toMatchObject({ standing: 'paused', endsOn });
    await refused(
      post(id, '/changes', { kind: 'pause', reason: 'other', effectiveOn: today }),
      409,
      fellowshipMessages.alreadyPaused,
    );
    // The dates now move only through a change.
    await refused(
      t.send(t.managerA, 'PUT', path(id), { startsOn, endsOn: addDays(endsOn, 1) }),
      409,
      fellowshipMessages.datesFixed,
    );
    const listed = await answer<FellowshipList>(
      t.send(t.managerA, 'GET', '/console/fellowships?need=late_back&all=yes'),
    );
    expect(listed.fellowships.map((row) => row.submissionId)).toContain(id);

    const later = addDays(endsOn, 40);
    const back = await changed(id, '/changes', {
      kind: 'return',
      reason: 'agreed_leave',
      effectiveOn: today,
      endsOn: later,
    });
    expect(back.fellowship).toMatchObject({ standing: 'active', endsOn: later });
    await refused(
      post(id, '/changes', { kind: 'extension', reason: 'more_time', endsOn: later }),
      400,
      fellowshipMessages.extendLater,
    );
    const ended = await changed(id, '/changes', {
      kind: 'early_end',
      reason: 'new_role',
      endsOn: today,
    });
    expect(ended.fellowship).toMatchObject({ standing: 'ended_early', firstEndsOn: endsOn });
    expect(ended.fellowship?.changes.map((change) => change.kind)).toEqual([
      'early_end',
      'return',
      'pause',
    ]);
    await refused(
      post(id, '/changes', { kind: 'extension', reason: 'other', endsOn: later }),
      409,
      fellowshipMessages.alreadyEnded,
    );
  });
});

describe('telling the fellow', () => {
  const messagesTo = (id: string) =>
    t.rows<{ subject: string; body: string; user_id: string }>(
      `SELECT th.subject, m.body, p.user_id
         FROM grants.application_message am
         JOIN app.message_thread th ON th.id = am.thread_id
         JOIN app.message m ON m.thread_id = am.thread_id
         JOIN grants.message_notification n ON n.message_id = m.id
         JOIN party.person p ON p.id = n.recipient_person_id
        WHERE am.application_id = $1 AND th.subject LIKE 'Your fellowship%'
        ORDER BY m.created_at`,
      [id],
    );
  const own = async (id: string) =>
    (
      await answer<{ fellowship: OwnFellowship | null }>(
        t.send(t.ann, 'GET', `/portal/applications/${id}/fellowship`),
      )
    ).fellowship;

  it('emails them about a pause and an early end, without the reason, and calls later reviews off', async () => {
    const { id, endsOn } = await underWay();
    await changed(id, '/reviews', {
      reviews: [
        { title: 'Before the end', dueOn: addDays(today, -60) },
        { title: 'After the end', dueOn: addDays(today, -10) },
      ],
    });
    expect((await own(id))?.latestChange).toBeNull();
    await changed(id, '/changes', {
      kind: 'pause',
      reason: 'agreed_leave',
      effectiveOn: addDays(today, 5),
      expectedBackOn: addDays(today, 50),
    });
    expect((await own(id))?.latestChange).toMatchObject({
      kind: 'pause',
      effectiveOn: addDays(today, 5),
    });

    const end = addDays(today, -30);
    const ended = await changed(id, '/changes', {
      kind: 'early_end',
      reason: 'new_role',
      endsOn: end,
    });
    expect(
      ended.fellowship?.reviews.map(({ title, overdue, calledOff }) => [title, overdue, calledOff]),
    ).toEqual([
      ['Before the end', true, false],
      ['After the end', false, true],
    ]);
    const after = await own(id);
    expect(after?.latestChange).toEqual({
      kind: 'early_end',
      effectiveOn: end,
      expectedBackOn: null,
      endsOnBefore: endsOn,
      endsOnAfter: end,
    });
    expect(after?.reviews.map(({ calledOff }) => calledOff)).toEqual([false, true]);

    // One planned since is meant, so it stands.
    const again = await changed(id, '/reviews', {
      reviews: [{ title: 'Exit review', dueOn: addDays(today, 20) }],
    });
    expect(again.fellowship?.reviews.at(-1)).toMatchObject({
      title: 'Exit review',
      calledOff: false,
    });

    const told = await messagesTo(id);
    expect(told.map(({ subject, user_id: to }) => [subject, to])).toEqual([
      ['Your fellowship is paused', t.ann.userId],
      ['Your fellowship is ending early', t.ann.userId],
    ]);
    expect(told[0]?.body).toContain('We expect you back on');
    expect(told[1]?.body).toContain('The reviews planned for after that day are called off.');
    expect(JSON.stringify(told)).not.toMatch(/leave|new_role|new role/i);
  });

  it('refuses an early end before a pause that has begun', async () => {
    const { id } = await underWay();
    await changed(id, '/changes', {
      kind: 'pause',
      reason: 'agreed_leave',
      effectiveOn: addDays(today, -40),
    });
    await refused(
      post(id, '/changes', { kind: 'early_end', reason: 'other', endsOn: addDays(today, -41) }),
      400,
      fellowshipMessages.beforeLastChange,
    );
    await changed(id, '/changes', {
      kind: 'early_end',
      reason: 'other',
      endsOn: addDays(today, -40),
    });
  });
});

describe('the list', () => {
  it('counts what needs doing, and each cohort', async () => {
    const waiting = await awarded();
    const set = await underWay(100, 30);
    const list = await answer<FellowshipList>(
      t.send(t.managerA, 'GET', `/console/fellowships?programme=${set.programmeId}`),
    );
    expect(list).toMatchObject({
      hasProgramme: true,
      matching: 1,
      totals: { current: 1, needs: { set_up: 0, ending: 1 } },
      cohorts: [{ cohort: set.startsOn.slice(0, 4), fellows: 1, current: 1, hosts: 1 }],
    });
    const toSetUp = await answer<FellowshipList>(
      t.send(
        t.managerA,
        'GET',
        `/console/fellowships?programme=${waiting.programmeId}&need=set_up`,
      ),
    );
    expect(toSetUp.fellowships).toMatchObject([{ submissionId: waiting.id, standing: null }]);
  });

  it('goes to the warehouse with no organisation, read as the worker reads it for a feed', async () => {
    const { id, startsOn, endsOn } = await underWay();
    const { host, port, database, password } = databaseSettings('app_worker', 1);
    const worker = createDatabase<unknown>({
      host,
      port,
      database,
      password,
      role: 'app_worker',
      maxConnections: 1,
      applicationName: 'tps-db-tests',
    });
    try {
      const fed = await withTenant(worker, trustedTenantId(t.tenantA.id), (tx) =>
        asWarehouseReader(tx, (reader) =>
          readTables(
            reader,
            [grantsWarehouse],
            { timezone: 'Europe/London', fiscalYearStartMonth: 4 },
            new Set(['grants']),
          ),
        ),
      );
      const fellowship = fed.get('grants_fellowship')?.find((row) => row.application_id === id);
      expect(fellowship).toMatchObject({ starts_on: startsOn, ends_on: endsOn });
      const application = fed.get('grants_application')?.find((row) => row.id === id);
      expect(
        fed.get('commitment')?.find((row) => row.id === application?.commitment_id),
      ).toMatchObject({ organisation_id: null, amount_minor: 2_400_000 });
    } finally {
      await worker.destroy();
    }
  });

  it('shows another tenant nothing', async () => {
    const { id } = await underWay();
    const unknown = randomUUID();
    expectLooksMissing(
      await t.send(t.managerB, 'GET', path(id)),
      await t.send(t.managerB, 'GET', path(unknown)),
    );
    const change = { kind: 'early_end', reason: 'other', endsOn: today };
    expectLooksMissing(
      await t.send(t.managerB, 'POST', path(id, '/changes'), change),
      await t.send(t.managerB, 'POST', path(unknown, '/changes'), change),
    );
    const theirs = await answer<FellowshipList>(
      t.send(t.managerB, 'GET', '/console/fellowships?all=yes'),
    );
    expect(theirs.fellowships).toEqual([]);
    expectLooksMissing(
      await t.send(t.ben, 'GET', `/portal/applications/${id}/fellowship`),
      await t.send(t.ben, 'GET', `/portal/applications/${unknown}/fellowship`),
    );
  });
});
