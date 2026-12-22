// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A reviewer's declared interest in an applicant, checked when reviewers are
// chosen (#394, ADR 0069), through the whole API as app_api: a warning the
// person choosing must accept, or a stop where the organisation's rule says
// so; never chosen automatically; and nothing checked where Governance is off.

import { registerDefaults } from '@pixel-scientists/governance/contracts';
import type { Assigned, ReviewerPool } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { interestRow } from '../../../packages/db/test/governance/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { startAssessmentApi, type AssessmentApi } from './assessment-api.ts';
import { switchModule } from './modules-on.ts';
import { answer, rowsOf, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 60_000 });

let t: AssessmentApi;

beforeAll(async () => {
  t = await startAssessmentApi('41432');
  await switchModule(t.tenantA, 'governance');
}, 60_000);

afterAll(async () => {
  await t.close();
});

/** A round with Grace and Alan in its pool, and a submission Grace has an interest in. */
async function interested(change: object = {}) {
  const round = await t.reviewRound();
  const submissionId = await t.submission(round);
  await answer<ReviewerPool>(t.pool(round.open, t.grace, t.alan));
  const [application] = await rowsOf<{ organisation_id: string }>(
    t.tenantA,
    'SELECT organisation_id FROM grants.application WHERE id = $1',
    [submissionId],
  );
  const [person] = await rowsOf<{ id: string }>(
    t.tenantA,
    'SELECT id FROM party.person WHERE user_id = $1',
    [t.grace.userId],
  );
  await asMigratorIn(t.tenantA.id, (client) =>
    insertRow(
      client,
      'governance.declared_interest',
      interestRow(t.tenantA, t.adminA.membershipId, person?.id ?? '', {
        organisation_id: application?.organisation_id,
        declared_on: '2026-01-01',
        ...change,
      }),
    ),
  );
  return { round, submissionId };
}

const assign = (stageId: string, submissionId: string, change: object = {}) =>
  t.send(t.managerA, 'POST', `/console/stages/${stageId}/assignments`, {
    submissionIds: [submissionId],
    membershipIds: [t.grace.membershipId, t.alan.membershipId],
    ...change,
  });

const rule = (reviewConflictRule: 'warn' | 'stop') =>
  answer(
    t.send(t.adminA, 'PUT', '/console/governance-settings', {
      ...registerDefaults,
      reviewConflictRule,
    }),
  );

describe('a declared interest', () => {
  it('is put to whoever assigns by hand, who may go on', async () => {
    const { round, submissionId } = await interested();
    const warned = await answer<Problem>(assign(round.review.id, submissionId), 409);
    expect(warned.errors?.map(({ field }) => field)).toEqual([
      'body.interestsConfirmed',
      'body.membershipIds.0',
    ]);
    // The warning says that there is an interest, never what it is.
    expect(JSON.stringify(warned)).not.toContain('Synthetic');
    expect((await t.assignmentsOf(submissionId)).size).toBe(0);
    await answer<Assigned>(assign(round.review.id, submissionId, { interestsConfirmed: true }));
    expect((await t.assignmentsOf(submissionId)).size).toBe(2);
  });

  it('stops the choice where the organisation says so, even if confirmed', async () => {
    const { round, submissionId } = await interested();
    await rule('stop');
    const stopped = await answer<Problem>(
      assign(round.review.id, submissionId, { interestsConfirmed: true }),
      409,
    );
    expect(stopped.errors?.map(({ field }) => field)).toEqual(['body.membershipIds.0']);
    await rule('warn');
  });

  it('that has ended, or while Governance is off, stops nobody', async () => {
    const ended = await interested({ ended_on: '2026-02-01' });
    await answer<Assigned>(assign(ended.round.review.id, ended.submissionId));

    const open = await interested();
    await switchModule(t.tenantA, 'governance', false);
    await answer<Assigned>(assign(open.round.review.id, open.submissionId));
    await switchModule(t.tenantA, 'governance');
  });

  it('is never overlooked by automatic assignment', async () => {
    const { round, submissionId } = await interested();
    await t.send(t.managerA, 'POST', `/console/stages/${round.review.id}/assignments/automatic`, {
      submissionIds: [submissionId],
      reviewersPerSubmission: 1,
    });
    expect([...(await t.assignmentsOf(submissionId)).keys()]).toEqual([t.alan.membershipId]);
  });
});
