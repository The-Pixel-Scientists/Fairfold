// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a round's scores compare, through the whole API against the test
// database as app_api (ADR 0128, ADR 0129): a rubric that holds still once it
// is used, adjusted scores beside the scores as given, who may choose them
// and what records it, and nothing about others' scores for someone who still
// has a review to submit.

import { randomUUID } from 'node:crypto';

import type {
  DecisionList,
  ReviewerWorkload,
  ScorePatterns,
  ScoreSpread,
  Stage,
  StageList,
  SubmissionScores,
  UsedRubricList,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { startAssessmentApi, type AssessmentApi } from './assessment-api.ts';
import { answer, criterionBody, storedVersions } from './programme-api.ts';
import { events, type Member } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

let t: AssessmentApi;

beforeAll(async () => {
  t = await startAssessmentApi('41087');
}, 60_000);

afterAll(async () => {
  await t.close();
});

type Round = Awaited<ReturnType<typeof t.reviewRound>>;

const patternsUrl = (round: Round) => `/console/rounds/${round.open.round.id}/score-patterns`;
const adjustUrl = (round: Round) => `/console/stages/${round.review.id}/adjusted-scores`;
const rubricUrl = (round: Round) => `/console/stages/${round.review.id}/rubric`;

async function submit(round: Round, id: string, member: Member, need: number, impact: number) {
  const assignment = (await t.assignmentsOf(id)).get(member.membershipId);
  await answer(
    t.send(member, 'POST', `/console/reviews/${assignment}/submit`, {
      scores: [
        { criterionId: round.need.id, score: need, comment: '' },
        { criterionId: round.impact.id, score: impact, comment: '' },
      ],
    }),
  );
}

/** Five applications everybody scored and one that Alan did not. Alan marks a point lower than Edsger. */
async function scoredRound() {
  const round = await t.reviewRound();
  await answer(t.pool(round.open, t.grace, t.alan, t.edsger));
  const ids: string[] = [];
  for (const level of [2, 3, 4, 3, 2]) {
    const id = await t.submission(round);
    await answer(t.assign(round.review.id, [id], t.grace, t.alan, t.edsger));
    await submit(round, id, t.grace, level, level);
    await submit(round, id, t.alan, level - 1, level);
    await submit(round, id, t.edsger, level + 1, level);
    ids.push(id);
  }
  const last = await t.submission(round);
  await answer(t.assign(round.review.id, [last], t.grace, t.edsger));
  await submit(round, last, t.grace, 3, 3);
  await submit(round, last, t.edsger, 4, 3);
  return { round, ids: [...ids, last] };
}

describe('a rubric with a description for each score', () => {
  const words = ['Not shown', 'Weak', '', 'Strong', 'Outstanding'];

  it('keeps the descriptions, shows them to the reviewer, and records them', async () => {
    const round = await t.reviewRound();
    const set = await answer<Stage>(
      t.send(t.managerA, 'PUT', rubricUrl(round), {
        criteria: [
          { ...criterionBody('Need', { weight: 2 }), id: round.need.id, scoreWords: words },
        ],
      }),
    );
    expect(set.criteria[0]?.scoreWords).toEqual(words);
    const history = await storedVersions(t.tenantA, 'grants.round', round.open.round.id);
    expect(history.at(-1)?.diff.changes).toContainEqual({
      path: `stages.${round.review.id}.criteria.${round.need.id}.scoreWords`,
      from: null,
      to: '1: Not shown\n2: Weak\n4: Strong\n5: Outstanding',
    });

    const id = await t.submission(round);
    await answer(t.pool(round.open, t.grace));
    await answer(t.assign(round.review.id, [id], t.grace));
    const assignment = (await t.assignmentsOf(id)).get(t.grace.membershipId) ?? '';
    expect((await t.readReview(t.grace, assignment)).criteria[0]?.scoreWords).toEqual(words);

    // Left out, they stay while the scale does, and go when it changes.
    const kept = await answer<Stage>(
      t.send(t.managerA, 'PUT', rubricUrl(round), {
        criteria: [{ ...criterionBody('Need', { weight: 3 }), id: round.need.id }],
      }),
    );
    expect(kept.criteria[0]?.scoreWords).toEqual(words);
    const rescaled = await answer<Stage>(
      t.send(t.managerA, 'PUT', rubricUrl(round), {
        criteria: [{ ...criterionBody('Need', { weight: 3, scaleMax: 4 }), id: round.need.id }],
      }),
    );
    expect(rescaled.criteria[0]).not.toHaveProperty('scoreWords');
  });

  it('refuses descriptions that do not match the scale', async () => {
    const round = await t.reviewRound();
    const refused = await t.send(t.managerA, 'PUT', rubricUrl(round), {
      criteria: [{ ...criterionBody('Need'), scoreWords: ['Only one'] }],
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain('Describe every score');
  });

  it('holds still from the first score saved, but for its wording and order', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await answer(t.pool(round.open, t.grace));
    await answer(t.assign(round.review.id, [id], t.grace));
    const need = { ...criterionBody('Need', { weight: 2 }), id: round.need.id };
    const impact = { ...criterionBody('Impact', { weight: 1 }), id: round.impact.id };
    const put = (...criteria: object[]) =>
      t.send(t.managerA, 'PUT', rubricUrl(round), { criteria });
    const assignment = (await t.assignmentsOf(id)).get(t.grace.membershipId) ?? '';
    const save = (score: number, rubric: string | undefined) =>
      t.send(t.grace, 'PUT', `/console/reviews/${assignment}/scores`, {
        scores: [{ criterionId: round.need.id, score, comment: '' }],
        rubric,
      });
    const opened = (await t.readReview(t.grace, assignment)).rubric;
    // A review with nothing scored does not hold it, and cannot be scored on what it was.
    await answer(put({ ...need, scoreWords: ['a', 'b', 'c', 'd', 'e'] }, impact));
    const stale = await save(4, opened);
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.body).toContain('The criteria changed after you opened this review');
    await answer(put({ ...need, scoreWords: [] }, impact));

    // One score saved holds it, before anything is submitted.
    await answer(save(4, (await t.readReview(t.grace, assignment)).rubric));
    for (const change of [
      [{ ...need, scoreWords: ['a', 'b', 'c', 'd', 'e'] }, impact],
      [{ ...need, weight: 4 }, impact],
      // Nobody has scored this one yet, but the total would change without it.
      [need],
    ]) {
      const refused = await put(...change);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.body).toContain('Reviewers have started scoring on this rubric');
    }
    // A clearer name does not stop the next save, which would lose what they had typed.
    const read = (await t.readReview(t.grace, assignment)).rubric;
    await answer(put({ ...need, label: 'Needs' }, impact));
    await answer(save(3, read));
    await answer(put(need, impact));

    await submit(round, id, t.grace, 4, 1);
    const scores = () =>
      answer<SubmissionScores>(t.send(t.managerA, 'GET', `/console/submissions/${id}/scores`));
    const before = await scores();
    expect(before.stages[0]?.reviews[0]?.weightedTotal).toBe(3);
    expect(before.stages[0]?.range).toBe(0);

    for (const change of [
      [{ ...need, weight: 4 }, impact],
      [{ ...need, scaleMax: 6 }, impact],
      [{ ...need, scoreWords: ['a', 'b', 'c', 'd', 'e'] }, impact],
      [need, impact, criterionBody('New')],
      [need],
    ]) {
      const refused = await put(...change);
      expect(refused.statusCode, refused.body).toBe(409);
    }
    const reworded = await answer<Stage>(put(impact, { ...need, label: 'Level of need' }));
    expect(reworded.criteria.map(({ label }) => label)).toEqual(['Impact', 'Level of need']);
    expect(reworded.scoredReviews).toBe(1);
    expect((await scores()).stages[0]?.reviews[0]?.weightedTotal).toBe(3);
  });

  it('refuses a submission scored on a rubric that has changed since it was opened', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await answer(t.pool(round.open, t.grace));
    await answer(t.assign(round.review.id, [id], t.grace));
    const assignment = (await t.assignmentsOf(id)).get(t.grace.membershipId) ?? '';
    const send = (rubric: string | undefined) =>
      t.send(t.grace, 'POST', `/console/reviews/${assignment}/submit`, {
        scores: [round.need, round.impact].map((criterion) => ({
          criterionId: criterion.id,
          score: 3,
          comment: '',
        })),
        rubric,
      });
    const opened = (await t.readReview(t.grace, assignment)).rubric;
    await answer(
      t.send(t.managerA, 'PUT', rubricUrl(round), {
        criteria: [
          { ...criterionBody('Need', { weight: 2 }), id: round.need.id, scoreWords: words },
          { ...criterionBody('Impact', { weight: 1 }), id: round.impact.id },
        ],
      }),
    );
    const refused = await send(opened);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.body).toContain('The criteria changed after you opened this review');
    await answer(send((await t.readReview(t.grace, assignment)).rubric));
  });

  it('refuses a save of the rubric from a copy that is out of date', async () => {
    const round = await t.reviewRound();
    const stageNow = async () =>
      (
        await answer<StageList>(
          t.send(t.managerA, 'GET', `/console/rounds/${round.open.round.id}/stages`),
        )
      ).stages.find(({ id }) => id === round.review.id);
    const openedAt = (await stageNow())?.updatedAt ?? '';
    const save = (label: string, at: string) =>
      t.send(
        t.managerA,
        'PUT',
        rubricUrl(round),
        {
          criteria: [
            { ...criterionBody(label, { weight: 2 }), id: round.need.id },
            { ...criterionBody('Impact', { weight: 1 }), id: round.impact.id },
          ],
        },
        'console',
        null,
        randomUUID(),
        { 'opened-at': at },
      );
    const first = await answer<Stage>(save('Level of need', openedAt));
    expect(first.updatedAt).not.toBe(openedAt);
    const refused = await save('Needs', openedAt);
    expect(refused.statusCode, refused.body).toBe(409);
    expect((await stageNow())?.criteria[0]?.label).toBe('Level of need');
    // A page that stays open goes on from its own save.
    expect((await answer<Stage>(save('Needs', first.updatedAt ?? ''))).criteria[0]?.label).toBe(
      'Needs',
    );
  });

  it('tells a reviewer which criteria changed since they scored them (#965)', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await answer(t.pool(round.open, t.grace));
    await answer(t.assign(round.review.id, [id], t.grace));
    const assignment = (await t.assignmentsOf(id)).get(t.grace.membershipId) ?? '';
    const need = { ...criterionBody('Need', { weight: 2 }), id: round.need.id };
    const impact = { ...criterionBody('Impact', { weight: 1 }), id: round.impact.id };
    const scores = (first: number) => [
      { criterionId: round.need.id, score: first, comment: '' },
      { criterionId: round.impact.id, score: 3, comment: '' },
    ];
    const save = (first: number, rubric?: string) =>
      answer<{ rubric: string }>(
        t.send(t.grace, 'PUT', `/console/reviews/${assignment}/scores`, {
          scores: scores(first),
          ...(rubric === undefined ? {} : { rubric }),
        }),
      );
    const opened = await t.readReview(t.grace, assignment);
    expect((await save(4, opened.rubric)).rubric).toBe(opened.rubric);
    // Saving the rubric as it stands changes nothing for them.
    await answer(
      t.send(t.managerA, 'PUT', rubricUrl(round), { criteria: [need, impact], reviewsDueOn: null }),
    );
    expect(await t.readReview(t.grace, assignment)).not.toHaveProperty('changedSince');

    await answer(
      t.send(t.managerA, 'PUT', rubricUrl(round), {
        criteria: [{ ...need, label: 'Risk to the applicant' }, impact],
      }),
    );
    expect((await t.readReview(t.grace, assignment)).changedSince).toEqual([round.need.id]);
    // Saved again with the same score from the page they had open: told there, and still told here.
    expect((await save(4, opened.rubric)).rubric).not.toBe(opened.rubric);
    const now = await t.readReview(t.grace, assignment);
    expect(now.changedSince).toEqual([round.need.id]);
    // Once they give a score under the new words, there is nothing left to check.
    await save(2, now.rubric);
    expect(await t.readReview(t.grace, assignment)).not.toHaveProperty('changedSince');
  });

  it('keeps a stage whose reviewer has scored only part of a draft, and says why (#920)', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await answer(t.pool(round.open, t.grace));
    await answer(t.assign(round.review.id, [id], t.grace));
    const assignment = (await t.assignmentsOf(id)).get(t.grace.membershipId);
    await answer(
      t.send(t.grace, 'PUT', `/console/reviews/${assignment}/scores`, {
        // The first has none, so the database comes to a criterion nobody scored before one they did.
        scores: [{ criterionId: round.impact.id, score: 3, comment: '' }],
      }),
    );
    const url = `/console/rounds/${round.open.round.id}/stages`;
    const { stages } = await answer<StageList>(t.send(t.managerA, 'GET', url));
    const refused = await t.send(t.managerA, 'PUT', url, {
      stages: stages
        .filter((stage) => stage.id !== round.review.id)
        .map((stage) => ({ id: stage.id, name: stage.name })),
    });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.body).toContain('This stage has applications or reviews in it');
  });

  it('waits for a change to the round before it holds the review, so the two never wait for each other', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await answer(t.pool(round.open, t.grace));
    await answer(t.assign(round.review.id, [id], t.grace));
    const assignment = (await t.assignmentsOf(id)).get(t.grace.membershipId);
    const submitted = await asMigratorIn(t.tenantA.id, async (client) => {
      // What removing a stage does: hold the round, then have the database look at its assignments.
      await client.query('SELECT id FROM grants.round WHERE id = $1 FOR UPDATE', [
        round.open.round.id,
      ]);
      const sent = submit(round, id, t.grace, 3, 3);
      await vi.waitFor(
        async () => {
          const { rows } = await client.query(
            'SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY (pg_blocking_pids(pid))',
          );
          expect(rows.length).toBeGreaterThan(0);
        },
        { timeout: 20_000 },
      );
      const { rows } = await client.query(
        'SELECT id FROM grants.assignment WHERE id = $1 FOR KEY SHARE NOWAIT',
        [assignment],
      );
      expect(rows).toHaveLength(1);
      return { sent };
    });
    await submitted.sent;
  });

  it('waits the same way to assign reviewers, before it holds the submissions', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await answer(t.pool(round.open, t.grace));
    const assigned = await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query('SELECT id FROM grants.round WHERE id = $1 FOR UPDATE', [
        round.open.round.id,
      ]);
      const sent = answer(t.assign(round.review.id, [id], t.grace));
      await vi.waitFor(
        async () => {
          const { rows } = await client.query(
            'SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY (pg_blocking_pids(pid))',
          );
          expect(rows.length).toBeGreaterThan(0);
        },
        { timeout: 20_000 },
      );
      // The database looks at a stage's submissions when the stage is removed.
      const { rows } = await client.query(
        'SELECT id FROM grants.application WHERE id = $1 FOR KEY SHARE NOWAIT',
        [id],
      );
      expect(rows).toHaveLength(1);
      return { sent };
    });
    await assigned.sent;
  });

  it('can be started from any other rubric of the funder, and nobody else’s', async () => {
    const round = await t.reviewRound();
    const { rubrics } = await answer<UsedRubricList>(t.send(t.managerA, 'GET', '/console/rubrics'));
    const mine = rubrics.find(({ stage }) => stage.id === round.review.id);
    expect(mine).toMatchObject({
      round: { id: round.open.round.id },
      programme: { id: round.open.programmeId },
      criteria: [{ label: 'Need' }, { label: 'Impact' }],
      questions: [],
    });
    const theirs = await answer<UsedRubricList>(t.send(t.managerB, 'GET', '/console/rubrics'));
    expect(theirs.rubrics.some(({ stage }) => stage.id === round.review.id)).toBe(false);
    expect((await t.send(t.grace, 'GET', '/console/rubrics')).statusCode).toBe(403);
  });
});

describe('score patterns and adjusted scores', () => {
  it('gives each total as given and adjusted, changes the decisions page only when chosen, and records it', async () => {
    const { round, ids } = await scoredRound();
    const read = () => answer<ScorePatterns>(t.send(t.managerA, 'GET', patternsUrl(round)));
    const {
      stages: [stage],
    } = await read();
    expect(stage).toMatchObject({
      stage: { id: round.review.id },
      adjusting: false,
      enough: true,
      tooMany: false,
      needs: { reviewers: 3, shared: 5, most: 150 },
      groups: 1,
      sameForAll: false,
      scale: { min: 1, max: 5 },
    });
    // Need counts twice, so a point on it moves a total by two thirds.
    const of = (member: Member) =>
      stage?.reviewers.find(({ reviewer }) => reviewer.membershipId === member.membershipId);
    expect(of(t.alan)).toMatchObject({ reviews: 5, shared: 5, difference: -1 });
    expect(of(t.alan)?.adjustment).toBeGreaterThan(0.6);
    expect(of(t.edsger)?.adjustment).toBeLessThan(-0.6);

    const at = (id: string | undefined) =>
      stage?.applications.find(({ submissionId }) => submissionId === id);
    expect(at(ids[1])).toMatchObject({
      assigned: 3,
      submitted: 3,
      waitingFor: [],
      mean: 3,
      place: 3,
      criteria: [
        { criterionId: round.need.id, mean: 3, lowest: 2, highest: 4 },
        { criterionId: round.impact.id, mean: 3, lowest: 3, highest: 3 },
      ],
    });
    for (const review of at(ids[1])?.reviews ?? []) {
      const adjustment =
        stage?.reviewers.find(({ reviewer }) => reviewer.membershipId === review.membershipId)
          ?.adjustment ?? 0;
      expect(review.adjusted).toBeCloseTo(review.total + adjustment, 10);
    }
    // The one the harsh reviewer missed read half as high again as it should have.
    const last = at(ids[5]);
    expect(last?.mean).toBe(3.33);
    expect(last?.adjustedMean).toBeCloseTo(3, 1);

    const decisions = () =>
      answer<DecisionList>(
        t.send(t.managerA, 'GET', `/console/rounds/${round.open.round.id}/decisions`),
      );
    const off = await decisions();
    expect(off).not.toHaveProperty('adjustedScores');
    expect(off.submissions[0]).not.toHaveProperty('adjustedScore');

    expect(await answer(t.send(t.managerA, 'PUT', adjustUrl(round), { on: true }))).toMatchObject({
      on: true,
    });
    // Asked for twice, recorded once.
    await answer(t.send(t.managerA, 'PUT', adjustUrl(round), { on: true }));
    expect((await read()).stages[0]?.adjusting).toBe(true);
    const on = await decisions();
    expect(on.adjustedScores).toBe('in_use');
    const row = on.submissions.find(({ submissionId }) => submissionId === ids[5]);
    expect(row).toMatchObject({ meanScore: 3.33, adjustedScore: last?.adjustedMean });
    const order = on.submissions.map(({ adjustedScore }) => adjustedScore ?? 0);
    expect(order).toEqual([...order].sort((a, b) => b - a));

    await answer(t.send(t.managerA, 'PUT', adjustUrl(round), { on: false }));
    expect(await decisions()).toEqual(off);
    const audit = (await events(t.tenantA, 'grants.stage.adjusted_scores_changed')).filter(
      (event) => event.entity_id === round.review.id,
    );
    expect(audit.map(({ actor_id, changes }) => [actor_id, changes])).toEqual([
      [t.managerA.membershipId, { 'grants.stage.adjust_scores': { before: false, after: true } }],
      [t.managerA.membershipId, { 'grants.stage.adjust_scores': { before: true, after: false } }],
    ]);
    const history = await storedVersions(t.tenantA, 'grants.round', round.open.round.id);
    expect(history.at(-1)?.diff.changes).toEqual([
      { path: `stages.${round.review.id}.adjustScores`, from: true, to: null },
    ]);
  });

  it('says so when there are too few scores, on and off', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await answer(t.pool(round.open, t.grace, t.alan));
    await answer(t.assign(round.review.id, [id], t.grace, t.alan));
    await submit(round, id, t.grace, 2, 2);
    await submit(round, id, t.alan, 4, 4);
    await answer(t.send(t.managerA, 'PUT', adjustUrl(round), { on: true }));
    const { stages } = await answer<ScorePatterns>(t.send(t.managerA, 'GET', patternsUrl(round)));
    expect(stages[0]).toMatchObject({
      adjusting: true,
      enough: false,
      applications: [{ mean: 3, adjustedMean: null }],
    });
    expect(stages[0]?.reviewers.map(({ adjustment }) => adjustment)).toEqual([null, null]);
    const list = await answer<DecisionList>(
      t.send(t.managerA, 'GET', `/console/rounds/${round.open.round.id}/decisions`),
    );
    expect(list.adjustedScores).toBe('too_few');
    expect(list.submissions[0]?.meanScore).toBe(3);
  });

  it('keeps others’ scores from somebody who has still to review the application', async () => {
    const round = await t.reviewRound();
    const [mine, theirs] = [await t.submission(round), await t.submission(round)];
    await answer(t.pool(round.open, t.grace));
    await answer(t.assign(round.review.id, [mine, theirs], t.grace));
    await submit(round, mine, t.grace, 5, 5);
    await submit(round, theirs, t.grace, 4, 4);
    await answer(t.pool(round.open, t.alan));
    await answer(t.assign(round.review.id, [theirs], t.alan));
    await submit(round, theirs, t.alan, 4, 4);
    // The manager is also a reviewer of the first, and has not submitted.
    const { rows } = await asMigratorIn(t.tenantA.id, async (client) => {
      const values = [t.tenantA.id, round.open.round.id, t.managerA.membershipId];
      await client.query(
        'INSERT INTO grants.reviewer (tenant_id, round_id, membership_id, added_by) VALUES ($1, $2, $3, $3)',
        values,
      );
      return client.query<{ id: string }>(
        'INSERT INTO grants.assignment (tenant_id, round_id, reviewer_membership_id, application_id, stage_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [...values, mine, round.review.id],
      );
    });

    const stageNow = async () =>
      (await answer<ScorePatterns>(t.send(t.managerA, 'GET', patternsUrl(round)))).stages[0];
    const pages = async () => ({
      patterns: (await stageNow())?.applications,
      reviewers: (await stageNow())?.reviewers,
      spread: (
        await answer<ScoreSpread>(
          t.send(t.managerA, 'GET', `/console/rounds/${round.open.round.id}/score-spread`),
        )
      ).submissions,
      scores: await answer<SubmissionScores>(
        t.send(t.managerA, 'GET', `/console/submissions/${mine}/scores`),
      ),
      decisions: (
        await answer<DecisionList>(
          t.send(t.managerA, 'GET', `/console/rounds/${round.open.round.id}/decisions`),
        )
      ).submissions,
    });
    const about = <T extends { submissionId: string }>(
      list: readonly T[] | undefined,
      id: string,
    ) => list?.find(({ submissionId }) => submissionId === id);
    const hidden = await pages();
    expect(about(hidden.patterns, mine)).toMatchObject({
      withheld: 'own_review',
      submitted: 1,
      assigned: 2,
      criteria: [],
      reviews: [],
      mean: null,
      adjustedMean: null,
    });
    // Every figure about a reviewer is worked out without the hidden scores.
    expect(hidden.reviewers).toMatchObject([
      { reviews: 1, shared: 1, difference: 0 },
      { reviews: 1, shared: 1, difference: 0 },
    ]);
    expect(about(hidden.spread, mine)).toMatchObject({
      withheld: 'own_review',
      totals: [],
      mean: null,
    });
    expect(hidden.scores).toEqual({
      withheld: [{ stageId: round.review.id, because: 'own_review' }],
      stages: [],
    });
    expect(about(hidden.decisions, mine)).toMatchObject({
      withheld: 'own_review',
      meanScore: null,
    });
    // The other application is not theirs to review.
    expect(about(hidden.patterns, theirs)).toMatchObject({ mean: 4, place: 1 });
    expect(about(hidden.patterns, theirs)).not.toHaveProperty('withheld');
    expect(about(hidden.decisions, theirs)).toMatchObject({ meanScore: 4 });

    await asMigratorIn(t.tenantA.id, (client) =>
      client.query("UPDATE grants.assignment SET status = 'submitted' WHERE id = $1", [
        rows[0]?.id,
      ]),
    );
    const shown = await pages();
    expect(about(shown.patterns, mine)).toMatchObject({ mean: 5, place: 1 });
    expect(about(shown.patterns, mine)).not.toHaveProperty('withheld');
    expect(shown.scores.stages[0]?.reviews.length).toBeGreaterThan(0);
  });

  /** Puts the manager in the round's pool and assigns them the submission at a stage, as a colleague would. */
  const reviewedByManager = (round: Round, submissionId: string, status = 'assigned') =>
    asMigratorIn(t.tenantA.id, async (client) => {
      const values = [t.tenantA.id, round.open.round.id, t.managerA.membershipId];
      await client.query(
        'INSERT INTO grants.reviewer (tenant_id, round_id, membership_id, added_by) VALUES ($1, $2, $3, $3) ON CONFLICT DO NOTHING',
        values,
      );
      const { rows } = await client.query<{ id: string }>(
        'INSERT INTO grants.assignment (tenant_id, round_id, reviewer_membership_id, application_id, stage_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [...values, submissionId, round.review.id],
      );
      const id = rows[0]?.id ?? '';
      if (status !== 'assigned') {
        await client.query('UPDATE grants.assignment SET status = $2 WHERE id = $1', [id, status]);
      }
      return id;
    });

  it('keeps an application set aside for a conflict hidden on every page, and out of every sum', async () => {
    const { round, ids } = await scoredRound();
    const [first = ''] = ids;
    await answer(t.send(t.managerA, 'PUT', adjustUrl(round), { on: true }));
    await reviewedByManager(round, first, 'conflicted');

    const {
      stages: [stage],
    } = await answer<ScorePatterns>(t.send(t.managerA, 'GET', patternsUrl(round)));
    const row = stage?.applications.find(({ submissionId }) => submissionId === first);
    expect(row).toMatchObject({
      withheld: 'conflict',
      submitted: 3,
      criteria: [],
      reviews: [],
      mean: null,
      adjustedMean: null,
      place: null,
      adjustedPlace: null,
    });
    // Alan has four shared reviews left that the manager can see, which is too few.
    expect(stage?.enough).toBe(false);
    expect(
      stage?.reviewers.find(({ reviewer }) => reviewer.membershipId === t.alan.membershipId),
    ).toMatchObject({ reviews: 4, shared: 4 });

    const spread = await answer<ScoreSpread>(
      t.send(t.managerA, 'GET', `/console/rounds/${round.open.round.id}/score-spread`),
    );
    expect(spread.submissions.find(({ submissionId }) => submissionId === first)).toMatchObject({
      withheld: 'conflict',
      totals: [],
      mean: null,
    });
    expect(await answer(t.send(t.managerA, 'GET', `/console/submissions/${first}/scores`))).toEqual(
      { withheld: [{ stageId: round.review.id, because: 'conflict' }], stages: [] },
    );
    const decisions = await answer<DecisionList>(
      t.send(t.managerA, 'GET', `/console/rounds/${round.open.round.id}/decisions`),
    );
    expect(decisions.submissions.find(({ submissionId }) => submissionId === first)).toMatchObject({
      withheld: 'conflict',
      meanScore: null,
    });

    const workload = await answer<ReviewerWorkload>(
      t.send(t.managerA, 'GET', `/console/reviewer-workload?programmeId=${round.open.programmeId}`),
    );
    expect(workload.leftOut).toBe(1);
    expect(
      workload.reviewers.find(({ reviewer }) => reviewer.membershipId === t.alan.membershipId),
    ).toMatchObject({ submitted: 5, compared: 4 });
  });

  it('lists decisions in one order for everybody, but for a score hidden from its reader', async () => {
    const { round, ids } = await scoredRound();
    const [first = ''] = ids;
    await answer(t.send(t.managerA, 'PUT', adjustUrl(round), { on: true }));
    const decisions = () =>
      answer<DecisionList>(
        t.send(t.managerA, 'GET', `/console/rounds/${round.open.round.id}/decisions`),
      );
    const others = ({ submissions }: DecisionList) =>
      submissions
        .filter(({ submissionId }) => submissionId !== first)
        .map(({ submissionId, meanScore, adjustedScore }) => [
          submissionId,
          meanScore,
          adjustedScore,
        ]);
    const before = await decisions();
    expect(before.adjustedScores).toBe('in_use');
    await reviewedByManager(round, first, 'conflicted');
    const after = await decisions();
    expect(after.adjustedScores).toBe('in_use');
    expect(others(after)).toEqual(others(before));
    expect(after.submissions.at(-1)).toMatchObject({
      submissionId: first,
      withheld: 'conflict',
      meanScore: null,
      adjustedScore: null,
    });
  });

  it('does not let somebody take themselves off a review that others have already scored', async () => {
    const round = await t.reviewRound();
    const [scored, untouched] = [await t.submission(round), await t.submission(round)];
    await answer(t.pool(round.open, t.grace));
    await answer(t.assign(round.review.id, [scored], t.grace));
    await submit(round, scored, t.grace, 4, 4);
    const remove = (id: string) => t.send(t.managerA, 'DELETE', `/console/assignments/${id}`);
    const refused = await remove(await reviewedByManager(round, scored));
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.body).toContain('you would see their scores');
    expect((await remove(await reviewedByManager(round, untouched))).statusCode).toBe(204);
  });

  it('is for programme managers of the funder alone', async () => {
    const round = await t.reviewRound();
    for (const [method, url, body] of [
      ['GET', patternsUrl(round), undefined],
      ['PUT', adjustUrl(round), { on: true }],
    ] as const) {
      expect((await t.send(t.grace, method, url, body)).statusCode).toBe(403);
      expect((await t.send(undefined, method, url, body)).statusCode).toBe(401);
      expectLooksMissing(
        await t.send(t.managerB, method, url, body),
        await t.send(
          t.managerB,
          method,
          url.replace(round.open.round.id, randomUUID()).replace(round.review.id, randomUUID()),
          body,
        ),
      );
    }
    const [intake] = await t.stagesOf(round.open.round.id);
    const refused = await t.send(
      t.managerA,
      'PUT',
      `/console/stages/${intake?.id}/adjusted-scores`,
      { on: true },
    );
    expect(refused.statusCode).toBe(409);
  });
});
