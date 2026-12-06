// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance routes through the whole API against the test database,
// as app_api: sessions, the policy, row-level security and the audit log,
// for two tenants.

import { randomUUID } from 'node:crypto';

import { governanceMessages, governanceRefusals } from '@pixel-scientists/governance/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { switchModule } from './modules-on.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

interface Board {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  quorum: number | null;
  archivedAt: string | null;
}

interface Meeting {
  id: string;
  boardId: string;
  status: string;
  minutes: string;
  minutesApprovedAt: string | null;
  agenda: { title: string; notes: string }[];
}

interface Decision {
  id: string;
  meetingId: string | null;
  outcome: string;
  votes: { for: number; against: number; abstained: number } | null;
}

interface Rule {
  id: string;
  duty: string;
  ceilingMinor: number | null;
  approvers: number;
  holderKind: string;
  holder: string;
  holderName: string;
}

interface Answer {
  source: string;
  approvers: number | null;
  rules: Rule[];
}

const BOARDS = '/console/boards';
const MEETINGS = '/console/board-meetings';
const DECISIONS = '/console/board-decisions';
const RULES = '/console/delegation-rules';

const boardBody = (change: object = {}) => ({
  name: `Synthetic board ${randomUUID()}`,
  kind: 'Board',
  parentId: null,
  description: '',
  quorum: null,
  ...change,
});

const meetingBody = (boardId: string, change: object = {}) => ({
  boardId,
  title: 'Quarterly meeting',
  heldOn: '2026-12-01',
  location: 'Synthetic room 1',
  agenda: [
    { title: 'Apologies', notes: '' },
    { title: 'Grants for approval', notes: 'Three awards over the delegated limit.' },
  ],
  ...change,
});

const decisionBody = (boardId: string, meetingId: string | null, change: object = {}) => ({
  boardId,
  meetingId,
  title: 'Award to a synthetic applicant',
  text: 'The board approved the award as recommended.',
  outcome: 'Approved',
  decidedOn: '2026-12-01',
  votes: { for: 6, against: 1, abstained: 0 },
  ...change,
});

const ruleBody = (change: object = {}) => ({
  duty: 'Approve a grant award',
  action: 'award',
  ceilingMinor: 1_000_000,
  approvers: 2,
  holderKind: 'role',
  holder: 'programme_manager',
  note: '',
  ...change,
});

let t: ProgrammeApi;
let analyst: Member;

beforeAll(async () => {
  t = await startProgrammeApi('41430');
  await switchModule(t.tenantA, 'governance');
  analyst = await addMember(t.tenantA, 'console', 'analyst');
}, 60_000);

afterAll(async () => {
  // Migration 0021's down refuses while a membership holds a wave 1 role, so
  // the round trip in packages/db/test/migrations.test.ts needs this one gone.
  await rowsOf(t.tenantA, "UPDATE app.membership SET roles = '{reviewer}' WHERE id = $1", [
    analyst.membershipId,
  ]);
  await t.close();
});

/** As tenant A's administrator, who holds every governance permission, unless another member is named. */
const send = (method: Method, url: string, body?: unknown, member: Member = t.adminA) =>
  t.send(member, method, url, body);

const aBoard = (change: object = {}) => answer<Board>(send('POST', BOARDS, boardBody(change)), 201);

const aMeeting = (boardId: string, change: object = {}) =>
  answer<Meeting>(send('POST', MEETINGS, meetingBody(boardId, change)), 201);

const held = (meeting: Meeting, change: object = {}) => ({
  title: 'Quarterly meeting',
  heldOn: '2026-12-01',
  location: 'Synthetic room 1',
  agenda: meeting.agenda.map(({ title, notes }) => ({ title, notes })),
  status: 'held',
  minutes: 'The meeting was quorate. Three awards were approved.',
  ...change,
});

describe('who reaches governance', () => {
  it('is off until the tenant switches it on, and then only for its own records', async () => {
    const board = await aBoard();
    await switchModule(t.tenantB, 'governance', false);
    expect((await t.send(t.managerB, 'GET', BOARDS)).statusCode).toBe(404);
    await switchModule(t.tenantB, 'governance');
    const outside = await t.send(t.managerB, 'GET', `${BOARDS}/${board.id}`);
    expectLooksMissing(outside, await t.send(t.managerB, 'GET', `${BOARDS}/${randomUUID()}`));
  });

  it('lets a manager run meetings but not set up boards or delegated authority, and an analyst only read', async () => {
    const board = await aBoard();
    expect((await send('POST', BOARDS, boardBody(), t.managerA)).statusCode).toBe(403);
    expect((await send('POST', RULES, ruleBody(), t.managerA)).statusCode).toBe(403);
    expect((await send('POST', MEETINGS, meetingBody(board.id), t.managerA)).statusCode).toBe(201);
    expect((await send('GET', BOARDS, undefined, analyst)).statusCode).toBe(200);
    expect((await send('POST', MEETINGS, meetingBody(board.id), analyst)).statusCode).toBe(403);
    expect((await send('GET', BOARDS, undefined, t.reviewerA)).statusCode).toBe(403);
  });
});

describe('boards', () => {
  it('makes a group of any kind once for a repeated key, and records who made it', async () => {
    const key = randomUUID();
    const body = boardBody({ kind: 'Grants panel', quorum: 3 });
    const post = () => t.send(t.adminA, 'POST', BOARDS, body, 'console', null, key);
    const made = await answer<Board>(post(), 201);
    expect(made).toMatchObject({ kind: 'Grants panel', quorum: 3, archivedAt: null });
    expect((await answer<Board>(post(), 201)).id).toBe(made.id);

    const [event] = (await events(t.tenantA, 'governance.board.created')).filter(
      (row) => row.entity_id === made.id,
    );
    expect(event?.actor_id).toBe(t.adminA.membershipId);
    expect(event?.changes['governance.board.kind']).toEqual({ after: 'Grants panel' });

    const taken = await answer<Problem>(send('POST', BOARDS, boardBody({ name: body.name })), 409);
    expect(taken.detail).toBe(governanceRefusals.nameTaken);
  });

  it('reports to another group, but never to itself or to one beneath it', async () => {
    const parent = await aBoard();
    const child = await aBoard({ kind: 'Committee', parentId: parent.id });
    expect(child.parentId).toBe(parent.id);
    for (const parentId of [parent.id, child.id, randomUUID()]) {
      const refused = await answer<Problem>(
        send('PUT', `${BOARDS}/${parent.id}`, boardBody({ name: parent.name, parentId })),
        400,
      );
      expect(refused.errors).toEqual([
        { field: 'body.parentId', message: governanceMessages.parent },
      ]);
    }
  });

  it('archives a group once nothing reports to it, and then changes it no more', async () => {
    const parent = await aBoard();
    const child = await aBoard({ parentId: parent.id });
    const url = `${BOARDS}/${parent.id}/archive`;
    expect((await answer<Problem>(send('POST', url), 409)).detail).toBe(
      governanceRefusals.hasGroups,
    );
    await answer<Board>(send('POST', `${BOARDS}/${child.id}/archive`));
    const archived = await answer<Board>(send('POST', url));
    expect(archived.archivedAt).not.toBeNull();
    expect((await answer<Board>(send('POST', url))).archivedAt).toBe(archived.archivedAt);
    const change = send('PUT', `${BOARDS}/${parent.id}`, boardBody());
    expect((await answer<Problem>(change, 409)).detail).toBe(governanceRefusals.archived);
    const meeting = await answer<Problem>(send('POST', MEETINGS, meetingBody(parent.id)), 400);
    expect(meeting.errors).toEqual([{ field: 'body.boardId', message: governanceMessages.board }]);
  });
});

describe('meetings and decisions', () => {
  it('plans a meeting with its agenda, takes its minutes, and lists it with its decisions', async () => {
    const board = await aBoard();
    const meeting = await aMeeting(board.id);
    expect(meeting).toMatchObject({ status: 'planned', minutes: '', minutesApprovedAt: null });
    expect(meeting.agenda.map((item) => item.title)).toEqual(['Apologies', 'Grants for approval']);

    const url = `${MEETINGS}/${meeting.id}`;
    const agenda = [{ title: 'Grants for approval', notes: '' }];
    const changed = await answer<Meeting>(send('PUT', url, held(meeting, { agenda })));
    expect(changed).toMatchObject({ status: 'held', agenda: [{ title: 'Grants for approval' }] });

    const [event] = (await events(t.tenantA, 'governance.meeting.changed')).filter(
      (row) => row.entity_id === meeting.id,
    );
    expect(event?.changes['governance.meeting.status']).toEqual({
      before: 'planned',
      after: 'held',
    });
    expect(event?.changes['governance.meeting.minutes']).toEqual({});
    expect(JSON.stringify(event?.changes)).not.toContain('quorate');

    const decision = await answer<Decision>(
      send('POST', DECISIONS, decisionBody(board.id, meeting.id)),
      201,
    );
    expect(decision.votes).toEqual({ for: 6, against: 1, abstained: 0 });
    const listed = await answer<{ meetings: { id: string; decisionCount: number }[] }>(
      send('GET', `${BOARDS}/${board.id}/meetings`),
    );
    expect(listed.meetings).toMatchObject([{ id: meeting.id, decisionCount: 1 }]);
  });

  it('approves minutes only for a held meeting, and then nothing about it changes', async () => {
    const board = await aBoard();
    const meeting = await aMeeting(board.id);
    const url = `${MEETINGS}/${meeting.id}`;
    const early = await answer<Problem>(send('POST', `${url}/approve-minutes`), 409);
    expect(early.detail).toBe(governanceRefusals.notHeld);

    await answer<Meeting>(send('PUT', url, held(meeting)));
    const decision = await answer<Decision>(
      send('POST', DECISIONS, decisionBody(board.id, meeting.id)),
      201,
    );
    const approved = await answer<Meeting>(send('POST', `${url}/approve-minutes`));
    expect(approved.minutesApprovedAt).not.toBeNull();
    expect((await answer<Meeting>(send('POST', `${url}/approve-minutes`))).minutesApprovedAt).toBe(
      approved.minutesApprovedAt,
    );

    const refusals = [
      send('PUT', url, held(meeting, { minutes: 'Different minutes.' })),
      send('PUT', `${DECISIONS}/${decision.id}`, {
        ...decisionBody('', null),
        boardId: undefined,
        meetingId: undefined,
        outcome: 'Deferred',
      }),
      send('DELETE', `${DECISIONS}/${decision.id}`),
    ];
    for (const refusal of refusals) {
      expect((await answer<Problem>(refusal, 409)).detail).toBe(governanceRefusals.approved);
    }
    const late = await answer<Problem>(
      send('POST', DECISIONS, decisionBody(board.id, meeting.id)),
      400,
    );
    expect(late.errors).toEqual([{ field: 'body.meetingId', message: governanceMessages.meeting }]);
  });

  it('records a decision outside a meeting in any words, corrects it and removes it', async () => {
    const board = await aBoard();
    const other = await aBoard();
    const elsewhere = await aMeeting(other.id);
    const wrong = await answer<Problem>(
      send('POST', DECISIONS, decisionBody(board.id, elsewhere.id)),
      400,
    );
    expect(wrong.errors).toEqual([
      { field: 'body.meetingId', message: governanceMessages.meeting },
    ]);

    const body = decisionBody(board.id, null, { outcome: 'Carried', votes: null });
    const made = await answer<Decision>(send('POST', DECISIONS, body, t.managerA), 201);
    expect(made).toMatchObject({ meetingId: null, outcome: 'Carried', votes: null });

    const { boardId: _board, meetingId: _meeting, ...wording } = body;
    const url = `${DECISIONS}/${made.id}`;
    const corrected = await answer<Decision>(
      send('PUT', url, { ...wording, outcome: 'Carried as amended' }),
    );
    expect(corrected.outcome).toBe('Carried as amended');
    const [event] = (await events(t.tenantA, 'governance.decision_record.corrected')).filter(
      (row) => row.entity_id === made.id,
    );
    expect(event?.changes).toEqual({
      'governance.decision_record.outcome': { before: 'Carried', after: 'Carried as amended' },
    });

    expect((await send('DELETE', url)).statusCode).toBe(204);
    const listed = await answer<{ decisions: Decision[] }>(
      send('GET', `${BOARDS}/${board.id}/decisions`),
    );
    expect(listed.decisions).toEqual([]);
  });
});

describe('delegated authority', () => {
  it('answers two approvers for an approval the organisation has set no rule for', async () => {
    const check = await answer<Answer>(
      t.send(t.managerB, 'GET', '/console/delegation-check?action=payment&amountMinor=500000'),
    );
    expect(check).toEqual({ source: 'default', approvers: 2, rules: [] });
  });

  it('holds a rule by a role, a team or a board of the tenant, and by nothing else', async () => {
    const board = await aBoard({ name: `Synthetic trustees ${randomUUID()}` });
    const team = await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'app.team', {
        tenant_id: t.tenantA.id,
        name: `Synthetic finance team ${randomUUID()}`,
        created_by: t.adminA.membershipId,
        updated_by: t.adminA.membershipId,
      }),
    );
    const holders = await answer<{
      roles: { id: string }[];
      teams: { id: string }[];
      boards: { id: string }[];
    }>(send('GET', '/console/delegation-holders'));
    expect(holders.roles.map((role) => role.id)).toContain('programme_manager');
    expect(holders.roles.map((role) => role.id)).not.toContain('applicant');
    expect(holders.teams.map((row) => row.id)).toContain(team);
    expect(holders.boards.map((row) => row.id)).toContain(board.id);

    const duty = `Sign a lease ${randomUUID()}`;
    const open = { duty, action: null, ceilingMinor: null, approvers: 1 };
    const byRole = await answer<Rule>(send('POST', RULES, ruleBody(open)), 201);
    expect(byRole).toMatchObject({ holderKind: 'role', holderName: 'Programme manager' });
    const byTeam = await answer<Rule>(
      send('POST', RULES, ruleBody({ ...open, holderKind: 'team', holder: team })),
      201,
    );
    expect(byTeam.holderName).toMatch(/^Synthetic finance team/);
    const byBoard = await answer<Rule>(
      send('POST', RULES, ruleBody({ ...open, holderKind: 'board', holder: board.id })),
      201,
    );
    expect(byBoard.holderName).toBe(board.name);

    for (const holder of [
      { holderKind: 'role', holder: 'applicant' },
      { holderKind: 'role', holder: 'finance_director' },
      { holderKind: 'team', holder: board.id },
      { holderKind: 'board', holder: 'programme_manager' },
      { holderKind: 'board', holder: randomUUID() },
    ]) {
      const refused = await answer<Problem>(send('POST', RULES, ruleBody(holder)), 400);
      expect(refused.errors, JSON.stringify(holder)).toEqual([
        { field: 'body.holder', message: governanceMessages.holder },
      ]);
    }

    const archive = send('POST', `${BOARDS}/${board.id}/archive`);
    expect((await answer<Problem>(archive, 409)).detail).toBe(governanceRefusals.holdsAuthority);
    expect((await send('DELETE', `${RULES}/${byBoard.id}`)).statusCode).toBe(204);
    await answer<Board>(send('POST', `${BOARDS}/${board.id}/archive`));
  });

  it('answers the rules whose ceiling covers the amount, and none above every ceiling', async () => {
    const board = await aBoard();
    const small = await answer<Rule>(
      send('POST', RULES, ruleBody({ action: 'variation', ceilingMinor: 1_000_000, approvers: 1 })),
      201,
    );
    const large = await answer<Rule>(
      send(
        'POST',
        RULES,
        ruleBody({
          action: 'variation',
          ceilingMinor: 5_000_000,
          holderKind: 'board',
          holder: board.id,
        }),
      ),
      201,
    );
    const check = async (amountMinor: number) =>
      (
        await answer<Answer>(
          send(
            'GET',
            `/console/delegation-check?action=variation&amountMinor=${String(amountMinor)}`,
            undefined,
            analyst,
          ),
        )
      ).rules.map((rule) => rule.id);
    expect(await check(1_000_000)).toEqual([small.id, large.id]);
    expect(await check(1_000_001)).toEqual([large.id]);
    expect(await check(5_000_001)).toEqual([]);

    const raised = await answer<Rule>(
      send(
        'PUT',
        `${RULES}/${small.id}`,
        ruleBody({ action: 'variation', ceilingMinor: null, approvers: 1 }),
      ),
    );
    expect(raised.ceilingMinor).toBeNull();
    expect(await check(5_000_001)).toEqual([small.id]);
    const [event] = (await events(t.tenantA, 'governance.delegation_rule.changed')).filter(
      (row) => row.entity_id === small.id,
    );
    expect(event?.changes).toEqual({
      'governance.delegation_rule.ceiling_minor': { before: 1_000_000, after: null },
    });
  });
});
