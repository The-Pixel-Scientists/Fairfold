// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Why there was no award, and the applicant's feedback (ADR 0115, migration
// 0530), through the whole API against the test database, as app_api. A
// member gives reasons from the organisation's own list and writes feedback.
// The applicant reads the feedback once the decision is released, and never
// the reasons. The audit holds the reasons' names and none of the feedback.

import { randomUUID } from 'node:crypto';

import { staleProblem } from '@pixel-scientists/domain/api';
import {
  shippedDecisionReasons,
  type Application,
  type Decision,
  type DecisionReason,
  type ReasonFigures,
  type SavedDecisionReasons,
  type Submission,
} from '@pixel-scientists/grants/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { answer, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 60_000 });

const FEEDBACK = 'Synthetic feedback: tell us who will use the hall.';
const LIST = '/console/decision-reasons';

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41598');
}, 60_000);

afterEach(async () => {
  await t.rows('DELETE FROM grants.decision_reason_setting WHERE tenant_id = $1', [t.tenantA.id]);
});

afterAll(async () => {
  await t.close();
});

async function oneSubmission() {
  const round = await t.reviewRound();
  return { round, roundId: round.open.round.id, submissionId: await t.submission(round) };
}

const save = (reasons: readonly DecisionReason[], openedAt?: string) =>
  t.send(
    t.managerA,
    'PUT',
    LIST,
    { reasons },
    'console',
    null,
    undefined,
    openedAt === undefined ? {} : { 'opened-at': openedAt },
  );

const inPortal = (submissionId: string) =>
  answer<Application>(t.send(t.ann, 'GET', t.path(submissionId), undefined, 'portal'));

const eventsOf = async (action: string, submissionId: string) => {
  const [row] = await t.decisions<{ id: string }>('d.application_id = $1', [submissionId]);
  return t.events<{ changes: object }>(action, [row?.id ?? '']);
};

describe('reasons and feedback on a decision', () => {
  it('keeps both, and shows the applicant only the feedback, only once released', async () => {
    const { roundId, submissionId } = await oneSubmission();
    const said = { reasons: ['need_unclear', 'other'], feedback: FEEDBACK };
    expect(await t.recorded(submissionId, { outcome: 'declined', ...said })).toMatchObject(said);
    const [listed] = (await t.list(roundId)).submissions;
    expect(listed?.decision).toMatchObject(said);

    const before = await inPortal(submissionId);
    expect(before.outcome).toBeNull();
    expect(JSON.stringify(before)).not.toContain('Synthetic feedback');

    await answer(t.release(roundId));
    const after = await inPortal(submissionId);
    expect(after.outcome).toEqual({ result: 'declined', feedback: FEEDBACK });
    const read = await answer<Submission>(
      t.send(t.managerA, 'GET', `/console/submissions/${submissionId}`),
    );
    expect(read.feedbackGiven).toBe(FEEDBACK);
    expect(JSON.stringify(after)).not.toContain('need_unclear');

    const late = await t.record(submissionId, { outcome: 'declined', feedback: 'Too late.' });
    expect(late.statusCode).toBe(409);
  });

  it('changes them without touching the outcome, and keeps the words out of the audit', async () => {
    const { submissionId } = await oneSubmission();
    await t.recorded(submissionId, { outcome: 'declined', reasons: ['other'] });
    const kept = await t.recorded(submissionId, { outcome: 'declined', feedback: FEEDBACK });
    expect(kept).toMatchObject({ reasons: ['other'], feedback: FEEDBACK });
    await t.recorded(submissionId, { outcome: 'declined', reasons: ['need_unclear'] });
    // The same again changes nothing.
    await t.recorded(submissionId, { outcome: 'declined', reasons: ['need_unclear'] });

    const recorded = await eventsOf('grants.decision.recorded', submissionId);
    const changed = await eventsOf('grants.decision.changed', submissionId);
    expect(recorded).toHaveLength(1);
    expect(changed).toHaveLength(2);
    expect(changed[1]?.changes).toEqual({
      'grants.decision_feedback.reasons': {
        before: ['Something else'],
        after: ['The need was not clear'],
      },
    });
    // That the feedback changed, and nothing of what it says.
    expect(changed[0]?.changes).toHaveProperty(['grants.decision_feedback.feedback'], {});
    expect(JSON.stringify([...recorded, ...changed])).not.toContain('Synthetic feedback');
  });

  it('drops the reasons when a decline becomes an award, and the feedback with any new outcome', async () => {
    const { submissionId } = await oneSubmission();
    await t.recorded(submissionId, { outcome: 'declined', reasons: ['other'], feedback: FEEDBACK });
    expect(await t.recorded(submissionId, accepted(15_000))).toMatchObject({
      outcome: 'accepted',
      reasons: [],
      feedback: '',
    });
    // Feedback goes out with another outcome only when somebody sends it again.
    await t.recorded(submissionId, { outcome: 'waitlisted', feedback: 'You are on our list.' });
    const declined = await t.recorded(submissionId, { outcome: 'declined' });
    expect(declined).toMatchObject({ feedback: '' });
    const award = { ...accepted(15_000), reasons: ['other'] };
    expect((await t.record(submissionId, award)).statusCode).toBe(400);
  });

  it('refuses feedback written over a copy somebody else has changed since', async () => {
    const { submissionId } = await oneSubmission();
    const first = await t.recorded(submissionId, { outcome: 'declined', feedback: 'One.' });
    const save = (feedback: string, openedAt: string | undefined) =>
      t.send(
        t.managerA,
        'PUT',
        `/console/submissions/${submissionId}/decision`,
        { outcome: 'declined', feedback },
        'console',
        null,
        undefined,
        { 'opened-at': openedAt ?? '' },
      );
    const second = await answer<Decision>(save('Two.', first.updatedAt));
    expect(second.updatedAt).not.toBe(first.updatedAt);
    const late = await save('Three.', first.updatedAt);
    expect(late.statusCode).toBe(409);
    expect(await answer<Decision>(save('Three.', second.updatedAt))).toMatchObject({
      feedback: 'Three.',
    });
  });

  it('refuses several, by name, where one was changed since it was read', async () => {
    const { roundId, submissionId } = await oneSubmission();
    const first = await t.recorded(submissionId, { outcome: 'declined', feedback: 'One.' });
    const several = (readAt: string | null | undefined) =>
      t.send(t.managerA, 'POST', `/console/rounds/${roundId}/decisions`, {
        decisions: [{ submissionId, decision: { outcome: 'declined' }, readAt }],
      });
    const second = await t.recorded(submissionId, { outcome: 'waitlisted', feedback: 'Two.' });
    for (const stale of [first.updatedAt, null]) {
      const refused = await several(stale);
      expect(refused.statusCode).toBe(409);
      expect(refused.json<Problem>().errors).toMatchObject([
        { field: 'body.decisions.0.decision' },
      ]);
    }
    const [kept] = (await t.list(roundId)).submissions;
    expect(kept?.decision).toMatchObject({ outcome: 'waitlisted', feedback: 'Two.' });
    await answer(several(second.updatedAt));
  });

  it('releases only what was read, since a release is final', async () => {
    const { roundId, submissionId } = await oneSubmission();
    const read = await t.recorded(submissionId, { outcome: 'declined', feedback: 'One.' });
    const now = await t.recorded(submissionId, { outcome: 'declined', feedback: 'Two.' });
    const chosen = { release: 'chosen', submissionIds: [submissionId] };
    for (const body of [chosen, { release: 'all' }]) {
      const late = await t.release(roundId, { ...body, readAt: [read.updatedAt] });
      expect(late.statusCode).toBe(409);
    }
    expect((await inPortal(submissionId)).outcome).toBeNull();
    await answer(t.release(roundId, { ...chosen, readAt: [now.updatedAt] }));
    expect((await inPortal(submissionId)).outcome).toMatchObject({ feedback: 'Two.' });
  });

  it('releases nothing unless every one of them is as it was read', async () => {
    const round = await t.reviewRound();
    const roundId = round.open.round.id;
    const [one, two] = [await t.submission(round), await t.submission(round)];
    const early = await t.recorded(one, { outcome: 'declined' });
    const late = await t.recorded(two, { outcome: 'declined' });
    const [first, last] = [early.updatedAt ?? '', late.updatedAt ?? ''];
    const next = new Date(Date.parse(last) + 60_000).toISOString();
    // An older time that is not the one it has, one missing, one too many, and one from the future.
    for (const readAt of [[last, last], [last], [first, last, last], [next, next], []]) {
      const refused = await t.release(roundId, { release: 'all', readAt });
      expect(refused.statusCode, JSON.stringify(readAt)).toBe(409);
    }
    const page = (await t.list(roundId)).submissions.map(({ decision }) => decision?.updatedAt);
    expect(page.toSorted()).toEqual([first, last].toSorted());
    await answer(t.release(roundId, { release: 'all', readAt: [last, first] }));
  });

  it('never replaces a decision someone else recorded first', async () => {
    const { roundId, submissionId } = await oneSubmission();
    await t.recorded(submissionId, { outcome: 'declined', feedback: 'One.', first: true });
    const second = { outcome: 'waitlisted', first: true };
    const refused = await t.record(submissionId, second);
    expect(refused.statusCode).toBe(409);
    expect(refused.body).toContain('Someone else has changed this decision');
    const [kept] = (await t.list(roundId)).submissions;
    expect(kept?.decision).toMatchObject({ outcome: 'declined', feedback: 'One.' });
    await t.recorded(submissionId, { outcome: 'waitlisted' });
  });

  it('takes out what was going to be said once the application is withdrawn', async () => {
    const { submissionId } = await oneSubmission();
    const reasons = ['need_unclear'];
    await t.recorded(submissionId, { outcome: 'declined', reasons, feedback: FEEDBACK });
    const withdraw = t.path(submissionId, '/withdraw');
    const gone = await t.send(t.ann, 'POST', withdraw, undefined, 'portal');
    expect(gone.statusCode, gone.body).toBe(200);
    expect(gone.body).not.toContain(FEEDBACK);
    const held = await t.rows(
      `SELECT f.reasons, f.feedback FROM grants.decision_feedback f
         JOIN grants.decision d ON d.id = f.decision_id WHERE d.application_id = $1`,
      [submissionId],
    );
    expect(held).toEqual([{ reasons: [], feedback: '' }]);
    // So the reason can leave the list again.
    const offered = shippedDecisionReasons.filter(({ key }) => key !== 'need_unclear');
    const listed = await answer<SavedDecisionReasons>(t.send(t.managerA, 'GET', LIST));
    const { given } = listed.reasons.find(({ key }) => key === 'need_unclear') ?? { given: 0 };
    expect((await save(offered)).statusCode).toBe(given === 0 ? 200 : 409);
  });

  it('never loses a reason that is being given as the list is saved', async () => {
    const { submissionId } = await oneSubmission();
    const mine = { key: `late-${randomUUID().slice(0, 8)}`, label: 'Late', about: '', used: true };
    await answer(save([...shippedDecisionReasons, mine]));
    const [given, dropped] = await Promise.all([
      t.record(submissionId, { outcome: 'declined', reasons: [mine.key] }),
      save(shippedDecisionReasons),
    ]);
    // Whichever came first, the other is refused.
    expect([given.statusCode, dropped.statusCode]).toSatisfy(
      (codes: number[]) => codes.filter((code) => code === 200).length === 1,
    );
  });

  it('refuses a reason that is not offered, and keeps one switched off since', async () => {
    const { submissionId } = await oneSubmission();
    const unknown = await t.record(submissionId, { outcome: 'declined', reasons: ['made_up'] });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json<Problem>().errors).toEqual([
      {
        field: 'body.reasons.0',
        message: 'Choose reasons from the list. This one is not offered.',
      },
    ]);
    await t.recorded(submissionId, { outcome: 'declined', reasons: ['other'] });
    await answer(
      save(shippedDecisionReasons.map((one) => ({ ...one, used: one.key !== 'other' }))),
    );
    const both = { outcome: 'declined', reasons: ['other', 'need_unclear'] };
    expect(await t.recorded(submissionId, both)).toMatchObject({ reasons: both.reasons });
    const other = await oneSubmission();
    expect((await t.record(other.submissionId, both)).statusCode).toBe(400);
  });
});

describe('the organisation’s own list', () => {
  it('ships one, saves changes with their audit entry, and refuses a stale save', async () => {
    const shipped = await answer<SavedDecisionReasons>(t.send(t.managerA, 'GET', LIST));
    expect(shipped.updatedAt).toBeNull();
    expect(shipped.reasons.map(({ key }) => key)).toEqual(
      shippedDecisionReasons.map(({ key }) => key),
    );
    const late: DecisionReason = { key: 'late', label: 'Sent late', about: '', used: true };
    const saved = await answer<SavedDecisionReasons>(save([late, ...shippedDecisionReasons]));
    expect(saved.reasons[0]).toEqual({ ...late, given: 0 });
    const [event] = await t.rows<{ changes: Record<string, { after: string[] }> }>(
      `SELECT changes FROM app.audit_event
        WHERE action = 'grants.decision_reason_setting.changed' AND tenant_id = $1
        ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      [t.tenantA.id],
    );
    expect(event?.changes['grants.decision_reason_setting.reasons']?.after[0]).toBe('Sent late');

    await answer(save(shippedDecisionReasons));
    const stale = await answer<Problem>(save([late], saved.updatedAt ?? undefined), 409);
    expect(stale).toMatchObject({ type: staleProblem.type });
  });

  it('keeps a reason that a decision gives', async () => {
    const { submissionId } = await oneSubmission();
    await t.recorded(submissionId, { outcome: 'waitlisted', reasons: ['money_ran_out'] });
    const without = shippedDecisionReasons.filter(({ key }) => key !== 'money_ran_out');
    const refused = await save(without);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<Problem>().detail).toBe(
      'Decisions already give “Not enough money in this round”, so it stays on the list. Switch it off to stop offering it.',
    );
  });

  it('is neither read nor changed by a reviewer', async () => {
    for (const path of [LIST, `${LIST}/figures`]) {
      expect((await t.send(t.reviewerA, 'GET', path)).statusCode).toBe(403);
    }
  });
});

describe('the figures', () => {
  it('count each reason by outcome, in one round, and what gives none', async () => {
    const round = await t.reviewRound();
    const roundId = round.open.round.id;
    const ids = [
      await t.submission(round),
      await t.submission(round),
      await t.submission(round),
      await t.submission(round),
    ];
    await t.recorded(ids[0] ?? '', {
      outcome: 'declined',
      reasons: ['need_unclear', 'other'],
      feedback: FEEDBACK,
    });
    await t.recorded(ids[1] ?? '', { outcome: 'waitlisted', reasons: ['need_unclear'] });
    await t.recorded(ids[2] ?? '', { outcome: 'declined' });
    await t.recorded(ids[3] ?? '', accepted(15_000));

    const read = (query: string) =>
      answer<ReasonFigures>(t.send(t.managerA, 'GET', `${LIST}/figures?${query}`));
    const counted = {
      decided: 3,
      withoutReason: 1,
      withFeedback: 1,
      reasons: [
        { key: 'need_unclear', label: 'The need was not clear', declined: 1, waitlisted: 1 },
        { key: 'other', label: 'Something else', declined: 1, waitlisted: 0 },
      ],
    };
    expect(await read(`roundId=${roundId}`)).toEqual(counted);
    const programmeId = round.open.programmeId;
    expect(await read(`programmeId=${programmeId}`)).toEqual(counted);
    expect((await read('')).decided).toBeGreaterThanOrEqual(3);
  });
});
