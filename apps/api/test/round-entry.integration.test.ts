// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who may enter a round (#194), through the whole API against the test
// database, as app_api: an invited round shows and opens only to invited
// organisations, an accepted expression of interest invites its
// organisation to the round it feeds, a declined organisation waits the
// months the round sets, applications show what they follow, and another
// tenant reaches none of it.

import { entryMessages } from '@pixel-scientists/grants/contracts';
import type { Application, Submission } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { complete, fields, inDays, organisationBody } from './applications-api.ts';
import { accepted, declined, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { answer, roundBody, type Problem, type Round } from './programme-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41486');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Entry {
  access: string;
  interestRound: { id: string } | null;
  invitations: {
    id: string;
    organisation: { id: string };
    applied: boolean;
    revokedAt: string | null;
  }[];
  fromInterest: { organisation: { id: string }; submissionId: string; applied: boolean }[];
  feeds: { id: string }[];
}

interface Links {
  interest: { id: string } | null;
  followedBy: { id: string } | null;
  resubmissionOf: { id: string } | null;
}

const entryPath = (roundId: string, tail = '') => `/console/rounds/${roundId}${tail}`;
const setEntry = (roundId: string, body: object) =>
  answer<Entry>(
    t.send(t.managerA, 'PUT', entryPath(roundId, '/entry'), {
      access: 'open',
      interestRoundId: null,
      reapplyAfterMonths: null,
      ...body,
    }),
  );
const invite = (roundId: string, organisationId: string) =>
  t.send(t.managerA, 'POST', entryPath(roundId, '/invitations'), { organisationId });
const start = (roundId: string, organisationId: string) =>
  t.send(t.ann, 'POST', t.startPath(roundId), { organisationId });
const links = (submissionId: string) =>
  answer<Links>(t.send(t.managerA, 'GET', `/console/submissions/${submissionId}/entry-links`));

/** Another round in the programme, taking applications on a published form. */
async function roundIn(programmeId: string): Promise<string> {
  const round = await answer<Round>(
    t.send(
      t.managerA,
      'POST',
      `/console/programmes/${programmeId}/rounds`,
      roundBody({ title: 'Full applications', opensAt: inDays(-1), closesAt: inDays(9) }),
    ),
    201,
  );
  const draft = await answer<{ id: string }>(
    t.send(t.managerA, 'POST', `/console/rounds/${round.id}/form-versions`),
    201,
  );
  await answer(
    t.send(t.managerA, 'PUT', `/console/form-versions/${draft.id}/definition`, {
      definition: { sections: [{ id: 's_about', title: 'About', fields }] },
    }),
  );
  await answer(t.send(t.managerA, 'POST', `/console/form-versions/${draft.id}/publish`));
  return round.id;
}

const organisationOfApplication = async (applicationId: string) =>
  (
    await t.rows<{ organisation_id: string }>(
      'SELECT organisation_id FROM grants.application WHERE id = $1',
      [applicationId],
    )
  )[0]?.organisation_id ?? '';

describe('an invited round', () => {
  it('shows and opens only to organisations invited, and keeps who was asked', async () => {
    const { round } = await t.openRound();
    const organisationId = await t.organisationOf(t.ann, 'Invited Allotments');
    const entry = await setEntry(round.id, { access: 'invited' });
    expect(entry).toMatchObject({ access: 'invited', invitations: [] });

    const listed = async () =>
      (
        await answer<{ rounds: { id: string }[] }>(t.send(t.ann, 'GET', '/portal/rounds'))
      ).rounds.map(({ id }) => id);
    expect(await listed()).not.toContain(round.id);
    expectLooksMissing(
      await t.send(t.ann, 'GET', `/portal/rounds/${round.id}`),
      await t.send(t.ann, 'GET', '/portal/rounds/00000000-0000-4000-8000-000000000000'),
    );
    expect((await start(round.id, organisationId)).statusCode).toBe(404);

    const invited = await answer<Entry>(invite(round.id, organisationId));
    expect(invited.invitations).toMatchObject([
      { organisation: { id: organisationId }, applied: false, revokedAt: null },
    ]);
    const twice = await invite(round.id, organisationId);
    expect(twice.statusCode).toBe(409);
    expect(twice.json<Problem>().detail).toBe(entryMessages.invitedAlready);

    expect(await listed()).toContain(round.id);
    expect((await start(round.id, organisationId)).statusCode).toBe(201);
    const after = await answer<Entry>(t.send(t.managerA, 'GET', entryPath(round.id, '/entry')));
    expect(after.invitations[0]?.applied).toBe(true);

    const invitationId = after.invitations[0]?.id ?? '';
    const revoked = await answer<Entry>(
      t.send(t.managerA, 'POST', entryPath(round.id, `/invitations/${invitationId}/revoke`)),
    );
    expect(revoked.invitations[0]?.revokedAt).not.toBeNull();

    // Another tenant reaches neither the rules nor the invitations.
    expectLooksMissing(
      await t.send(t.managerB, 'GET', entryPath(round.id, '/entry')),
      await t.send(t.managerB, 'GET', entryPath('00000000-0000-4000-8000-000000000000', '/entry')),
    );
  });
});

describe('a draft started before the rules changed (#1171)', () => {
  const refusedAs = async (draft: { id: string }, words: RegExp) => {
    const saved = await t.saved(t.ann, draft as never, complete);
    const { stopped } = await answer<{ stopped?: string }>(t.send(t.ann, 'GET', t.path(draft.id)));
    expect(stopped).toMatch(words);
    const refused = await t.submit(t.ann, saved);
    expect(refused.statusCode).toBe(400);
    expect(refused.json<Problem>().detail).toBe(stopped);
  };

  it('is not submitted once its invitation is withdrawn', async () => {
    const { round } = await t.openRound();
    const organisationId = await t.organisationOf(t.ann, 'Uninvited Dancers');
    await setEntry(round.id, { access: 'invited' });
    const { invitations } = await answer<Entry>(invite(round.id, organisationId));
    const draft = await answer<{ id: string; stopped?: string }>(
      start(round.id, organisationId),
      201,
    );
    expect(draft.stopped).toBeUndefined();
    await answer(
      t.send(
        t.managerA,
        'POST',
        entryPath(round.id, `/invitations/${invitations[0]?.id ?? ''}/revoke`),
      ),
    );
    await refusedAs(draft, /no longer invited/);
  });

  it('is not submitted during a wait that began after it was started', async () => {
    const earlier = await t.reviewRound();
    const submissionId = await t.submission(earlier);
    const organisationId = await organisationOfApplication(submissionId);
    const later = await roundIn(earlier.open.programmeId);
    await setEntry(later, { reapplyAfterMonths: 12 });
    const draft = await answer<{ id: string }>(start(later, organisationId), 201);

    await t.recorded(submissionId, declined);
    await answer(t.release(earlier.open.round.id));
    await refusedAs(draft, /can apply again from \d{1,2} [A-Z][a-z]+ \d{4}\.$/);
  });

  it('is let in for another record with the same number, and staff are told (#1116)', async () => {
    const number = String(Math.floor(Math.random() * 100_000) + 1_100_000);
    const added = async (name: string) =>
      (
        await answer<{ id: string }>(
          t.send(t.ann, 'POST', '/portal/organisations', {
            ...organisationBody(name),
            identifiers: [{ scheme: 'GB-CHC', identifier: number }],
          }),
          201,
        )
      ).id;
    const sent = async (roundId: string, organisationId: string) => {
      const draft = await answer<Application>(start(roundId, organisationId), 201);
      await answer(t.submit(t.ann, await t.saved(t.ann, draft, complete)));
      return draft.id;
    };
    const earlier = await t.reviewRound();
    const choir = await added('Birch Road Choir');
    const declinedId = await sent(earlier.open.round.id, choir);
    await t.recorded(declinedId, declined);
    await answer(t.release(earlier.open.round.id));

    const later = await roundIn(earlier.open.programmeId);
    await setEntry(later, { reapplyAfterMonths: 12 });
    expect((await start(later, choir)).statusCode).toBe(409);
    const cic = await sent(later, await added('Birch Road Choir CIC'));
    const third = await sent(later, await added('Birch Road Singers'));

    const submission = await answer<Submission>(
      t.send(t.managerA, 'GET', `/console/submissions/${cic}`),
    );
    const others = [
      {
        organisationId: choir,
        name: 'Birch Road Choir',
        identifier: number,
        submissionId: null,
        waitUntil: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
      },
      expect.objectContaining({
        name: 'Birch Road Singers',
        submissionId: third,
        waitUntil: null,
      }),
    ];
    expect(submission.sameNumber).toHaveLength(2);
    expect(submission.sameNumber).toEqual(expect.arrayContaining(others));
    // One person sent both (#1177).
    expect(submission.sentAlso).toEqual([
      { submissionId: third, name: 'Birch Road Singers', withdrawn: false },
    ]);
    const row = (await t.list(later)).submissions.find(({ submissionId }) => submissionId === cic);
    expect(row?.sameNumber).toEqual(submission.sameNumber);
  });
});

describe('expressions of interest and repeat applications', () => {
  it('invite an accepted organisation to the full round, which links back to its expression', async () => {
    const interest = await t.reviewRound();
    const programmeId = interest.open.programmeId;
    const [first, second] = [await t.submission(interest), await t.submission(interest)];
    await t.recorded(first, accepted(10_000));
    await t.recorded(second, declined);
    await answer(t.release(interest.open.round.id));
    const [chosen, turnedDown] = [
      await organisationOfApplication(first),
      await organisationOfApplication(second),
    ];

    const full = await roundIn(programmeId);
    const entry = await setEntry(full, {
      access: 'invited',
      interestRoundId: interest.open.round.id,
    });
    expect(entry.fromInterest).toMatchObject([
      { organisation: { id: chosen }, submissionId: first, applied: false },
    ]);
    const feeding = await answer<Entry>(
      t.send(t.managerA, 'GET', entryPath(interest.open.round.id, '/entry')),
    );
    expect(feeding.feeds.map(({ id }) => id)).toEqual([full]);

    expect((await start(full, turnedDown)).statusCode).toBe(404);
    const draft = await answer<{ id: string; answersVersion: number }>(start(full, chosen), 201);
    const application = await t.saved(t.ann, draft as never, complete);
    await answer(t.submit(t.ann, application));

    expect(await links(draft.id)).toMatchObject({ interest: { id: first }, resubmissionOf: null });
    expect(await links(first)).toMatchObject({ followedBy: { id: draft.id } });

    // A round that makes a declined organisation wait refuses it for now.
    const later = await roundIn(programmeId);
    await setEntry(later, { reapplyAfterMonths: 6 });
    const tooSoon = await start(later, turnedDown);
    expect(tooSoon.statusCode).toBe(409);
    expect(tooSoon.json<Problem>().detail).toMatch(
      /can apply again from \d{1,2} [A-Z][a-z]+ \d{4}\.$/,
    );
    await setEntry(later, { reapplyAfterMonths: null });
    const resubmitted = await answer<{ id: string }>(start(later, turnedDown), 201);
    const saved = await t.saved(t.ann, resubmitted as never, complete);
    await answer(t.submit(t.ann, saved));
    expect(await links(resubmitted.id)).toMatchObject({ resubmissionOf: { id: second } });
  });

  it('refuses a feeding round that is not one of the programme', async () => {
    const { round } = await t.openRound();
    const { round: elsewhere } = await t.openRound();
    const refused = await t.send(t.managerA, 'PUT', entryPath(round.id, '/entry'), {
      access: 'open',
      interestRoundId: elsewhere.id,
      reapplyAfterMonths: null,
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<Problem>().detail).toBe(entryMessages.interestRound);
  });
});
