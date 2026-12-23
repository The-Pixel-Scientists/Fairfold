// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Moves between stages that need sign-off, through the whole API against the
// test database: one member asks, another signs off and the move is made, and
// a move on an application its applicant has withdrawn is offered to nobody
// and refused in words (#441).

import type { SubmissionFlow } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { complete, startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { addActor } from './approvals-support.ts';
import { answer, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ApplicationsApi;
/** Two programme managers with sessions the approval engine's database checks accept. */
let asker: Awaited<ReturnType<typeof anActor>>;
let approver: Awaited<ReturnType<typeof anActor>>;

async function anActor() {
  const actor = await addActor(t.tenantA, ['programme_manager']);
  return { ...actor, membershipId: actor.id, app: 'console' as const };
}

beforeAll(async () => {
  t = await startApplicationsApi('41541');
  asker = await anActor();
  approver = await anActor();
}, 60_000);

afterAll(async () => {
  await t.close();
});

type Action = 'approve' | 'reject' | 'withdraw' | 'complete';

const settle = (submissionId: string, moveId: string, action: Action, member = approver) =>
  t.send(
    member,
    'POST',
    `/console/submissions/${submissionId}/stage-moves/${moveId}/${action}`,
    action === 'reject' ? { reasonCode: 'other' } : undefined,
    'console',
    new Date(),
  );

const flowOf = (submissionId: string, member = approver) =>
  answer<SubmissionFlow>(t.send(member, 'GET', `/console/submissions/${submissionId}/flow`));

/** The applications an approvals list names, for one member. */
const offered = async (view: 'to_decide' | 'mine', member: typeof asker) =>
  (
    await answer<{ requests: { subjectId: string }[] }>(
      t.send(member, 'GET', `/console/approvals?view=${view}`),
    )
  ).requests.map(({ subjectId }) => subjectId);

const stageOf = async (id: string) =>
  (
    await t.rows<{ stage_id: string }>('SELECT stage_id FROM grants.application WHERE id = $1', [
      id,
    ])
  )[0]?.stage_id;

/** A submitted application with a move to the next stage waiting for sign-off. */
async function aWaitingMove() {
  const open = await t.openRound(t.managerA);
  const [intake, review] = await t.stagesOf(open.round.id);
  if (intake === undefined || review === undefined) throw new Error('The round has no stages.');
  await answer(
    t.send(t.managerA, 'PUT', `/console/rounds/${open.round.id}/flow`, {
      flow: {
        open: false,
        arrival: [],
        paths: [{ id: 'to_review', from: intake.id, to: review.id, when: [], signOff: 'always' }],
        actions: [],
        layout: {},
      },
    }),
  );
  const draft = await t.aDraft(t.ann, open.round.id);
  const application = await t.saved(t.ann, draft, complete);
  await answer(t.submit(t.ann, application));
  const { id } = application;
  expect(
    await answer(
      t.send(asker, 'POST', `/console/stages/${review.id}/submissions`, { submissionIds: [id] }),
    ),
  ).toEqual({ moved: 0, waiting: 1 });
  const moveId = (await flowOf(id)).waiting?.id ?? '';
  expect(moveId).not.toBe('');
  return { id, moveId, intake, review };
}

const withdraw = (id: string) => answer(t.send(t.ann, 'POST', t.path(id, '/withdraw')));

describe('a move that needs sign-off', () => {
  it('waits for a second member, who makes it by approving', async () => {
    const { id, moveId, review } = await aWaitingMove();
    expect(await offered('to_decide', approver)).toContain(id);

    const after = await answer<SubmissionFlow>(settle(id, moveId, 'approve'));

    expect(after.waiting).toBeNull();
    expect(await stageOf(id)).toBe(review.id);
    expect(await offered('to_decide', approver)).not.toContain(id);
  });

  it('is offered to nobody once the applicant withdraws, and is refused in words', async () => {
    const { id, moveId, intake } = await aWaitingMove();
    expect(await offered('mine', asker)).toContain(id);
    await withdraw(id);

    expect(await offered('to_decide', approver)).not.toContain(id);
    expect(await offered('mine', asker)).not.toContain(id);
    expect((await flowOf(id)).waiting).toBeNull();

    const refusals = [
      await answer<Problem>(settle(id, moveId, 'approve'), 409),
      await answer<Problem>(settle(id, moveId, 'reject'), 409),
      await answer<Problem>(settle(id, moveId, 'withdraw', asker), 409),
      await answer<Problem>(settle(id, moveId, 'complete', asker), 409),
    ];
    for (const { detail } of refusals) {
      expect(detail).toBe('The applicant withdrew this application, so it can no longer move.');
    }
    expect(await stageOf(id)).toBe(intake.id);
  });
});
