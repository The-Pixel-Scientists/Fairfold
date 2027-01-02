// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The registers and the trustees' own pages through the whole API against
// the test database (#394, ADR 0069): risks with every review kept, policies
// with one draft and an approval that never changes, incidents closed only
// once something was done, and a trustee let in by invitation who sees the
// groups they sit on and nobody else's.

import { randomUUID } from 'node:crypto';

import {
  governanceMessages,
  governanceRefusals,
  registerDefaults,
  type Incident,
  type IncidentList,
  type MeetingComments,
  type MeetingList,
  type OwnInterests,
  type Policy,
  type PolicyLibrary,
  type PolicyList,
  type PolicyToRead,
  type RegisterSettings,
  type Risk,
  type RiskList,
  type TrusteeAccessList,
  type TrusteeDecisions,
  type TrusteeHome,
  type TrusteeMeeting,
  type TrusteeMeetings,
} from '@pixel-scientists/governance/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { createFileService, loadFileSettings } from '../src/platform/files/index.ts';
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
import { expectRecordChanged } from './opened-at.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 60_000 });

const RISKS = '/console/board-risks';
const POLICIES = '/console/policies';
const INCIDENTS = '/console/incidents';
const SETTINGS = '/console/governance-settings';
const ACCESS = '/console/trustee-access';

interface Made {
  readonly id: string;
}

let t: ProgrammeApi;
let analyst: Member;
/** The last message sent to each address. */
const sent = new Map<string, string>();
let mailWorks = true;

beforeAll(async () => {
  t = await startProgrammeApi(
    '41431',
    {
      sender: {
        send: ({ to, text }) => {
          if (!mailWorks) return Promise.resolve({ sent: false, code: 'rejected' });
          sent.set(to, text);
          return Promise.resolve({ sent: true });
        },
      },
      portalOrigin: 'https://portal.example.org',
    },
    createFileService(loadFileSettings(process.env)),
  );
  await switchModule(t.tenantA, 'governance');
  await switchModule(t.tenantB, 'governance');
  analyst = await addMember(t.tenantA, 'console', 'analyst');
}, 60_000);

afterAll(async () => {
  // Older downs refuse while a membership holds a role they never knew.
  await rowsOf(
    t.tenantA,
    "UPDATE app.membership SET roles = '{reviewer}' WHERE roles && '{analyst,trustee}'",
    [],
  );
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member: Member = t.adminA) =>
  t.send(member, method, url, body);

/** Fresh sign-in, for a route that asks for step-up. */
const stepped = (method: Method, url: string, body?: unknown, member: Member = t.adminA) =>
  t.send(member, method, url, body, 'console', new Date());

const riskBody = (change: object = {}) => ({
  title: `Synthetic risk ${randomUUID()}`,
  description: '',
  category: 'Financial',
  ownerId: null,
  boardId: null,
  response: 'reduce',
  controls: '',
  targetLikelihood: null,
  targetImpact: null,
  identifiedOn: '2026-01-10',
  likelihood: 4,
  impact: 4,
  nextReviewOn: null,
  ...change,
});

const aRisk = (change: object = {}) =>
  answer<Risk>(send('POST', RISKS, riskBody(change), t.managerA), 201);

describe('the settings', () => {
  it('start as the usual words, and change what the register counts as high', async () => {
    const risk = await aRisk();
    expect(risk).toMatchObject({
      score: 16,
      band: 'high',
      settings: registerDefaults,
    });

    const input: RegisterSettings = {
      ...registerDefaults,
      highFrom: 20,
      likelihoodWords: ['1', '2', '3', '4', '5'],
    };
    expect((await send('PUT', SETTINGS, input, t.managerA)).statusCode).toBe(403);
    expect(await answer<RegisterSettings>(send('PUT', SETTINGS, input))).toEqual({
      ...input,
      updatedAt: expect.any(String) as string,
    });
    const [event] = await events(t.tenantA, 'governance.register_setting.changed');
    expect(event?.changes).toEqual({
      'governance.register_setting.high_from': { before: registerDefaults.highFrom, after: 20 },
      'governance.register_setting.likelihood_words': {
        before: registerDefaults.likelihoodWords.join('\n'),
        after: '1\n2\n3\n4\n5',
      },
    });
    expect(await answer<Risk>(send('GET', `${RISKS}/${risk.id}`))).toMatchObject({
      band: 'medium',
    });

    const problem = await answer<Problem>(
      send('PUT', SETTINGS, {
        ...input,
        mediumFrom: 20,
        likelihoodWords: ['a', 'A', 'b', 'c', 'd'],
      }),
      400,
    );
    expect(problem.errors?.map(({ message }) => message)).toContain(governanceMessages.wordsTwice);
    await answer(send('PUT', SETTINGS, registerDefaults));
  });
});

describe('risks', () => {
  it('keep every review, move with the latest, and set when they are next looked at', async () => {
    const risk = await aRisk({ ownerId: t.ada.membershipId, targetLikelihood: 2, targetImpact: 2 });
    expect(risk).toMatchObject({
      owner: { id: t.ada.membershipId, name: 'Ada Lovelace' },
      targetScore: 4,
      moved: 0,
      overdue: false,
    });
    expect(risk.nextReviewOn).not.toBeNull();

    const reviewed = await answer<Risk>(
      send(
        'POST',
        `${RISKS}/${risk.id}/review`,
        { likelihood: 2, impact: 4, note: 'Two signatories now.', nextReviewOn: null },
        t.managerA,
      ),
    );
    expect(reviewed).toMatchObject({ score: 8, band: 'medium', moved: -8, overdue: false });
    expect(reviewed.ratings.map(({ score, note }) => [score, note])).toEqual([
      [8, 'Two signatories now.'],
      [16, ''],
    ]);
    const [event] = (await events(t.tenantA, 'governance.risk.reviewed')).filter(
      (row) => row.entity_id === risk.id,
    );
    expect(JSON.stringify(event?.changes)).not.toContain('signatories');
  });

  it('are not judged again from a copy that somebody has reviewed since (#1213)', async () => {
    const risk = await aRisk();
    const review = (openedAt: string, impact: number) =>
      t.send(
        t.managerA,
        'POST',
        `${RISKS}/${risk.id}/review`,
        { likelihood: 2, impact, note: '', nextReviewOn: null },
        'console',
        null,
        randomUUID(),
        { 'opened-at': openedAt },
      );
    const first = await answer<Risk>(review(risk.updatedAt, 4));
    await expectRecordChanged(review(risk.updatedAt, 1));
    expect(await answer<Risk>(send('GET', `${RISKS}/${risk.id}`))).toEqual(first);
    expect(await answer<Risk>(review(first.updatedAt, 1))).toMatchObject({ score: 2 });
  });

  it('are listed highest first, filtered, and counted for the picture', async () => {
    const [high, low] = [
      await aRisk({ likelihood: 5, impact: 5 }),
      await aRisk({ likelihood: 1, impact: 1 }),
    ];
    const all = await answer<RiskList>(send('GET', RISKS));
    const at = (id: string) => all.risks.findIndex((risk) => risk.id === id);
    expect(at(high.id)).toBeLessThan(at(low.id));
    expect(all.figures.open).toBe(all.total);
    expect(all.picture).toHaveLength(12);
    const now = all.picture.at(-1);
    expect((now?.high ?? 0) + (now?.medium ?? 0) + (now?.low ?? 0)).toBe(all.figures.open);

    const square = await answer<RiskList>(send('GET', `${RISKS}?place=5-5`));
    expect(square.risks.map(({ id }) => id)).toEqual([high.id]);
    expect(square.figures).toEqual(all.figures);
    const nobody = await answer<RiskList>(
      send('GET', `${RISKS}?need=no_owner&search=${low.title}`),
    );
    expect(nobody.risks.map(({ id }) => id)).toEqual([low.id]);
  });

  it('keep the levels a past month was reported by when they change (#1090)', async () => {
    const before = await answer<RiskList>(send('GET', RISKS));
    const past = before.picture.slice(0, -1);
    const lastMonth = past.at(-1)?.on ?? '';
    // One high risk at the end of last month, which nobody has judged again since.
    const { id } = await aRisk({ likelihood: 4, impact: 4 });
    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'governance.risk_rating', {
        tenant_id: t.tenantA.id,
        risk_id: id,
        rated_on: lastMonth,
        likelihood: 4,
        impact: 4,
        rated_by: t.adminA.membershipId,
      }),
    );
    const told = await answer<RiskList>(send('GET', RISKS));
    expect(told.picture.at(-2)?.high).toBe((past.at(-1)?.high ?? 0) + 1);

    await answer(send('PUT', SETTINGS, { ...registerDefaults, highFrom: 25 }));
    const after = await answer<RiskList>(send('GET', RISKS));
    expect(after.picture.slice(0, -1)).toEqual(told.picture.slice(0, -1));
    expect(after.picture.at(-1)?.high).toBeLessThan(told.picture.at(-1)?.high ?? 0);
    expect(after.levelsChangedOn).toBe(after.today);
    await answer(send('PUT', SETTINGS, registerDefaults));
  });

  it('close with a reason, change no more while closed, and open again', async () => {
    const { id } = await aRisk();
    const unsaid = await answer<Problem>(
      send('POST', `${RISKS}/${id}/close`, { reason: ' ' }),
      400,
    );
    expect(unsaid.errors).toEqual([
      { field: 'body.reason', message: governanceMessages.closeReason },
    ]);
    const closed = await answer<Risk>(
      send('POST', `${RISKS}/${id}/close`, { reason: 'The lease has ended.' }),
    );
    expect(closed).toMatchObject({ closedReason: 'The lease has ended.' });
    expect(closed.closedOn).not.toBeNull();
    const refused = await answer<Problem>(
      send('POST', `${RISKS}/${id}/review`, {
        likelihood: 1,
        impact: 1,
        note: '',
        nextReviewOn: null,
      }),
      409,
    );
    expect(refused.detail).toBe(governanceRefusals.riskClosed);
    expect(await answer<Risk>(send('POST', `${RISKS}/${id}/reopen`))).toMatchObject({
      closedOn: null,
      closedReason: '',
    });
  });

  it('take actions as tasks, and read as missing to another tenant', async () => {
    const { id } = await aRisk();
    await answer(
      send(
        'POST',
        `${RISKS}/${id}/tasks`,
        {
          title: 'Get a second quote',
          detail: '',
          dueOn: '2027-01-31',
          assigneeId: t.managerA.membershipId,
        },
        t.managerA,
      ),
    );
    expect(await answer<Risk>(send('GET', `${RISKS}/${id}`))).toMatchObject({ openTasks: 1 });
    expectLooksMissing(
      await t.send(t.managerB, 'GET', `${RISKS}/${id}`),
      await t.send(t.managerB, 'GET', `${RISKS}/${randomUUID()}`),
    );
    expect((await send('POST', RISKS, riskBody(), analyst)).statusCode).toBe(403);
  });
});

const policyBody = (change: object = {}) => ({
  title: `Synthetic policy ${randomUUID()}`,
  summary: '',
  category: 'Finance',
  ownerId: null,
  boardId: null,
  reviewMonths: 12,
  nextReviewOn: null,
  staffRead: true,
  trusteesRead: false,
  ...change,
});

const today = () => new Date().toISOString().slice(0, 10);

/** A policy with one approved version of these words. */
async function aPolicy(change: object = {}, body = 'Two people sign every payment.') {
  const { id } = await answer<Policy>(send('POST', POLICIES, policyBody(change)), 201);
  await answer(send('PUT', `${POLICIES}/${id}/draft`, { body, fileId: null, changeNote: '' }));
  return answer<Policy>(
    send('POST', `${POLICIES}/${id}/approve`, {
      approvedOn: '2026-12-01',
      effectiveOn: '2026-12-01',
      decisionId: null,
    }),
  );
}

describe('policies', () => {
  it('come into force once approved, set their next review, and take a new draft for the next', async () => {
    const { id } = await answer<Policy>(send('POST', POLICIES, policyBody()), 201);
    const none = await answer<Problem>(
      send('POST', `${POLICIES}/${id}/approve`, {
        approvedOn: '2026-12-01',
        effectiveOn: '2026-12-01',
        decisionId: null,
      }),
      409,
    );
    expect(none.detail).toBe(governanceRefusals.noDraft);

    const drafted = await answer<Policy>(
      send('PUT', `${POLICIES}/${id}/draft`, { body: 'Words.', fileId: null, changeNote: '' }),
    );
    expect(drafted).toMatchObject({ draft: 1, inForce: null });
    const approved = await answer<Policy>(
      send('POST', `${POLICIES}/${id}/approve`, {
        approvedOn: '2026-12-01',
        effectiveOn: '2026-12-01',
        decisionId: null,
      }),
    );
    expect(approved).toMatchObject({
      draft: null,
      inForce: { number: 1, approvedOn: '2026-12-01' },
      nextReviewOn: '2027-12-01',
    });
    const next = await answer<Policy>(
      send('PUT', `${POLICIES}/${id}/draft`, { body: 'More.', fileId: null, changeNote: 'Added' }),
    );
    expect(next).toMatchObject({ draft: 2, inForce: { number: 1 } });
    const dropped = await answer<Policy>(send('DELETE', `${POLICIES}/${id}/draft`));
    expect(dropped.versions.map(({ number }) => number)).toEqual([1]);
  });

  it('take no version approved before the one it replaces (#1222)', async () => {
    const { id } = await aPolicy();
    await answer(
      send('PUT', `${POLICIES}/${id}/draft`, { body: 'Three do.', fileId: null, changeNote: '' }),
    );
    const approve = (on: string) =>
      send('POST', `${POLICIES}/${id}/approve`, {
        approvedOn: on,
        effectiveOn: on,
        decisionId: null,
      });
    const early = await answer<Problem>(approve('2026-11-30'), 400);
    expect(early.errors?.[0]).toEqual({
      field: 'body.approvedOn',
      message: governanceMessages.approvedBeforeLast,
    });
    expect(await answer<Policy>(approve('2026-12-01'))).toMatchObject({ inForce: { number: 2 } });
  });

  it('are read by the people asked, once each, and only the version in force', async () => {
    const policy = await aPolicy();
    const asked = policy.readers.map(({ membershipId }) => membershipId);
    expect(asked).toContain(t.reviewerA.membershipId);
    expect(asked).not.toContain(t.applicantA.membershipId);

    const library = await answer<PolicyLibrary>(
      send('GET', '/console/policy-library', undefined, t.reviewerA),
    );
    expect(library.policies.find(({ id }) => id === policy.id)).toMatchObject({
      asked: true,
      readAt: null,
    });
    const page = `/console/policy-library/${policy.id}`;
    const words = await answer<PolicyToRead>(send('GET', page, undefined, t.reviewerA));
    expect(words.body).toBe('Two people sign every payment.');

    const wrong = await answer<Problem>(
      send('POST', `${page}/read`, { versionId: randomUUID() }, t.reviewerA),
      409,
    );
    expect(wrong.detail).toBe(governanceRefusals.notInForce);
    for (let twice = 0; twice < 2; twice += 1) {
      const read = await answer<PolicyToRead>(
        send('POST', `${page}/read`, { versionId: words.versionId }, t.reviewerA),
      );
      expect(read.readAt).not.toBeNull();
    }
    const after = await answer<Policy>(send('GET', `${POLICIES}/${policy.id}`));
    expect(after.read).toBe(1);
    // Those still to read it come first.
    expect(after.readers.at(-1)).toMatchObject({ membershipId: t.reviewerA.membershipId });
    expect((await send('GET', `${POLICIES}/${policy.id}`, undefined, t.reviewerA)).statusCode).toBe(
      403,
    );
  });

  it('may be a file, scanned on the way in and sent to whoever may read the policy', async () => {
    const pdf = Buffer.from(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${randomUUID()}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    );
    const key = randomUUID();
    const post = () => t.upload(t.adminA, '/console/policy-files', 'Reserves.pdf', pdf, key);
    const file = await answer<Made>(post(), 201);
    expect((await answer<Made>(post(), 201)).id).toBe(file.id);

    const { id } = await answer<Policy>(send('POST', POLICIES, policyBody()), 201);
    await answer(
      send('PUT', `${POLICIES}/${id}/draft`, { body: '', fileId: file.id, changeNote: '' }),
    );
    const unread = await send('GET', `/console/policy-library/${id}/file`, undefined, t.reviewerA);
    expect(unread.statusCode).toBe(404);
    await answer(
      send('POST', `${POLICIES}/${id}/approve`, {
        approvedOn: '2026-12-01',
        effectiveOn: '2026-12-01',
        decisionId: null,
      }),
    );
    const got = await send('GET', `/console/policy-library/${id}/file`, undefined, t.reviewerA);
    expect(got.statusCode, got.body).toBe(200);
    expect(got.rawPayload.subarray(0, 8).toString()).toBe('%PDF-1.4');
  });

  it('retire for good, and are counted by what they need', async () => {
    const policy = await aPolicy();
    const before = await answer<PolicyList>(send('GET', POLICIES));
    expect(before.figures.current).toBeGreaterThan(0);
    const retired = await answer<Policy>(send('POST', `${POLICIES}/${policy.id}/retire`));
    expect(retired.retiredOn).not.toBeNull();
    const refused = await answer<Problem>(
      send('PUT', `${POLICIES}/${policy.id}`, policyBody({ title: policy.title })),
      409,
    );
    expect(refused.detail).toBe(governanceRefusals.policyRetired);
    const after = await answer<PolicyList>(send('GET', POLICIES));
    expect(after.figures.current).toBe(before.figures.current - 1);
    expect(after.policies.map(({ id }) => id)).not.toContain(policy.id);
  });
});

const incidentBody = (change: object = {}) => ({
  title: `Synthetic incident ${randomUUID()}`,
  kind: 'Service failure',
  severity: 3,
  happenedOn: '2026-11-20',
  reportedOn: '2026-11-21',
  description: 'The synthetic portal was down for an hour.',
  done: '',
  lessons: '',
  ownerId: null,
  riskId: null,
  ...change,
});

describe('incidents', () => {
  it('are kept from staff who do not deal with them, and each read is recorded', async () => {
    const { id } = await answer<Incident>(send('POST', INCIDENTS, incidentBody()), 201);
    for (const member of [t.managerA, t.reviewerA, analyst]) {
      expect((await send('GET', `${INCIDENTS}/${id}`, undefined, member)).statusCode).toBe(403);
    }
    await answer(send('GET', `${INCIDENTS}/${id}`));
    const reads = (await events(t.tenantA, 'governance.incident.viewed')).filter(
      (event) => event.entity_id === id,
    );
    expect(reads.length).toBeGreaterThan(0);
  });

  it('say who outside was told, and close only once something was done', async () => {
    const risk = await aRisk();
    const body = incidentBody({ riskId: risk.id });
    const { id } = await answer<Incident>(send('POST', INCIDENTS, body), 201);
    const told = await answer<Incident>(
      send('POST', `${INCIDENTS}/${id}/notices`, {
        told: 'Synthetic regulator',
        toldOn: '2026-11-22',
        reference: 'REF-1',
      }),
    );
    expect(told).toMatchObject({ told: 1, risk: { id: risk.id, name: risk.title } });
    const unfinished = await answer<Problem>(send('POST', `${INCIDENTS}/${id}/close`), 409);
    expect(unfinished.detail).toBe(governanceRefusals.incidentUnfinished);

    await answer(send('PUT', `${INCIDENTS}/${id}`, { ...body, done: 'Restarted it.' }));
    const closed = await answer<Incident>(send('POST', `${INCIDENTS}/${id}/close`));
    expect(closed.closedOn).not.toBeNull();
    const list = await answer<IncidentList>(send('GET', `${INCIDENTS}?need=no_lessons`));
    expect(list.incidents.map((incident) => incident.id)).toContain(id);
    expect(list.months).toHaveLength(12);
    const changed = await answer<Problem>(send('PUT', `${INCIDENTS}/${id}`, body), 409);
    expect(changed.detail).toBe(governanceRefusals.incidentClosed);
    expect(await answer<Incident>(send('POST', `${INCIDENTS}/${id}/reopen`))).toMatchObject({
      closedOn: null,
    });
  });
});

describe('what a member declares about themselves', () => {
  it('goes on the register under their own name, and is confirmed as a whole', async () => {
    const OWN = '/console/own-interests';
    const first = await answer<OwnInterests>(send('GET', OWN, undefined, t.reviewerA));
    expect(first).toMatchObject({ interests: [], confirmedOn: null });

    const declared = await answer<OwnInterests>(
      send(
        'POST',
        OWN,
        { nature: 'Family member', summary: 'Works for a synthetic charity.' },
        t.reviewerA,
      ),
    );
    expect(declared.interests).toHaveLength(1);
    const [interest] = declared.interests;
    // Nobody ends another person's.
    expect(
      (await send('POST', `${OWN}/${interest?.id ?? ''}/end`, undefined, analyst)).statusCode,
    ).toBe(404);
    const confirmed = await answer<OwnInterests>(
      send('POST', `${OWN}/confirm`, undefined, t.reviewerA),
    );
    expect(confirmed.confirmedOn).not.toBeNull();
    expect(confirmed.dueOn).not.toBeNull();

    const register = await answer<{ interests: { id: string }[] }>(
      send('GET', '/console/declared-interests'),
    );
    expect(register.interests.map(({ id }) => id)).toContain(interest?.id);
    const ended = await answer<OwnInterests>(
      send('POST', `${OWN}/${interest?.id ?? ''}/end`, undefined, t.reviewerA),
    );
    expect(ended.interests[0]?.endedOn).not.toBeNull();
  });
});

describe("a trustee's own pages", () => {
  /** Two groups, a trustee who sits on the first, and a meeting of each. */
  async function setUp(email: string) {
    const board = () =>
      answer<Made>(
        send('POST', '/console/boards', {
          name: `Synthetic board ${randomUUID()}`,
          kind: 'Board',
          parentId: null,
          description: '',
          quorum: null,
        }),
        201,
      );
    const [theirs, another] = [await board(), await board()];
    const person = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { given_name: 'Mary', family_name: 'Seacole' }),
    );
    await answer(
      send('POST', `/console/boards/${theirs.id}/members`, {
        personId: person,
        role: 'Trustee',
        startedOn: '2026-01-01',
        endedOn: null,
        termEndsOn: null,
      }),
      201,
    );
    const meeting = (boardId: string) =>
      answer<Made>(
        send('POST', '/console/board-meetings', {
          boardId,
          title: 'Quarterly meeting',
          heldOn: today(),
          location: '',
          agenda: [{ title: 'Accounts', notes: 'To approve.' }],
        }),
        201,
      );
    const account = { ...(await addMember(t.tenantA, 'portal', 'applicant')), email };
    return {
      person,
      account,
      theirs,
      own: await meeting(theirs.id),
      other: await meeting(another.id),
      another,
    };
  }

  const tokenIn = (email: string) => /#token=(\S+)/.exec(sent.get(email) ?? '')?.[1] ?? '';
  const standing = async (person: string) =>
    (await answer<TrusteeAccessList>(send('GET', ACCESS))).people.find(
      ({ personId }) => personId === person,
    );

  it('open by invitation to the address it was sent to, once, and close when access ends', async () => {
    const email = `mary-${randomUUID()}@example.org`;
    const { person, account, own } = await setUp(email);
    expect(await standing(person)).toMatchObject({ status: 'none', confirmationDue: true });
    const invite = { personId: person, email };
    // Letting someone in asks for a fresh sign-in, and only administrators may.
    expect((await send('POST', ACCESS, invite)).statusCode).toBe(403);
    expect((await stepped('POST', ACCESS, invite, t.managerA)).statusCode).toBe(403);

    mailWorks = false;
    expect((await stepped('POST', ACCESS, invite)).statusCode).toBe(503);
    mailWorks = true;
    expect(await standing(person)).toMatchObject({ status: 'none' });

    await answer(stepped('POST', ACCESS, invite));
    expect(await standing(person)).toMatchObject({ status: 'invited', email });
    const token = tokenIn(email);
    expect(token).not.toBe('');
    expect((await send('GET', '/portal/board', undefined, account)).statusCode).toBe(403);

    const stranger = { ...t.applicantA, email: 'someone-else@example.org' };
    const refused = await answer<Problem>(
      send('POST', '/portal/board/join', { token }, stranger),
      409,
    );
    expect(refused.detail).toBe(governanceRefusals.invitation);
    await answer(send('POST', '/portal/board/join', { token }, account));
    const again = await answer<Problem>(
      send('POST', '/portal/board/join', { token }, account),
      409,
    );
    expect(again.detail).toBe(governanceRefusals.invitation);

    expect(
      await answer<TrusteeHome>(send('GET', '/portal/board', undefined, account)),
    ).toMatchObject({ boards: [{ role: 'Trustee' }], upcoming: [{ title: 'Quarterly meeting' }] });
    // Leaving the team, which they were in as well, leaves their board pages (#1199).
    const setTo = (status: string, roles: string[]) =>
      rowsOf(
        t.tenantA,
        'UPDATE app.membership SET status = $2, roles = $3 WHERE id = $1 RETURNING 1',
        [account.membershipId, status, roles],
      );
    for (const status of ['suspended', 'removed']) {
      await setTo(status, ['applicant', 'trustee', 'reviewer']);
      await answer(send('GET', '/portal/board', undefined, account));
      await answer(send('GET', `/portal/board/meetings/${own.id}`, undefined, account));
    }
    await setTo('active', ['applicant', 'trustee']);
    const access = await standing(person);
    expect(access).toMatchObject({ status: 'active' });
    await answer(stepped('POST', `${ACCESS}/${access?.accessId ?? ''}/end`));
    expect([403, 404]).toContain(
      (await send('GET', '/portal/board', undefined, account)).statusCode,
    );
    const [row] = await rowsOf<{ roles: string[] }>(
      t.tenantA,
      'SELECT roles FROM app.membership WHERE id = $1',
      [account.membershipId],
    );
    expect(row?.roles).toEqual(['applicant']);
  });

  it('take questions about a meeting until its minutes are approved', async () => {
    const email = `mary-${randomUUID()}@example.org`;
    const { person, account, theirs, own, other } = await setUp(email);
    await answer(stepped('POST', ACCESS, { personId: person, email }));
    await answer(send('POST', '/portal/board/join', { token: tokenIn(email) }, account));
    const [console, portal] = [
      `/console/board-meetings/${own.id}/comments`,
      `/portal/board/meetings/${own.id}`,
    ];
    const ask = (text: string, path = `${portal}/comments`) =>
      send('POST', path, { text }, account);

    expect((await ask('')).statusCode).toBe(400);
    const asked = await answer<TrusteeMeeting>(ask('Where are the reserves?'));
    expect(asked).toMatchObject({
      takesComments: true,
      comments: [
        { name: 'Mary Seacole', staff: false, own: true, text: 'Where are the reserves?' },
      ],
    });
    expect(await answer<MeetingComments>(send('POST', console, { text: 'Note 9.' }))).toMatchObject(
      {
        open: true,
        comments: [
          { name: 'Mary Seacole', staff: false },
          { staff: true, text: 'Note 9.' },
        ],
      },
    );
    const { meetings } = await answer<MeetingList>(
      send('GET', `/console/boards/${theirs.id}/meetings`),
    );
    expect(meetings).toMatchObject([{ id: own.id, commentCount: 2 }]);

    expectLooksMissing(
      await ask('Hello.', `/portal/board/meetings/${other.id}/comments`),
      await ask('Hello.', `/portal/board/meetings/${randomUUID()}/comments`),
    );

    await answer(
      send('PUT', `/console/board-meetings/${own.id}`, {
        title: 'Quarterly meeting',
        heldOn: today(),
        location: '',
        agenda: [],
        status: 'held',
        minutes: 'Agreed.',
      }),
    );
    await answer(send('POST', `/console/board-meetings/${own.id}/approve-minutes`));
    const refused = await answer<Problem>(ask('One more thing.'), 409);
    expect(refused.detail).toBe(governanceRefusals.noMoreComments);
    expect((await send('POST', console, { text: 'And another.' })).statusCode).toBe(409);
    expect(await answer<TrusteeMeeting>(send('GET', portal, undefined, account))).toMatchObject({
      takesComments: false,
      comments: [{ own: true }, { own: false }],
    });
    const said = await rowsOf<{ changes: unknown }>(
      t.tenantA,
      "SELECT changes FROM app.audit_event WHERE action LIKE 'governance.meeting%comment%'",
    );
    expect(said).toHaveLength(2);
    expect(JSON.stringify(said)).not.toContain('reserves');
  });

  it('show their own groups, hold back draft minutes and how people voted, and miss every other group', async () => {
    const email = `mary-${randomUUID()}@example.org`;
    const { person, account, theirs, own, other, another } = await setUp(email);
    await answer(stepped('POST', ACCESS, { personId: person, email }));
    await answer(send('POST', '/portal/board/join', { token: tokenIn(email) }, account));

    await answer(
      send('PUT', `/console/board-meetings/${own.id}`, {
        title: 'Quarterly meeting',
        heldOn: today(),
        location: '',
        agenda: [{ title: 'Accounts', notes: 'To approve.' }],
        status: 'held',
        minutes: 'Draft words nobody has agreed.',
      }),
    );
    const decide = (boardId: string, meetingId: string) =>
      answer<Made>(
        send('POST', '/console/board-decisions', {
          boardId,
          meetingId,
          title: 'Approve the accounts',
          text: 'Approved as drafted.',
          outcome: 'Approved',
          decidedOn: today(),
          votes: null,
          namedVotes: [],
        }),
        201,
      );
    const [ours, theirsNot] = [await decide(theirs.id, own.id), await decide(another.id, other.id)];

    const mine = await answer<TrusteeMeeting>(
      send('GET', `/portal/board/meetings/${own.id}`, undefined, account),
    );
    expect(mine).toMatchObject({ minutes: null, agenda: [{ title: 'Accounts' }] });
    expect(JSON.stringify(mine)).not.toContain('Draft words');
    expect(mine.recorded.map(({ id }) => id)).toEqual([ours.id]);
    await answer(send('POST', `/console/board-meetings/${own.id}/approve-minutes`));
    expect(
      await answer<TrusteeMeeting>(
        send('GET', `/portal/board/meetings/${own.id}`, undefined, account),
      ),
    ).toMatchObject({ minutes: 'Draft words nobody has agreed.' });

    for (const path of ['', '/pack']) {
      expectLooksMissing(
        await send('GET', `/portal/board/meetings/${other.id}${path}`, undefined, account),
        await send('GET', `/portal/board/meetings/${randomUUID()}${path}`, undefined, account),
      );
    }
    const pack = await send('GET', `/portal/board/meetings/${own.id}/pack`, undefined, account);
    expect(pack.statusCode, pack.body.slice(0, 300)).toBe(200);
    expect(pack.headers['content-type']).toContain('application/pdf');

    const meetings = await answer<TrusteeMeetings>(
      send('GET', '/portal/board/meetings', undefined, account),
    );
    expect(meetings.meetings.map(({ id }) => id)).toEqual([own.id]);
    const decisions = await answer<TrusteeDecisions>(
      send('GET', '/portal/board/decisions', undefined, account),
    );
    expect(decisions.decisions.map(({ id }) => id)).toEqual([ours.id]);
    expect(decisions.decisions.map(({ id }) => id)).not.toContain(theirsNot.id);
  });

  it('take their declarations and the policies trustees are asked to read', async () => {
    const email = `mary-${randomUUID()}@example.org`;
    const { person, account } = await setUp(email);
    await answer(stepped('POST', ACCESS, { personId: person, email }));
    await answer(send('POST', '/portal/board/join', { token: tokenIn(email) }, account));
    const policy = await aPolicy({ staffRead: false, trusteesRead: true });

    const declared = await answer<OwnInterests>(
      send(
        'POST',
        '/portal/board/interests',
        { nature: 'Trustee elsewhere', summary: 'Sits on a synthetic charity.' },
        account,
      ),
    );
    expect(declared.interests).toHaveLength(1);
    await answer(send('POST', '/portal/board/interests/confirm', undefined, account));
    const words = await answer<PolicyToRead>(
      send('GET', `/portal/board/policies/${policy.id}`, undefined, account),
    );
    await answer(
      send(
        'POST',
        `/portal/board/policies/${policy.id}/read`,
        { versionId: words.versionId },
        account,
      ),
    );
    const home = await answer<TrusteeHome>(send('GET', '/portal/board', undefined, account));
    expect(home).toMatchObject({ interests: 1, confirmationDue: false });
    expect(await standing(person)).toMatchObject({ interests: 1, confirmationDue: false });

    // The register holds it about the person on the board, not a second record of them.
    const [row] = await rowsOf<{ person_id: string }>(
      t.tenantA,
      'SELECT person_id FROM governance.declared_interest WHERE id = $1',
      [declared.interests[0]?.id],
    );
    expect(row?.person_id).toBe(person);
  });
});
