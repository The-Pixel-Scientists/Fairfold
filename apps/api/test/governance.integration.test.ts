// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance routes through the whole API against the test database,
// as app_api: sessions, the policy, row-level security and the audit log,
// for two tenants.

import { randomUUID } from 'node:crypto';

import { governanceMessages, governanceRefusals } from '@pixel-scientists/governance/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { switchModule } from './modules-on.ts';
import { expectChecksItsCopy, expectRecordChanged, savingFrom } from './opened-at.ts';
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
  namedVotes: {
    personId: string;
    personName: string | null;
    choice: string;
    declaredInterest: boolean;
  }[];
  subjects: { id: string; name: string | null }[];
}

interface Seat {
  id: string;
  boardId: string;
  personId: string;
  personName: string | null;
  role: string;
  endedOn: string | null;
}

interface Interest {
  id: string;
  personId: string;
  personName: string | null;
  nature: string;
  endedOn: string | null;
}

interface Rule {
  id: string;
  duty: string;
  ceilingMinor: number | null;
  approvers: number;
  holderKind: string;
  holder: string;
  holderName: string;
  endsOn: string | null;
  daysLeft: number | null;
  updatedAt: string;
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
const SEATS = '/console/board-members';
const INTERESTS = '/console/declared-interests';

const seatBody = (personId: string, change: object = {}) => ({
  personId,
  role: 'Trustee',
  startedOn: '2026-01-01',
  endedOn: null,
  ...change,
});

const interestBody = (personId: string, change: object = {}) => ({
  personId,
  nature: 'Role with another organisation',
  summary: 'Trustee of a synthetic charity that applies to this funder.',
  declaredOn: '2026-11-01',
  endedOn: null,
  ...change,
});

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

const wording = (change: object = {}) => ({
  title: 'Award to a synthetic applicant',
  text: 'The board approved the award as recommended.',
  outcome: 'Approved',
  decidedOn: '2026-12-01',
  votes: { for: 6, against: 1, abstained: 0 },
  namedVotes: [],
  ...change,
});

const decisionBody = (boardId: string, meetingId: string | null, change: object = {}) => ({
  boardId,
  meetingId,
  ...wording(change),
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

  it('makes a board pack PDF from the meeting as it stands, for anyone who reads governance', async () => {
    const board = await aBoard();
    const meeting = await aMeeting(board.id);
    await answer(send('POST', DECISIONS, decisionBody(board.id, meeting.id)), 201);
    const url = `${MEETINGS}/${meeting.id}/pack`;

    const pack = await send('GET', url, undefined, analyst);
    expect(pack.statusCode).toBe(200);
    expect(pack.headers['content-type']).toBe('application/pdf');
    expect(pack.headers['content-disposition']).toBe(
      'attachment; filename="board-pack-2026-12-01.pdf"',
    );
    expect(pack.rawPayload.subarray(0, 8).toString('latin1')).toBe('%PDF-1.7');
    // Tagged, in UK English, with its title shown: what a screen reader needs.
    const text = pack.rawPayload.toString('latin1');
    for (const marker of ['/StructTreeRoot', '/MarkInfo', '/Lang', '/DisplayDocTitle']) {
      expect(text).toContain(marker);
    }
    const [read] = (await events(t.tenantA, 'governance.meeting.pack_downloaded')).filter(
      (row) => row.entity_id === meeting.id,
    );
    expect(read).toBeDefined();

    expect((await send('GET', url, undefined, t.reviewerA)).statusCode).toBe(403);
    expectLooksMissing(
      await t.send(t.managerB, 'GET', url),
      await t.send(t.managerB, 'GET', `${MEETINGS}/${randomUUID()}/pack`),
    );
  });

  it('puts the last meeting’s minutes in the next pack, line by line, and still makes the PDF', async () => {
    const board = await aBoard();
    const last = await aMeeting(board.id, { heldOn: '2026-09-01' });
    const minutes =
      'The meeting was quorate.\n\nThree awards were approved.\nThe chair thanked staff.';
    await answer(
      send('PUT', `${MEETINGS}/${last.id}`, held(last, { heldOn: '2026-09-01', minutes })),
    );
    const next = await aMeeting(board.id);

    for (const meeting of [next, last]) {
      const pack = await send('GET', `${MEETINGS}/${meeting.id}/pack`, undefined, analyst);
      expect(pack.statusCode, pack.body).toBe(200);
      expect(pack.headers['content-type']).toBe('application/pdf');
    }
    await answer(send('POST', `${MEETINGS}/${last.id}/approve-minutes`));
    const approved = await send('GET', `${MEETINGS}/${last.id}/pack`, undefined, analyst);
    expect(approved.statusCode, approved.body).toBe(200);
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
      send('PUT', `${DECISIONS}/${decision.id}`, wording({ outcome: 'Deferred' })),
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

    const carried = { outcome: 'Carried', votes: null };
    const body = decisionBody(board.id, null, carried);
    const made = await answer<Decision>(send('POST', DECISIONS, body, t.managerA), 201);
    expect(made).toMatchObject({ meetingId: null, outcome: 'Carried', votes: null });

    const url = `${DECISIONS}/${made.id}`;
    const corrected = await answer<Decision>(
      send('PUT', url, wording({ ...carried, outcome: 'Carried as amended' })),
    );
    expect(corrected.outcome).toBe('Carried as amended');
    const [event] = (await events(t.tenantA, 'governance.decision_record.corrected')).filter(
      (row) => row.entity_id === made.id,
    );
    expect(event?.changes).toEqual({
      'governance.decision_record.outcome': { before: 'Carried', after: 'Carried as amended' },
    });

    // The group's history shows what the wording said (ADR 0141).
    await answer(send('PUT', url, wording({ ...carried, text: 'Other words.' })));
    const said = async () =>
      (
        await answer<{ events: { changes: Record<string, { before?: unknown }> }[] }>(
          send('GET', `${BOARDS}/${board.id}/history`),
        )
      ).events.flatMap(({ changes }) => changes['governance.decision_record.body']?.before ?? []);
    expect(await said()).toEqual([body.text]);

    // The words before a correction go with the decision. What it said last stays with its removal.
    expect((await send('DELETE', url)).statusCode).toBe(204);
    expect(
      await rowsOf(
        t.tenantA,
        'SELECT field_id, value FROM app.earlier_value WHERE entity_id = $1 ORDER BY field_id',
        [made.id],
      ),
    ).toEqual([{ field_id: 'governance.decision_record.body', value: 'Other words.' }]);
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
      roles: { id: string; approves: string[] }[];
      teams: { id: string }[];
      boards: { id: string }[];
    }>(send('GET', '/console/delegation-holders'));
    expect(holders.roles.map((role) => role.id)).toContain('programme_manager');
    expect(holders.roles.map((role) => role.id)).not.toContain('applicant');
    // What each role may approve, so a rule nobody could act on is seen as it is made.
    const approves = (id: string) => holders.roles.find((role) => role.id === id)?.approves;
    expect(approves('programme_manager')).toContain('award');
    expect(approves('tenant_admin')).toEqual([]);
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

  it('is held by a role the organisation made itself, by name (#1186)', async () => {
    const key = `custom_${randomUUID().slice(0, 8)}`;
    const role = await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'app.tenant_role', {
        tenant_id: t.tenantA.id,
        key,
        name: 'Payment signatory',
        description: '',
        permissions: ['finance.payment_runs.approve'],
        created_by: t.adminA.membershipId,
        updated_by: t.adminA.membershipId,
      }),
    );
    const holders = await answer<{ roles: { id: string; name: string; approves: string[] }[] }>(
      send('GET', '/console/delegation-holders'),
    );
    expect(holders.roles.find(({ id }) => id === key)).toEqual({
      id: key,
      name: 'Payment signatory',
      approves: ['payment'],
    });
    const body = ruleBody({ action: null, holderKind: 'role', holder: key });
    const made = await answer<Rule>(send('POST', RULES, body), 201);
    expect(made).toMatchObject({ holder: key, holderName: 'Payment signatory' });
    // Another organisation has no such role.
    await answer<Problem>(t.send(t.managerB, 'POST', RULES, body), 403);

    await asMigratorIn(t.tenantA.id, (client) =>
      client.query('DELETE FROM app.tenant_role WHERE id = $1', [role]),
    );
    const { rules } = await answer<{ rules: Rule[] }>(send('GET', RULES));
    expect(rules.find(({ id }) => id === made.id)?.holderName).toBe('A role no longer on record');
    await answer<Problem>(send('POST', RULES, body), 400);
    expect((await send('DELETE', `${RULES}/${made.id}`)).statusCode).toBe(204);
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

  it('refuses a change made from a rule somebody else has changed since (#1123)', async () => {
    const rule = await answer<Rule>(send('POST', RULES, ruleBody({ approvers: 2 })), 201);
    const save = (change: object) =>
      t.send(t.adminA, 'PUT', `${RULES}/${rule.id}`, ruleBody(change), 'console', null, undefined, {
        'opened-at': rule.updatedAt,
      });
    expect((await answer<Rule>(save({ approvers: 3 }))).approvers).toBe(3);

    const refused = await answer<Problem & { type: string }>(save({ note: 'An older page' }), 409);
    expect(refused.type).toBe('/problems/record-changed');
    const { rules } = await answer<{ rules: Rule[] }>(send('GET', RULES));
    expect(rules.find(({ id }) => id === rule.id)?.approvers).toBe(3);
  });

  it('stops counting a rule after its last day, and lists the ones ending in the overview', async () => {
    const day = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const body = (endsOn: string | null) =>
      ruleBody({ action: 'payment_details', ceilingMinor: null, approvers: 1, endsOn });
    const ended = await answer<Rule>(send('POST', RULES, body(day(-3))), 201);
    const ending = await answer<Rule>(send('POST', RULES, body(day(30))), 201);
    const later = await answer<Rule>(send('POST', RULES, body(day(200))), 201);
    expect(ended).toMatchObject({ endsOn: day(-3) });
    expect(ended.daysLeft).toBeLessThan(0);
    expect(ending.daysLeft).toBeGreaterThan(0);

    const check = () =>
      answer<Answer>(
        send(
          'GET',
          '/console/delegation-check?action=payment_details&amountMinor=100',
          undefined,
          analyst,
        ),
      );
    // Same ceiling, so in the order of their ids.
    expect((await check()).rules.map((rule) => rule.id)).toEqual([ending.id, later.id].sort());

    type Ending = { delegationsEnding: Rule[] };
    const overview = await answer<Ending>(
      send('GET', '/console/governance-overview', undefined, analyst),
    );
    const listed = overview.delegationsEnding.map((rule) => rule.id);
    expect(listed).toContain(ended.id);
    expect(listed).toContain(ending.id);
    expect(listed).not.toContain(later.id);
    expect(listed.indexOf(ended.id)).toBeLessThan(listed.indexOf(ending.id));

    // Once every rule for the approval has ended, no one holds it: the
    // default does not take over.
    await answer<Rule>(send('PUT', `${RULES}/${ending.id}`, body(day(-1))));
    await answer<Rule>(send('PUT', `${RULES}/${later.id}`, body(day(-1))));
    expect(await check()).toEqual({ source: 'rules', approvers: null, rules: [] });
    const [event] = (await events(t.tenantA, 'governance.delegation_rule.changed')).filter(
      (row) => row.entity_id === ending.id,
    );
    expect(event?.changes).toEqual({
      'governance.delegation_rule.ends_on': { before: day(30), after: day(-1) },
    });

    // Renewed with no end, it counts again.
    await answer<Rule>(send('PUT', `${RULES}/${later.id}`, body(null)));
    expect((await check()).rules.map((rule) => rule.id)).toEqual([later.id]);

    const refused = await answer<Problem>(send('POST', RULES, body('31/03/2027')), 400);
    expect(refused.errors?.[0]?.field).toBe('body.endsOn');
  });
});

describe('the people in governance', () => {
  const aPerson = (given: string, family: string) =>
    asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { given_name: given, family_name: family }),
    );
  const seat = (boardId: string, personId: string, change: object = {}) =>
    answer<Seat>(send('POST', `${BOARDS}/${boardId}/members`, seatBody(personId, change)), 201);
  const subjectsOf = async (action: string, entityId: string) =>
    (
      await rowsOf<{ subject_party_id: string | null }>(
        t.tenantA,
        'SELECT subject_party_id FROM app.audit_event WHERE action = $1 AND entity_id = $2',
        [action, entityId],
      )
    ).map((row) => row.subject_party_id);

  it('seats a person from the shared record once, by name, and ends or removes the seat', async () => {
    const board = await aBoard();
    const person = await aPerson('Mary', 'Somerville');
    const members = `${BOARDS}/${board.id}/members`;

    const made = await seat(board.id, person, { role: 'Chair' });
    expect(made).toMatchObject({ personId: person, personName: 'Mary Somerville', role: 'Chair' });
    expect(await subjectsOf('governance.board_member.added', made.id)).toEqual([person]);

    const again = await answer<Problem>(send('POST', members, seatBody(person)), 409);
    expect(again.detail).toBe(governanceRefusals.alreadySits);
    const nobody = await answer<Problem>(send('POST', members, seatBody(randomUUID())), 400);
    expect(nobody.errors).toEqual([{ field: 'body.personId', message: governanceMessages.person }]);
    const backwards = await answer<Problem>(
      send('POST', members, seatBody(person, { endedOn: '2025-12-31' })),
      400,
    );
    expect(backwards.errors?.[0]?.message).toBe(governanceMessages.term);

    expect((await send('POST', members, seatBody(person), t.managerA)).statusCode).toBe(403);
    const listed = await answer<{ members: Seat[] }>(send('GET', members, undefined, analyst), 200);
    expect(listed.members.map(({ id }) => id)).toEqual([made.id]);

    const { role, startedOn } = seatBody(person, { role: 'Chair' });
    const ended = await answer<Seat>(
      send('PUT', `${SEATS}/${made.id}`, { role, startedOn, endedOn: '2026-11-30' }),
      200,
    );
    expect(ended.endedOn).toBe('2026-11-30');
    const during = await answer<Problem>(
      send('POST', members, seatBody(person, { startedOn: '2026-06-01' })),
      409,
    );
    expect(during.detail).toBe(governanceRefusals.sitsThen);
    const reseated = await seat(board.id, person, { startedOn: '2026-11-30' });
    const stretched = await answer<Problem>(
      send('PUT', `${SEATS}/${made.id}`, { role, startedOn, endedOn: '2026-12-10' }),
      409,
    );
    expect(stretched.detail).toBe(governanceRefusals.sitsThen);

    // The person's record lists every seat, open ones first, with the group's name.
    const seats = await answer<{ seats: (Seat & { boardName: string })[] }>(
      send('GET', `${SEATS}?person=${person}`, undefined, analyst),
    );
    expect(seats.seats.map(({ id, boardName }) => [id, boardName])).toEqual([
      [reseated.id, board.name],
      [made.id, board.name],
    ]);

    expect((await send('DELETE', `${SEATS}/${made.id}`)).statusCode).toBe(204);
    expect(await subjectsOf('governance.board_member.removed', made.id)).toEqual([person]);
    expectLooksMissing(
      await send('DELETE', `${SEATS}/${made.id}`),
      await send('DELETE', `${SEATS}/${randomUUID()}`),
    );
  });

  it('keeps the register of interests to those allowed, and logs each entry read', async () => {
    const person = await aPerson('Caroline', 'Herschel');
    const made = await answer<Interest>(send('POST', INTERESTS, interestBody(person)), 201);
    expect(made).toMatchObject({ personId: person, personName: 'Caroline Herschel' });
    const [recorded] = (await events(t.tenantA, 'governance.declared_interest.recorded')).filter(
      (row) => row.entity_id === made.id,
    );
    // The dates are kept; the nature and the wording are named and no more.
    expect(recorded?.changes).toEqual({
      'governance.declared_interest.nature': {},
      'governance.declared_interest.summary': {},
      'governance.declared_interest.declared_on': { after: '2026-11-01' },
      'governance.declared_interest.ended_on': { after: null },
      'governance.declared_interest.organisation_id': { after: null },
    });

    expect((await send('POST', INTERESTS, interestBody(person), t.managerA)).statusCode).toBe(403);
    expect((await send('GET', INTERESTS, undefined, analyst)).statusCode).toBe(403);
    const register = await answer<{ interests: Interest[] }>(
      send('GET', INTERESTS, undefined, t.managerA),
      200,
    );
    expect(register.interests.map(({ id }) => id)).toContain(made.id);
    expect(await subjectsOf('governance.declared_interest.viewed', made.id)).toEqual([person]);

    const entry = {
      nature: 'Role with another organisation',
      summary: 'Trustee of a synthetic charity that applies to this funder.',
      declaredOn: '2026-11-01',
    };
    const late = await answer<Problem>(
      send('PUT', `${INTERESTS}/${made.id}`, { ...entry, endedOn: '2026-10-31' }),
      400,
    );
    expect(late.errors?.[0]?.message).toBe(governanceMessages.interestEnd);
    const ended = await answer<Interest>(
      send('PUT', `${INTERESTS}/${made.id}`, { ...entry, endedOn: '2026-12-01' }),
      200,
    );
    expect(ended.endedOn).toBe('2026-12-01');

    expect((await send('DELETE', `${INTERESTS}/${made.id}`)).statusCode).toBe(204);
    expect(await subjectsOf('governance.declared_interest.removed', made.id)).toEqual([person]);
    const other = await t.send(t.managerB, 'GET', INTERESTS);
    expect(other.statusCode).toBe(200);
    expect(JSON.parse(other.body)).toEqual({ interests: [] });
  });

  it('names each vote of a decision, counts them, and takes votes only from those who sit', async () => {
    const board = await aBoard();
    const [chair, treasurer, conflicted, outsider] = await Promise.all([
      aPerson('Ada', 'Byron'),
      aPerson('Grace', 'Hopper'),
      aPerson('Hedy', 'Lamarr'),
      aPerson('Emmy', 'Noether'),
    ]);
    for (const person of [chair, treasurer, conflicted]) await seat(board.id, person);
    const namedVotes = [
      { personId: chair, choice: 'for' },
      { personId: treasurer, choice: 'against' },
      { personId: conflicted, choice: 'recused' },
    ];

    const made = await answer<Decision>(
      send('POST', DECISIONS, decisionBody(board.id, null, { votes: null, namedVotes })),
      201,
    );
    expect(made.votes).toEqual({ for: 1, against: 1, abstained: 0 });
    expect(made.namedVotes).toContainEqual({
      personId: conflicted,
      personName: 'Hedy Lamarr',
      choice: 'recused',
      declaredInterest: false,
    });

    const stranger = await answer<Problem>(
      send(
        'POST',
        DECISIONS,
        decisionBody(board.id, null, { namedVotes: [{ personId: outsider, choice: 'for' }] }),
      ),
      400,
    );
    expect(stranger.errors).toEqual([
      { field: 'body.namedVotes', message: governanceMessages.namedVotes },
    ]);
    const twice = await send(
      'POST',
      DECISIONS,
      decisionBody(board.id, null, {
        namedVotes: [
          { personId: chair, choice: 'for' },
          { personId: chair, choice: 'against' },
        ],
      }),
    );
    expect(twice.statusCode).toBe(400);

    const changed = await answer<Decision>(
      send(
        'PUT',
        `${DECISIONS}/${made.id}`,
        wording({ votes: null, namedVotes: [{ personId: chair, choice: 'abstained' }] }),
      ),
      200,
    );
    expect(changed.votes).toEqual({ for: 0, against: 0, abstained: 1 });
    expect(changed.namedVotes).toHaveLength(1);
    const [corrected] = (await events(t.tenantA, 'governance.decision_record.corrected')).filter(
      (row) => row.entity_id === made.id,
    );
    expect(corrected?.changes['governance.vote.choice']).toEqual({});
    // The log says that the votes changed. The group's history says what they were, by name.
    const history = await answer<{
      events: { action: string; changes: Record<string, { before?: string }> }[];
    }>(send('GET', `${BOARDS}/${board.id}/history`));
    const before = history.events.find(
      ({ action }) => action === 'governance.decision_record.corrected',
    )?.changes['governance.vote.choice']?.before;
    expect(before?.split('\n').toSorted()).toEqual([
      'Ada Byron for',
      'Grace Hopper against',
      'Hedy Lamarr recused',
    ]);

    const listed = await answer<{ decisions: Decision[] }>(
      send('GET', `${BOARDS}/${board.id}/decisions`),
      200,
    );
    expect(listed.decisions.find(({ id }) => id === made.id)?.namedVotes).toHaveLength(1);
    expect((await send('DELETE', `${DECISIONS}/${made.id}`)).statusCode).toBe(204);
    expect(
      await rowsOf(
        t.tenantA,
        "SELECT value FROM app.earlier_value WHERE entity_id = $1 AND field_id = 'governance.vote.choice'",
        [made.id],
      ),
    ).toEqual([{ value: `${chair} abstained` }]);
  });

  it("checks named votes against interests in the organisations a decision is about, by the group's rule", async () => {
    const board = await aBoard();
    const [member, other] = await Promise.all([
      aPerson('Rosalind', 'Franklin'),
      aPerson('Dorothy', 'Hodgkin'),
    ]);
    for (const person of [member, other]) await seat(board.id, person);
    const [applicant, elsewhere] = await asMigratorIn(t.tenantA.id, async (client) => [
      await addOrganisation(client, t.tenantA, { name: 'Synthetic Harbour Trust' }),
      await addOrganisation(client, t.tenantA, { name: 'Synthetic Elsewhere Ltd' }),
    ]);
    const interest = await answer<Interest & { organisationName: string | null }>(
      send('POST', INTERESTS, interestBody(member, { organisationId: applicant })),
      201,
    );
    expect(interest.organisationName).toBe('Synthetic Harbour Trust');
    // An interest that ended before the decision, and one in another organisation, never count.
    await answer(
      send(
        'POST',
        INTERESTS,
        interestBody(other, { organisationId: applicant, endedOn: '2026-11-15' }),
      ),
      201,
    );
    await answer(send('POST', INTERESTS, interestBody(other, { organisationId: elsewhere })), 201);
    const unknown = await answer<Problem>(
      send('POST', INTERESTS, interestBody(member, { organisationId: randomUUID() })),
      400,
    );
    expect(unknown.errors?.[0]?.message).toBe(governanceMessages.organisation);

    const voting = {
      votes: null,
      subjectIds: [applicant],
      namedVotes: [
        { personId: member, choice: 'for' },
        { personId: other, choice: 'for' },
      ],
    };
    const warned = await answer<Problem>(
      send('POST', DECISIONS, decisionBody(board.id, null, voting)),
      400,
    );
    expect(warned.errors).toEqual([
      { field: 'body.conflictsConfirmed', message: governanceMessages.conflictWarn },
    ]);

    const confirmed = await answer<Decision>(
      send(
        'POST',
        DECISIONS,
        decisionBody(board.id, null, { ...voting, conflictsConfirmed: true }),
      ),
      201,
    );
    expect(confirmed.subjects).toEqual([{ id: applicant, name: 'Synthetic Harbour Trust' }]);
    expect(
      new Map(confirmed.namedVotes.map((vote) => [vote.personId, vote.declaredInterest])),
    ).toEqual(
      new Map([
        [member, true],
        [other, false],
      ]),
    );
    const [recorded] = (await events(t.tenantA, 'governance.decision_record.recorded')).filter(
      (row) => row.entity_id === confirmed.id,
    );
    expect(recorded?.changes['governance.vote.conflict_interest_id']).toEqual({});

    // A vote was checked against the interest, so it is ended rather than removed.
    const weighed = await answer<Problem>(send('DELETE', `${INTERESTS}/${interest.id}`), 409);
    expect(weighed.detail).toBe(governanceRefusals.interestWeighed);

    const strict = await aBoard({ conflictRule: 'stop' });
    expect(strict).toMatchObject({ conflictRule: 'stop' });
    for (const person of [member, other]) await seat(strict.id, person);
    const stopped = await answer<Problem>(
      send(
        'POST',
        DECISIONS,
        decisionBody(strict.id, null, { ...voting, conflictsConfirmed: true }),
      ),
      400,
    );
    expect(stopped.errors).toEqual([
      { field: 'body.namedVotes', message: governanceMessages.conflictStop },
    ]);
    const recused = await answer<Decision>(
      send(
        'POST',
        DECISIONS,
        decisionBody(strict.id, null, {
          ...voting,
          namedVotes: [
            { personId: member, choice: 'recused' },
            { personId: other, choice: 'for' },
          ],
        }),
      ),
      201,
    );
    expect(recused.votes).toEqual({ for: 1, against: 0, abstained: 0 });
    expect(recused.namedVotes.find(({ personId }) => personId === member)).toMatchObject({
      choice: 'recused',
      declaredInterest: true,
    });

    // Correcting the decision to be about another organisation checks again.
    const moved = await answer<Decision>(
      send(
        'PUT',
        `${DECISIONS}/${confirmed.id}`,
        wording({ ...voting, subjectIds: [elsewhere], conflictsConfirmed: true }),
      ),
      200,
    );
    const flagged = new Map(moved.namedVotes.map((vote) => [vote.personId, vote.declaredInterest]));
    expect(flagged).toEqual(
      new Map([
        [member, false],
        [other, true],
      ]),
    );

    // Each organisation's record lists the decisions about it, with the group's name.
    const about = async (organisation: string) =>
      (
        await answer<{ decisions: { id: string; boardName: string }[] }>(
          send('GET', `${DECISIONS}?organisation=${organisation}`),
        )
      ).decisions;
    expect(await about(elsewhere)).toEqual([
      expect.objectContaining({ id: confirmed.id, boardName: board.name }),
    ]);
    // It moved away from the first organisation, so its record no longer lists it.
    expect((await about(applicant)).map(({ id }) => id)).not.toContain(confirmed.id);
  });
});

describe('governance across every group', () => {
  const aPerson = (given: string, family: string) =>
    asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { given_name: given, family_name: family }),
    );
  const seat = (boardId: string, personId: string, change: object = {}) =>
    answer<Seat & { termEndsOn: string | null }>(
      send('POST', `${BOARDS}/${boardId}/members`, seatBody(personId, change)),
      201,
    );
  // Dates near today, worked out here rather than in SQL.
  const fromToday = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  it('finds every decision of every group by its words or the organisation it is about', async () => {
    const word = `Synthetic${randomUUID().slice(0, 8)}`;
    const [board, other] = [await aBoard(), await aBoard()];
    const meeting = await aMeeting(board.id);
    const subject = await asMigratorIn(t.tenantA.id, (client) =>
      addOrganisation(client, t.tenantA, { name: `${word} Allotment Society` }),
    );
    const about = await answer<Decision>(
      send(
        'POST',
        DECISIONS,
        decisionBody(board.id, meeting.id, { subjectIds: [subject], decidedOn: '2026-10-01' }),
      ),
      201,
    );
    const titled = await answer<Decision>(
      send('POST', DECISIONS, decisionBody(other.id, null, { title: `Pause the ${word} round` })),
      201,
    );

    const register = (query: string, member: Member = t.adminA) =>
      answer<{ decisions: { id: string; boardName: string; subjects: unknown[] }[] }>(
        send('GET', `/console/decision-register?${query}`, undefined, member),
        200,
      );
    const found = await register(`q=${word.toLowerCase()}`, analyst);
    expect(found.decisions.map(({ id }) => id)).toEqual([titled.id, about.id]);
    expect(found.decisions[1]).toMatchObject({
      boardName: board.name,
      subjects: [{ id: subject, name: `${word} Allotment Society` }],
    });
    expect((await register(`q=${word}&boardId=${other.id}`)).decisions.map(({ id }) => id)).toEqual(
      [titled.id],
    );
    expect(
      (await register(`q=${word}&from=2026-11-01&to=2026-12-31`)).decisions.map(({ id }) => id),
    ).toEqual([titled.id]);
    expect(
      (
        await answer<{ decisions: unknown[] }>(
          t.send(t.managerB, 'GET', `/console/decision-register?q=${word}`),
          200,
        )
      ).decisions,
    ).toEqual([]);
  });

  it('records who came to a meeting and counts it for each member over the year', async () => {
    const board = await aBoard();
    const [chair, member, visitor, gone] = await Promise.all([
      aPerson('Mary', 'Anning'),
      aPerson('Elizabeth', 'Garrett'),
      aPerson('Ada', 'Lovelace'),
      aPerson('Florence', 'Nightingale'),
    ]);
    await seat(board.id, chair, { role: 'Chair' });
    await seat(board.id, member);
    // Left before the meeting, so not expected at it.
    await seat(board.id, gone, { endedOn: '2026-06-30' });
    const meeting = await aMeeting(board.id, { heldOn: fromToday(-14) });
    const url = `${MEETINGS}/${meeting.id}/attendance`;

    const expected = await answer<{ people: { personId: string; status: string | null }[] }>(
      send('GET', url, undefined, analyst),
      200,
    );
    expect(expected.people).toEqual([
      { personId: chair, personName: 'Mary Anning', role: 'Chair', status: null },
      { personId: member, personName: 'Elizabeth Garrett', role: 'Trustee', status: null },
    ]);

    const body = {
      attendance: [
        { personId: chair, status: 'present' },
        { personId: member, status: 'apologies' },
        { personId: visitor, status: 'present' },
      ],
    };
    expect((await send('PUT', url, body, analyst)).statusCode).toBe(403);
    const saved = await answer<{ people: { personId: string; role: string | null }[] }>(
      send('PUT', url, body, t.managerA),
      200,
    );
    expect(saved.people.map(({ personId, role }) => [personId, role])).toEqual([
      [chair, 'Chair'],
      [member, 'Trustee'],
      [visitor, null],
    ]);
    const [event] = (await events(t.tenantA, 'governance.meeting.attendance_recorded')).filter(
      (row) => row.entity_id === meeting.id,
    );
    expect(event).toBeDefined();

    // Saved from a copy that is out of date, it is refused, and the history says who was what.
    const statuses = ['absent', 'apologies', 'present'];
    await expectChecksItsCopy<{ updatedAt: string }>({
      read: () => answer(send('GET', url)),
      at: ({ updatedAt }) => updatedAt,
      save: (openedAt, turn) =>
        savingFrom(
          t,
          t.managerA,
          url,
        )(
          { attendance: [body.attendance[0], { personId: member, status: statuses[turn - 1] }] },
          openedAt,
        ),
    });
    const recorded = (await events(t.tenantA, 'governance.meeting.attendance_recorded')).filter(
      (row) => row.entity_id === meeting.id,
    );
    expect(recorded.map(({ changes }) => changes)).toContainEqual({
      'governance.meeting_attendance.status': {
        before: [`${member}: absent`],
        after: [`${member}: present`],
      },
    });
    expect(JSON.stringify(recorded)).not.toContain('Elizabeth Garrett');
    // Taking everybody out counts as a change as well.
    const full = await answer<{ updatedAt: string }>(send('GET', url));
    await answer(send('PUT', url, { attendance: [] }));
    await expectRecordChanged(savingFrom(t, t.managerA, url)(body, full.updatedAt));
    await answer(send('PUT', url, body, t.managerA));

    const [first] = (
      await answer<{ members: { id: string }[] }>(send('GET', `${BOARDS}/${board.id}/members`))
    ).members;
    await expectChecksItsCopy<{ members: { updatedAt: string }[] }>({
      read: () => answer(send('GET', `${BOARDS}/${board.id}/members`)),
      at: ({ members }) => members[0]?.updatedAt,
      save: (openedAt, turn) =>
        savingFrom(
          t,
          t.adminA,
          `${SEATS}/${first?.id ?? ''}`,
        )(
          { role: `Chair ${String(turn)}`, startedOn: null, endedOn: null, termEndsOn: null },
          openedAt,
        ),
    });

    const twice = await answer<Problem>(
      send('PUT', url, { attendance: [body.attendance[0], body.attendance[0]] }),
      400,
    );
    expect(twice.errors?.[0]?.message).toBe(governanceMessages.attendanceTwice);
    const stranger = await answer<Problem>(
      send('PUT', url, { attendance: [{ personId: randomUUID(), status: 'present' }] }),
      400,
    );
    expect(stranger.errors?.[0]?.message).toBe(governanceMessages.person);
    expectLooksMissing(
      await t.send(t.managerB, 'PUT', url, body),
      await t.send(t.managerB, 'PUT', `${MEETINGS}/${randomUUID()}/attendance`, body),
    );

    // A planned meeting does not count yet; once held it does.
    const yearly = `${BOARDS}/${board.id}/attendance`;
    expect(
      await answer<{ held: number }>(send('GET', yearly, undefined, analyst), 200),
    ).toMatchObject({ held: 0, people: [] });
    await answer(
      send('PUT', `${MEETINGS}/${meeting.id}`, held(meeting, { heldOn: fromToday(-14) })),
    );
    const counted = await answer<{
      held: number;
      people: { personId: string; present: number; apologies: number; absent: number }[];
    }>(send('GET', yearly, undefined, analyst), 200);
    expect(counted.held).toBe(1);
    expect(new Map(counted.people.map(({ personId, ...counts }) => [personId, counts]))).toEqual(
      new Map([
        [chair, { present: 1, apologies: 0, absent: 0 }],
        [member, { present: 0, apologies: 1, absent: 0 }],
        [visitor, { present: 1, apologies: 0, absent: 0 }],
      ]),
    );
  });

  it('marks no meeting held before its day', async () => {
    const board = await aBoard();
    const meeting = await aMeeting(board.id, { heldOn: fromToday(3) });
    const path = `${MEETINGS}/${meeting.id}`;
    const early = await answer<Problem>(
      send('PUT', path, held(meeting, { heldOn: fromToday(3) })),
      409,
    );
    expect(early.detail).toBe(governanceRefusals.notYetHeld);
    await answer(send('PUT', path, held(meeting, { heldOn: fromToday(0) })));
    const moved = await answer<Problem>(
      send('PUT', path, held(meeting, { heldOn: fromToday(3) })),
      409,
    );
    expect(moved.detail).toBe(governanceRefusals.notYetHeld);
  });

  it('warns of open seats whose term of office ends within 90 days, or has ended', async () => {
    const board = await aBoard();
    const [soon, past, later, closed] = await Promise.all([
      aPerson('Grace', 'Hopper'),
      aPerson('Hedy', 'Lamarr'),
      aPerson('Katherine', 'Johnson'),
      aPerson('Joan', 'Clarke'),
    ]);
    const near = await seat(board.id, soon, { termEndsOn: fromToday(30) });
    expect(near.termEndsOn).toBe(fromToday(30));
    const overdue = await seat(board.id, past, { termEndsOn: fromToday(-3) });
    await seat(board.id, later, { termEndsOn: fromToday(400) });
    await seat(board.id, closed, { termEndsOn: fromToday(-40), endedOn: fromToday(-40) });
    const backwards = await answer<Problem>(
      send(
        'POST',
        `${BOARDS}/${board.id}/members`,
        seatBody(soon, { startedOn: '2026-01-01', termEndsOn: '2025-12-31' }),
      ),
      400,
    );
    expect(backwards.errors?.[0]?.message).toBe(governanceMessages.termEnds);

    const ending = await answer<{
      seats: { id: string; boardName: string; daysLeft: number }[];
    }>(send('GET', '/console/terms-ending', undefined, analyst), 200);
    const mine = ending.seats.filter(({ boardName }) => boardName === board.name);
    expect(mine.map(({ id, daysLeft }) => [id, daysLeft])).toEqual([
      [overdue.id, -3],
      [near.id, 30],
    ]);
    expect(
      (
        await answer<{ seats: { boardName: string }[] }>(
          t.send(t.managerB, 'GET', '/console/terms-ending'),
          200,
        )
      ).seats.some(({ boardName }) => boardName === board.name),
    ).toBe(false);
  });

  it("opens on the next meetings, the meetings still to finish and this year's counts (#243)", async () => {
    type Line = { id: string; boardName: string; status: string; decisionCount: number };
    type Overview = {
      upcoming: Line[];
      unfinished: Line[];
      unfinishedCount: number;
      meetingsThisYear: number;
      decisionsThisYear: number;
    };
    const overview = () =>
      answer<Overview>(send('GET', '/console/governance-overview', undefined, analyst), 200);
    const before = await overview();

    const board = await aBoard();
    const next = await aMeeting(board.id, { heldOn: fromToday(0), title: 'Next meeting' });
    // Planned for a day long gone and never marked held: still to finish.
    const forgotten = await aMeeting(board.id, { heldOn: '2000-01-04' });
    const cancelled = await aMeeting(board.id, { heldOn: '2000-01-03' });
    await answer(
      send(
        'PUT',
        `${MEETINGS}/${cancelled.id}`,
        held(cancelled, { heldOn: '2000-01-03', status: 'cancelled', minutes: '' }),
      ),
    );
    const today = await aMeeting(board.id, { heldOn: fromToday(0) });
    await answer(send('PUT', `${MEETINGS}/${today.id}`, held(today, { heldOn: fromToday(0) })));
    await answer(send('POST', DECISIONS, decisionBody(board.id, today.id)), 201);

    const after = await overview();
    expect(after.upcoming.find(({ id }) => id === next.id)).toMatchObject({
      boardName: board.name,
      status: 'planned',
      decisionCount: 0,
    });
    expect(after.unfinished[0]).toMatchObject({ id: forgotten.id, status: 'planned' });
    expect(after.unfinished.some(({ id }) => id === cancelled.id)).toBe(false);
    expect(after.unfinishedCount).toBe(before.unfinishedCount + 2);
    expect(after.meetingsThisYear).toBe(before.meetingsThisYear + 1);
    expect(after.decisionsThisYear).toBe(before.decisionsThisYear + 1);

    // Approving the minutes finishes the meeting.
    await answer(send('POST', `${MEETINGS}/${today.id}/approve-minutes`));
    expect((await overview()).unfinishedCount).toBe(before.unfinishedCount + 1);
    expect(
      (
        await answer<Overview>(t.send(t.managerB, 'GET', '/console/governance-overview'), 200)
      ).unfinished.some(({ boardName }) => boardName === board.name),
    ).toBe(false);
  });
});
