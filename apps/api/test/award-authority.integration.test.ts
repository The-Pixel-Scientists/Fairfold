// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Award decisions under the organisation's delegated authority (#334,
// migration 0387), through the whole API against the test database, as
// app_api, with Governance's own rules: an award its recorder holds the
// authority for alone, one that asks for approval and only a holder
// approves, one a board decides that names the board's decision, one no
// rule covers, and a change that sends an award back for approval.

import {
  awardMessages,
  type Award,
  type DecisionList,
  type ReleaseResult,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addOrganisation } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { addActor } from './approvals-support.ts';
import { accepted, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { switchModule } from './modules-on.ts';
import { answer, type Problem } from './programme-api.ts';
import type { Member } from './settings-api.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;
/** A programme manager outside the awards panel, who records the awards. */
let recorder: Member;
/** A programme manager on the awards panel. */
let panel: Member;
/** A programme manager on the panel too, to change an award someone else asked about. */
let other: Member;
let committee: string;
let trustees: string;

type Authority = NonNullable<DecisionList['submissions'][number]['authority']>;

/** A programme manager of tenant A with a session the database knows. */
async function signedIn(roles: readonly string[] = ['programme_manager']): Promise<Member> {
  const actor = await addActor(t.tenantA, roles);
  return {
    userId: actor.userId,
    membershipId: actor.id,
    tenant: t.tenantA,
    app: 'console' as const,
    token: actor.token,
  } as Member;
}

const asMigrator = <T>(
  work: (client: Parameters<Parameters<typeof asMigratorIn>[1]>[0]) => Promise<T>,
): Promise<T> => asMigratorIn(t.tenantA.id, work);

async function aBoard(name: string): Promise<string> {
  return asMigrator((client) =>
    insertRow(client, 'governance.board', {
      tenant_id: t.tenantA.id,
      name,
      created_by: t.managerA.membershipId,
      updated_by: t.managerA.membershipId,
    }),
  );
}

async function aBoardDecision(
  boardId: string,
  title: string,
  decidedOn = '2026-12-01',
  more: Record<string, unknown> = {},
): Promise<string> {
  return asMigrator((client) =>
    insertRow(client, 'governance.decision_record', {
      tenant_id: t.tenantA.id,
      board_id: boardId,
      title,
      outcome: 'Approved',
      decided_on: decidedOn,
      created_by: t.managerA.membershipId,
      updated_by: t.managerA.membershipId,
      ...more,
    }),
  );
}

async function aRule(rule: Record<string, unknown>) {
  await asMigrator((client) =>
    insertRow(client, 'governance.delegation_rule', {
      tenant_id: t.tenantA.id,
      action: 'award',
      created_by: t.managerA.membershipId,
      updated_by: t.managerA.membershipId,
      ...rule,
    }),
  );
}

beforeAll(async () => {
  t = await startDecisionsApi('41497');
  await switchModule(t.tenantA, 'governance');
  recorder = await signedIn();
  panel = await signedIn();
  other = await signedIn();
  const team = await asMigrator(async (client) => {
    const id = await insertRow(client, 'app.team', {
      tenant_id: t.tenantA.id,
      name: 'Awards panel',
      created_by: t.managerA.membershipId,
      updated_by: t.managerA.membershipId,
    });
    for (const member of [panel, other]) {
      await insertRow(client, 'app.team_member', {
        tenant_id: t.tenantA.id,
        team_id: id,
        membership_id: member.membershipId,
        created_by: t.managerA.membershipId,
        updated_by: t.managerA.membershipId,
      });
    }
    return id;
  });
  committee = await aBoard('Grants committee');
  trustees = await aBoard('Trustees');
  await aRule({
    duty: 'Up to £5,000',
    ceiling_minor: 5_000_00,
    approvers: 1,
    holder_kind: 'role',
    holder_role: 'programme_manager',
  });
  await aRule({
    duty: 'Up to £10,000',
    ceiling_minor: 10_000_00,
    approvers: 1,
    holder_kind: 'team',
    holder_team_id: team,
  });
  await aRule({
    duty: 'Up to £15,000',
    ceiling_minor: 15_000_00,
    approvers: 2,
    holder_kind: 'board',
    holder_board_id: committee,
  });
}, 60_000);

afterAll(async () => {
  await t.close();
});

async function aRound() {
  const round = await t.reviewRound();
  return { roundId: round.open.round.id, a: await t.submission(round) };
}

const authorityOf = async (roundId: string, submissionId: string, member = recorder) =>
  (await t.list(roundId, member)).submissions.find((row) => row.submissionId === submissionId)
    ?.authority ?? null;

const approve = (member: Member, requestId: string) =>
  t.send(
    member,
    'POST',
    `/console/approvals/${requestId}/approve`,
    undefined,
    'console',
    new Date(),
  );

const chosen = (submissionId: string) => ({ release: 'chosen', submissionIds: [submissionId] });

describe('an award under delegated authority', () => {
  it('needs nothing more where its recorder holds the authority alone', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(4_000), recorder));

    expect(await authorityOf(roundId, a)).toMatchObject({
      state: 'own',
      ready: true,
      requestId: null,
      approvers: 1,
      // The panel's rule covers the amount too, with no more approvers.
      holders: ['Programme manager', 'Awards panel'],
    });
    const released = await answer<ReleaseResult>(t.release(roundId, chosen(a), recorder));
    expect(released.released).toBe(1);
  });

  it('asks for approval, which only a holder other than the recorder gives, before release', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(8_000), recorder));
    const waiting = (await authorityOf(roundId, a)) as Authority;
    expect(waiting).toMatchObject({
      state: 'waiting',
      ready: false,
      approvers: 1,
      holders: ['Awards panel'],
    });
    const requestId = waiting.requestId ?? '';

    const early = await t.release(roundId, chosen(a), recorder);
    expect(early.statusCode).toBe(409);
    expect(early.json<Problem>().errors?.[0]?.message).toMatch(/waiting for approval/);

    // Neither the recorder, who asked, nor a member outside the panel decides it.
    expect((await approve(recorder, requestId)).statusCode).toBe(403);
    expect((await approve(t.managerA, requestId)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await approve(panel, requestId)).statusCode).toBe(201);

    expect(await authorityOf(roundId, a)).toMatchObject({ state: 'approved', ready: true });
    const released = await answer<ReleaseResult>(t.release(roundId, chosen(a), recorder));
    expect(released.released).toBe(1);
    const [row] = await t.rows<{ approval_request_id: string }>(
      'SELECT approval_request_id FROM grants.decision WHERE application_id = $1',
      [a],
    );
    expect(row?.approval_request_id).toBe(requestId);
  });

  it('is approved again once it changes, and a change by another member waits its turn', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(8_000), recorder));
    const first = ((await authorityOf(roundId, a)) as Authority).requestId ?? '';

    // Someone else may not change it while it waits on the recorder's request.
    const blocked = await t.record(a, accepted(9_000), other);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json<Problem>().detail).toMatch(/Someone else asked for approval/);

    // The recorder's own change withdraws their request and asks again.
    await answer(t.record(a, accepted(9_000), recorder));
    const again = (await authorityOf(roundId, a)) as Authority;
    expect(again).toMatchObject({ state: 'waiting' });
    expect(again.requestId).not.toBe(first);
    const [closed] = await t.rows<{ status: string }>(
      'SELECT status FROM app.approval_request WHERE id = $1',
      [first],
    );
    expect(closed?.status).toBe('withdrawn');

    // Approved, then changed: the approval goes, so a new one is needed.
    expect((await approve(panel, again.requestId ?? '')).statusCode).toBe(201);
    await answer(t.record(a, accepted(9_500), recorder));
    expect(await authorityOf(roundId, a)).toMatchObject({ state: 'waiting', ready: false });

    // Declined, it needs nothing.
    await answer(t.record(a, { outcome: 'declined' }, recorder));
    expect(await authorityOf(roundId, a)).toBeNull();
    const [declined] = await t.rows<{ approval_request_id: string | null }>(
      'SELECT approval_request_id FROM grants.decision WHERE application_id = $1',
      [a],
    );
    expect(declined?.approval_request_id).toBeNull();
  });

  it('is offered to nobody once the applicant withdraws', async () => {
    const { roundId, a } = await aRound();
    const settled = await aRound();
    for (const { a: id } of [{ a }, settled]) await answer(t.record(id, accepted(8_000), recorder));
    const requestId = ((await authorityOf(roundId, a)) as Authority).requestId ?? '';
    const decided = ((await authorityOf(settled.roundId, settled.a)) as Authority).requestId ?? '';
    expect((await approve(panel, decided)).statusCode).toBe(201);
    const offered = async (view: string, member: Member) =>
      (
        await answer<{ requests: { subjectId: string }[] }>(
          t.send(member, 'GET', `/console/approvals?view=${view}`),
        )
      ).requests.map(({ subjectId }) => subjectId);
    expect(await offered('to_decide', panel)).toContain(a);

    for (const id of [a, settled.a]) {
      await answer(t.send(t.ann, 'POST', t.path(id, '/withdraw')));
    }

    expect(await offered('to_decide', panel)).not.toContain(a);
    expect(await offered('mine', recorder)).not.toContain(a);
    expect((await approve(panel, requestId)).statusCode).toBe(404);
    // One already approved stays on the record.
    const kept = await t.send(panel, 'GET', `/console/approvals/${decided}`);
    expect(kept.statusCode).toBe(200);
  });

  it('is offered to nobody once a board’s decision is named on it', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(8_000), recorder));
    const requestId = ((await authorityOf(roundId, a)) as Authority).requestId ?? '';
    const named = await aBoardDecision(committee, 'Awards moved to the committee');
    // As if the authority for this amount had passed to the board while the request waited.
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query('UPDATE grants.decision SET board_decision_id = $1 WHERE application_id = $2', [
        named,
        a,
      ]),
    );
    const { requests } = await answer<{ requests: { subjectId: string }[] }>(
      t.send(panel, 'GET', '/console/approvals?view=to_decide'),
    );
    expect(requests.map(({ subjectId }) => subjectId)).not.toContain(a);
    expect((await approve(panel, requestId)).statusCode).toBe(404);
  });

  it('names the deciding board’s decision before release', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(12_000), recorder));
    expect(await authorityOf(roundId, a)).toMatchObject({
      state: 'board',
      ready: false,
      approvers: null,
      boards: [{ id: committee, name: 'Grants committee' }],
      boardDecision: null,
    });
    const refused = await t.release(roundId, chosen(a), recorder);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<Problem>().errors?.[0]?.message).toMatch(/A board decides/);

    const theirs = await aBoardDecision(committee, 'Awards for December');
    const wrong = await aBoardDecision(trustees, 'Accounts');
    const path = `/console/submissions/${a}/decision`;
    // One made long before the application came in is listed after one made since (#734).
    const before = await aBoardDecision(
      committee,
      'Reminder before the round closes',
      '2020-03-02',
    );
    const choices = await answer<{ cameInOn: string; boardDecisions: { id: string }[] }>(
      t.send(recorder, 'GET', `${path}/board-decisions`),
    );
    const listed = choices.boardDecisions.map(({ id }) => id);
    expect(listed).not.toContain(wrong);
    expect(choices.cameInOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const { rows: cameIn } = await asMigrator((client) =>
      client.query<{ on: string; since: string }>(
        `SELECT (a.submitted_at AT TIME ZONE r.timezone)::date::text AS on,
                ((a.submitted_at AT TIME ZONE r.timezone)::date + 1)::text AS since
           FROM grants.application a JOIN grants.round r ON r.id = a.round_id WHERE a.id = $1`,
        [a],
      ),
    );
    expect(choices.cameInOn).toBe(cameIn[0]?.on);
    const since = await aBoardDecision(committee, 'Awards made since', cameIn[0]?.since);
    const again = await answer<{ boardDecisions: { id: string }[] }>(
      t.send(recorder, 'GET', `${path}/board-decisions`),
    );
    const order = again.boardDecisions.map(({ id }) => id);
    expect(order[0]).toBe(since);
    expect(order.indexOf(since)).toBeLessThan(order.indexOf(before));
    expect(order).toContain(theirs);

    const mismatch = await t.send(recorder, 'PUT', `${path}/board-decision`, {
      boardDecisionId: wrong,
    });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json<Problem>().detail).toMatch(/decision of the Trustees/);

    await expectOlderCopyRefused<
      { submissions: { submissionId: string; decision: { updatedAt: string } | null }[] },
      { updatedAt?: string }
    >(t, {
      member: recorder,
      url: `${path}/board-decision`,
      read: `/console/rounds/${roundId}/decisions`,
      bodies: [{ boardDecisionId: since }, { boardDecisionId: null }],
      timeOf: ({ submissions }) =>
        submissions.find(({ submissionId }) => submissionId === a)?.decision?.updatedAt,
      savedAt: ({ updatedAt }) => updatedAt,
    });

    const linked = await answer<Authority>(
      t.send(recorder, 'PUT', `${path}/board-decision`, { boardDecisionId: theirs }),
    );
    expect(linked).toMatchObject({
      state: 'board_linked',
      ready: true,
      boardDecision: { id: theirs, board: 'Grants committee' },
    });
    const named = await t.events<{ changes: Record<string, { after: unknown }> }>(
      'grants.decision.board_decision_named',
      [(await t.decisions<{ id: string }>('application_id = $1', [a]))[0]?.id ?? ''],
    );
    expect(named.at(-1)?.changes['grants.decision.board_decision_id']?.after).toBe(theirs);

    const released = await answer<ReleaseResult>(t.release(roundId, chosen(a), recorder));
    expect(released.released).toBe(1);
  });

  it('is not released on a decision that approved nothing, or is about somebody else', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(12_000), recorder));
    const path = `/console/submissions/${a}/decision`;
    const { rows } = await asMigrator((client) =>
      client.query<{ organisation_id: string }>(
        'SELECT organisation_id FROM grants.application WHERE id = $1',
        [a],
      ),
    );
    const applicant = rows[0]?.organisation_id;
    const another = await asMigrator((client) => addOrganisation(client, t.tenantA));
    const about = async (decisionId: string, organisationId?: string) => {
      await asMigrator((client) =>
        insertRow(client, 'governance.decision_subject', {
          tenant_id: t.tenantA.id,
          decision_id: decisionId,
          organisation_id: organisationId,
        }),
      );
      return decisionId;
    };
    const deferred = await aBoardDecision(committee, 'Put off', undefined, { outcome: 'Deferred' });
    const lost = await aBoardDecision(committee, 'Lost', undefined, {
      votes_for: 1,
      votes_against: 4,
      votes_abstained: 0,
    });
    const others = await about(await aBoardDecision(committee, 'For another applicant'), another);
    const theirs = await about(await aBoardDecision(committee, 'For this applicant'), applicant);

    const { boardDecisions } = await answer<{ boardDecisions: { id: string }[] }>(
      t.send(recorder, 'GET', `${path}/board-decisions`),
    );
    const listed = boardDecisions.map(({ id }) => id);
    expect(listed).toContain(theirs);
    for (const id of [deferred, lost, others]) {
      expect(listed).not.toContain(id);
      const refused = await t.send(recorder, 'PUT', `${path}/board-decision`, {
        boardDecisionId: id,
      });
      expect(refused.statusCode).toBe(409);
    }
    expect(
      await answer<Authority>(
        t.send(recorder, 'PUT', `${path}/board-decision`, { boardDecisionId: theirs }),
      ),
    ).toMatchObject({ state: 'board_linked', ready: true });

    // Corrected in Governance since it was named, it no longer approves the award.
    await asMigrator((client) =>
      client.query("UPDATE governance.decision_record SET outcome = 'Not approved' WHERE id = $1", [
        theirs,
      ]),
    );
    expect(await authorityOf(roundId, a)).toMatchObject({ state: 'board', ready: false });
    expect((await t.release(roundId, chosen(a), recorder)).statusCode).toBe(409);
  });

  it('is not released where no rule in force covers the amount', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(20_000), recorder));
    expect(await authorityOf(roundId, a)).toMatchObject({ state: 'nobody', ready: false });

    // The page leaves it out of what was read, and is told of it before anything else.
    const refused = await t.release(roundId, { release: 'all', readAt: [] }, recorder);
    expect(refused.statusCode).toBe(409);
    expect(
      refused.json<Problem>().errors?.some(({ message }) => /No one may approve/.test(message)),
    ).toBe(true);
    const asked = await t.send(recorder, 'POST', `/console/submissions/${a}/decision/approval`);
    expect(asked.statusCode).toBe(409);
    expect(
      (await t.decisions<{ released_at: Date | null }>('application_id = $1', [a]))[0]?.released_at,
    ).toBeNull();
  });

  it('asks again after a rejection, and only its recorder may', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(7_000), recorder));
    const { requestId } = (await authorityOf(roundId, a)) as Authority;
    const rejected = await t.send(
      panel,
      'POST',
      `/console/approvals/${requestId ?? ''}/reject`,
      { reasonCode: 'outside_policy' },
      'console',
      new Date(),
    );
    expect(rejected.statusCode).toBe(201);
    expect(await authorityOf(roundId, a)).toMatchObject({ state: 'rejected', ready: false });

    const path = `/console/submissions/${a}/decision/approval`;
    expect((await t.send(other, 'POST', path)).statusCode).toBe(409);
    const again = await answer<Authority>(t.send(recorder, 'POST', path));
    expect(again).toMatchObject({ state: 'waiting' });
    expect(again.requestId).not.toBe(requestId);
  });

  it('tells whoever reads a raise that it is past what they may approve (#1074)', async () => {
    const { a } = await aRound();
    await answer(t.record(a, accepted(4_000), recorder));
    // The rules are for awards, and none is for variations.
    const asked = await answer<Award>(
      t.send(recorder, 'POST', `/console/submissions/${a}/variations`, {
        reason: 'Synthetic: a raise.',
        awardMinor: 8_000_00,
        payments: [],
      }),
    );
    expect(asked.variations[0]?.past).toMatchObject({ authority: true });
    // The panel holds the authority for £8,000.
    const seen = await answer<Award>(t.send(panel, 'GET', `/console/submissions/${a}/award`));
    expect(seen.variations[0]?.past?.authority ?? false).toBe(false);
  });

  it('stops a raise being approved past the authority of whoever approves, but for an administrator', async () => {
    const raised = async () => {
      const { a } = await aRound();
      await answer(t.record(a, accepted(4_000), recorder));
      const { variations } = await answer<Award>(
        t.send(recorder, 'POST', `/console/submissions/${a}/variations`, {
          reason: 'Synthetic: a raise.',
          awardMinor: 8_000_00,
          payments: [],
        }),
      );
      return (member: Member, action = 'approve') =>
        t.send(
          member,
          'POST',
          `/console/submissions/${a}/variations/${variations[0]?.id ?? ''}/${action}`,
          action === 'approve' ? undefined : { reasonCode: 'outside_policy' },
          'console',
          new Date(),
        );
    };
    const settle = await raised();
    // Programme managers hold the authority for £5,000, and no more.
    const beyond = await signedIn();
    const refused = await settle(beyond);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toBe(awardMessages.raisePastAuthority);
    // The panel holds the authority for £8,000.
    expect((await answer<Award>(settle(panel))).awardMinor).toBe(8_000_00);

    const administrator = await signedIn(['tenant_admin', 'programme_manager']);
    const again = await raised();
    expect((await answer<Award>(again(administrator))).awardMinor).toBe(8_000_00);
    // Turning one down is anybody's who approves variations.
    const third = await raised();
    expect((await answer<Award>(third(beyond, 'reject'))).awardMinor).toBe(4_000_00);
  });

  it('the database refuses to release an award whose request is not approved', async () => {
    const { roundId, a } = await aRound();
    await answer(t.record(a, accepted(6_000), recorder));
    expect(await authorityOf(roundId, a)).toMatchObject({ state: 'waiting' });
    const attempt = asMigrator((client) =>
      client.query(
        'UPDATE grants.decision SET released_by = recorded_by WHERE application_id = $1',
        [a],
      ),
    );
    await expect(attempt).rejects.toThrow(/waiting for approval is not released/);
  });
});
