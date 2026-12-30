// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reports on scores, through the whole API against the test database as
// app_api: the figures each reader gets from one saved report (ADR 0129).

import { randomUUID } from 'node:crypto';

import type { ReportResult } from '@pixel-scientists/insight/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { startAssessmentApi, type AssessmentApi } from './assessment-api.ts';
import { switchModule } from './modules-on.ts';
import { answer } from './programme-api.ts';
import { addMember, type Member } from './settings-api.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const [average, sum, highest, many] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

let t: AssessmentApi;
let analyst: Member;
let colleague: Member;

beforeAll(async () => {
  t = await startAssessmentApi('41093');
  await switchModule(t.tenantA, 'insight');
  analyst = await addMember(t.tenantA, 'console', 'analyst');
  colleague = await addMember(t.tenantA, 'console', 'programme_manager');
}, 60_000);

afterAll(async () => {
  await t.close();
});

type Round = Awaited<ReturnType<typeof t.reviewRound>>;

async function submit(round: Round, id: string, member: Member, score: number) {
  const assignment = (await t.assignmentsOf(id)).get(member.membershipId);
  await answer(
    t.send(member, 'POST', `/console/reviews/${assignment}/submit`, {
      scores: [round.need, round.impact].map((criterion) => ({
        criterionId: criterion.id,
        score,
        comment: '',
      })),
    }),
  );
}

/** Three applications: two scored 2 and 4, and one scored 5 by one reviewer. */
async function scored() {
  const round = await t.reviewRound();
  await answer(t.pool(round.open, t.grace, t.alan));
  const [first, second, third] = [
    await t.submission(round),
    await t.submission(round),
    await t.submission(round),
  ];
  await answer(t.assign(round.review.id, [first, second], t.grace, t.alan));
  await answer(t.assign(round.review.id, [third], t.grace));
  for (const id of [first, second]) {
    await submit(round, id, t.grace, 2);
    await submit(round, id, t.alan, 4);
  }
  await submit(round, third, t.grace, 5);
  return { round, first, second, third };
}

/** Puts the manager on an application's reviewers, as a colleague would. */
const managerReviews = (round: Round, submissionId: string, status = 'assigned') =>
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
    if (status !== 'assigned') await setStatus(id, status);
    return id;
  });

const setStatus = (assignmentId: string, status: string) =>
  asMigratorIn(t.tenantA.id, (client) =>
    client.query('UPDATE grants.assignment SET status = $2 WHERE id = $1', [assignmentId, status]),
  );

/** A report the analyst saves over one round's scores. */
async function saved(round: Round, change: { groupBy?: string; where?: [string, unknown] } = {}) {
  const filter = (field: string, value: unknown) => ({
    [randomUUID()]: { field, operator: 'eq', value },
  });
  const { id } = await answer<{ id: string }>(
    t.send(analyst, 'POST', '/console/reports', {
      kind: 'warehouse',
      name: `Scores ${randomUUID()}`,
      description: null,
      source: 'grants_score',
      measures: {
        [average]: 'average.score',
        [sum]: 'sum.score',
        [highest]: 'max.score',
        [many]: 'count',
      },
      groupBy: change.groupBy === undefined ? {} : { [randomUUID()]: change.groupBy },
      filters: {
        ...filter('round_id', round.open.round.id),
        ...(change.where && filter(...change.where)),
      },
    }),
    201,
  );
  return id;
}

async function run(id: string, member: Member = t.managerA) {
  const result = await answer<ReportResult>(t.send(member, 'POST', `/console/reports/${id}/runs`));
  // Figures by what they measure, after any group.
  const at = (item: string) => result.columns.findIndex(({ itemId }) => itemId === item);
  return {
    leftOut: result.leftOut ?? false,
    rows: result.rows.map((row) => ({
      ...(result.columns[0]?.role === 'group' && { group: row[0] }),
      average: row[at(average)],
      sum: row[at(sum)],
      highest: row[at(highest)],
      many: row[at(many)],
    })),
  };
}

describe('a report on scores', () => {
  it('counts the scores its reader can see, however long ago it was saved', async () => {
    const { round, first, second, third } = await scored();
    const total = await saved(round);
    const byApplication = await saved(round, { groupBy: 'application_id' });
    const byReview = await saved(round, { groupBy: 'assignment_id' });
    const everything = { average: 3.4, sum: 34, highest: 5, many: 10 };
    expect(await run(total)).toMatchObject({ rows: [everything] });
    expect((await run(byReview)).rows).toHaveLength(5);

    const assignment = await managerReviews(round, third);
    const without = { average: 3, sum: 24, highest: 4, many: 8 };
    expect(await run(total)).toEqual({ leftOut: true, rows: [without] });
    expect((await run(byApplication)).rows.map(({ group }) => group).sort()).toEqual(
      [first, second].sort(),
    );
    expect((await run(byReview)).rows).toHaveLength(4);
    // A colleague with nothing to review gets every score from the same report.
    expect(await run(total, colleague)).toEqual({ leftOut: false, rows: [everything] });

    await setStatus(assignment, 'submitted');
    expect(await run(total)).toMatchObject({ rows: [everything] });
  });

  it('keeps out an application its reader declared a conflict of interest on', async () => {
    const { round, third } = await scored();
    const total = await saved(round);
    await managerReviews(round, third, 'conflicted');
    expect(await run(total)).toEqual({
      leftOut: true,
      rows: [{ average: 3, sum: 24, highest: 4, many: 8 }],
    });
  });

  it('says the same whatever its filters', async () => {
    const { round, third } = await scored();
    await managerReviews(round, third);
    const nothing = { leftOut: true, rows: [{ average: null, sum: null, highest: null, many: 0 }] };
    const about = await saved(round, { where: ['application_id', third] });
    expect(await run(about)).toEqual(nothing);
    for (const score of [5, 1]) {
      expect(await run(await saved(round, { where: ['score', score] }))).toEqual(nothing);
    }
  });

  it('runs for those whose role opens the scores in Grants', async () => {
    const { round } = await scored();
    const total = await saved(round);
    const refused = await t.send(analyst, 'POST', `/console/reports/${total}/runs`);
    expect(refused.statusCode).toBe(409);
    expect(refused.body).toContain('Your role does not open the records this report reads.');
  });

  it('says nothing of it in a report on another table', async () => {
    const { id } = await answer<{ id: string }>(
      t.send(analyst, 'POST', '/console/reports', {
        kind: 'warehouse',
        name: `Applications ${randomUUID()}`,
        description: null,
        source: 'grants_application',
        measures: { [many]: 'count' },
        groupBy: {},
        filters: {},
      }),
      201,
    );
    const result = await answer<ReportResult>(
      t.send(t.managerA, 'POST', `/console/reports/${id}/runs`),
    );
    expect(result).not.toHaveProperty('leftOut');
  });
});
