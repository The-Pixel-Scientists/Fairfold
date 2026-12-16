// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's case (#208), through the whole API against the test
// database, as app_api: it is written, put forward once complete, approved
// by someone other than whoever put it forward, goes back to draft when it
// changes, names staff and board decisions only of its own tenant, and is
// audited without its words.

import { caseMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { addActor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { answer, startProgrammeApi, type ProgrammeApi, type Problem } from './programme-api.ts';
import { events, type Member } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ProgrammeApi;
/** Two programme managers signed in for real, as the approval engine needs. */
let asker: Member & { token: Buffer };
let approver: Member & { token: Buffer };

/** A programme manager of tenant A with a session the database knows, named `name`. */
async function signedIn(givenName: string) {
  const actor = await addActor(t.tenantA, ['programme_manager']);
  await asMigratorIn(t.tenantA.id, (client) =>
    addPerson(client, t.tenantA, {
      user_id: actor.userId,
      given_name: givenName,
      family_name: 'Case',
    }),
  );
  return {
    userId: actor.userId,
    membershipId: actor.id,
    tenant: t.tenantA,
    app: 'console' as const,
    token: actor.token,
  };
}

beforeAll(async () => {
  t = await startProgrammeApi('41485');
  asker = await signedIn('Asha');
  approver = await signedIn('Bea');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Case {
  status: string;
  activity: string;
  need: string;
  sponsor: { membershipId: string; name: string | null } | null;
  budgetMinor: number | null;
  boardDecision: { id: string; title: string; board: string } | null;
  approval: { status: string; canDecide: boolean } | null;
  requestedBy: { membershipId: string } | null;
  complete: boolean;
}

const path = (programmeId: string, tail = '') => `/console/programmes/${programmeId}/case${tail}`;

/** A request that needs a recent sign-in, made with one. */
const fresh = (member: Member, tail: string, programmeId: string, body?: unknown) =>
  t.send(member, 'POST', path(programmeId, tail), body, member.app, new Date());

const written = (change: object = {}) => ({
  activity: 'direct_charitable',
  need: 'Coastal towns lack safe places to learn to swim.',
  strategicFit: 'It meets our aim of safer lives at sea.',
  outcomes: 'More children who can swim 25 metres.',
  indicators: 'Children passing the 25 metre test each year.',
  risks: 'Pools close for repairs.',
  sponsorId: null,
  budgetHolderId: null,
  budgetMinor: 25_000_000,
  boardDecisionId: null,
  ...change,
});

/** A board decision in tenant A, written as the migrator would find it. */
async function boardDecision(title: string) {
  return asMigratorIn(t.tenantA.id, async (client) => {
    const boardId = await insertRow(client, 'governance.board', {
      tenant_id: t.tenantA.id,
      name: `Trustees ${title}`,
      created_by: t.managerA.membershipId,
      updated_by: t.managerA.membershipId,
    });
    return insertRow(client, 'governance.decision_record', {
      tenant_id: t.tenantA.id,
      board_id: boardId,
      title,
      outcome: 'Approved',
      decided_on: '2026-11-30',
      created_by: t.managerA.membershipId,
      updated_by: t.managerA.membershipId,
    });
  });
}

describe("a programme's case", () => {
  it('is written, put forward, approved by someone else, and back to draft when changed', async () => {
    const programme = await t.aProgramme();

    const none = await answer<Case>(t.send(t.managerA, 'GET', path(programme.id)));
    expect(none).toMatchObject({ status: 'none', complete: false, approval: null });

    const half = await answer<Case>(
      t.send(t.managerA, 'PUT', path(programme.id), written({ outcomes: '', budgetMinor: null })),
    );
    expect(half).toMatchObject({ status: 'draft', complete: false });
    const early = await fresh(asker, '/submit', programme.id);
    expect(early.statusCode).toBe(409);
    expect(early.json<Problem>().detail).toBe(caseMessages.incomplete);

    const draft = await answer<Case>(
      t.send(
        t.managerA,
        'PUT',
        path(programme.id),
        written({ sponsorId: t.ada.membershipId, budgetHolderId: t.managerA.membershipId }),
      ),
    );
    expect(draft).toMatchObject({
      status: 'draft',
      activity: 'direct_charitable',
      complete: true,
      sponsor: { membershipId: t.ada.membershipId, name: 'Ada Lovelace' },
      budgetMinor: 25_000_000,
    });

    const waiting = await answer<Case>(fresh(asker, '/submit', programme.id));
    expect(waiting).toMatchObject({
      status: 'waiting',
      requestedBy: { membershipId: asker.membershipId },
      approval: { status: 'pending', canDecide: false },
    });

    // Nothing changes while it waits, and whoever put it forward cannot approve it.
    const locked = await t.send(t.managerA, 'PUT', path(programme.id), written());
    expect(locked.statusCode).toBe(409);
    expect(locked.json<Problem>().detail).toBe(caseMessages.waiting);
    expect((await fresh(asker, '/approve', programme.id)).statusCode).toBeGreaterThanOrEqual(400);
    expect(
      (await answer<Case>(t.send(approver, 'GET', path(programme.id)))).approval?.canDecide,
    ).toBe(true);
    // Approving needs a recent sign-in.
    expect(
      (await t.send(approver, 'POST', path(programme.id, '/approve'))).statusCode,
    ).toBeGreaterThanOrEqual(400);

    const approved = await answer<Case>(fresh(approver, '/approve', programme.id));
    expect(approved).toMatchObject({ status: 'approved', approval: { status: 'approved' } });
    const again = await fresh(asker, '/submit', programme.id);
    expect(again.json<Problem>().detail).toBe(caseMessages.approved);

    const changed = await answer<Case>(
      t.send(t.managerA, 'PUT', path(programme.id), written({ budgetMinor: 30_000_000 })),
    );
    expect(changed).toMatchObject({ status: 'draft', approval: null, budgetMinor: 30_000_000 });

    const saved = (await events(t.tenantA, 'grants.programme.case_saved')).filter(
      (event) => event.entity_id === programme.id,
    );
    expect(saved).toHaveLength(3);
    expect(JSON.stringify(saved)).not.toContain('swim');
    expect(saved.at(-1)?.changes['grants.programme_case.budget_minor']).toEqual({
      before: 25_000_000,
      after: 30_000_000,
    });
    expect(
      (await events(t.tenantA, 'grants.programme.case_approved')).filter(
        (event) => event.entity_id === programme.id,
      ),
    ).toHaveLength(1);
  });

  it('is rejected or withdrawn, and only whoever put it forward withdraws it', async () => {
    const programme = await t.aProgramme();
    await answer(t.send(t.managerA, 'PUT', path(programme.id), written()));
    await answer(fresh(asker, '/submit', programme.id));
    const rejected = await answer<Case>(
      fresh(approver, '/reject', programme.id, { reasonCode: 'outside_policy' }),
    );
    expect(rejected).toMatchObject({ status: 'rejected' });

    await answer(t.send(t.managerA, 'PUT', path(programme.id), written({ risks: 'Fewer.' })));
    await answer(fresh(asker, '/submit', programme.id));
    const notYours = await fresh(approver, '/withdraw', programme.id);
    expect(notYours.json<Problem>().detail).toBe(caseMessages.notYours);
    const withdrawn = await answer<Case>(fresh(asker, '/withdraw', programme.id));
    expect(withdrawn).toMatchObject({ status: 'withdrawn' });
  });

  it('names staff and board decisions of its own tenant only', async () => {
    const programme = await t.aProgramme();
    const outsider = await t.send(
      t.managerA,
      'PUT',
      path(programme.id),
      written({ sponsorId: t.reviewerA.membershipId }),
    );
    expect(outsider.statusCode).toBe(400);
    expect(outsider.json<Problem>().detail).toBe(caseMessages.notStaff);
    const elsewhere = await t.send(
      t.managerA,
      'PUT',
      path(programme.id),
      written({ sponsorId: t.managerB.membershipId }),
    );
    expect(elsewhere.statusCode).toBe(400);

    const decisionId = await boardDecision('Swim safe');
    await switchModule(t.tenantA, 'governance', false);
    const off = await answer<{ boardDecisions: unknown[]; members: { membershipId: string }[] }>(
      t.send(t.managerA, 'GET', '/console/programme-case-choices'),
    );
    expect(off.boardDecisions).toEqual([]);
    expect(off.members.map((member) => member.membershipId)).toEqual(
      expect.arrayContaining([t.managerA.membershipId, t.ada.membershipId]),
    );
    expect(off.members.map((member) => member.membershipId)).not.toContain(
      t.reviewerA.membershipId,
    );
    await switchModule(t.tenantA, 'governance');
    const on = await answer<{ boardDecisions: { id: string }[] }>(
      t.send(t.managerA, 'GET', '/console/programme-case-choices'),
    );
    expect(on.boardDecisions.map((decision) => decision.id)).toContain(decisionId);

    const named = await answer<Case>(
      t.send(t.managerA, 'PUT', path(programme.id), written({ boardDecisionId: decisionId })),
    );
    expect(named.boardDecision).toMatchObject({ id: decisionId, title: 'Swim safe' });

    // Tenant B reaches neither the case nor tenant A's decision.
    expectLooksMissing(
      await t.send(t.managerB, 'GET', path(programme.id)),
      await t.send(t.managerB, 'GET', path('00000000-0000-4000-8000-000000000000')),
    );
    const theirs = await t.aProgramme();
    const foreign = await t.send(
      t.managerB,
      'PUT',
      path(theirs.id),
      written({ boardDecisionId: decisionId }),
    );
    expect(foreign.statusCode).toBe(404);
  });
});
