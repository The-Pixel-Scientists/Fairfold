// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References for applicants (ADR 0117, migration 0532) through the whole API
// against the test database: an applicant names people before they send,
// staff ask one, and a referee with no account answers with the key from
// their email. Every name and address is invented.

import { randomUUID } from 'node:crypto';

import {
  MAX_REFEREE_LINKS,
  referenceMessages,
  referenceRefusals,
  referenceTasks,
  shippedReferenceQuestions as questions,
  type Application,
  type ApplicantRefereePage,
  type ApplicantReferenceList,
  type MyReferees,
  type ReferenceQuestions,
  type RoundEntry,
} from '@pixel-scientists/grants/contracts';
import { withTenant } from '@pixel-scientists/db';
import type { TaskList } from '@pixel-scientists/domain/tasks';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { refereeReminderJob, reminderScanJob } from '../src/reminders.ts';
import type { ModuleJob } from '../src/worker/registry.ts';
import { reviewAnswers } from './assessment-api.ts';
import { declined, PORTAL, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { switchModule } from './modules-on.ts';
import { answer, type Problem } from './programme-api.ts';
import type { Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 60_000 });

const LIST = '/console/reference-questions';

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41599', (database) => ({ database }));
}, 60_000);

beforeEach(() => {
  t.sent.length = 0;
});

afterEach(async () => {
  t.restore();
  await t.rows('DELETE FROM grants.reference_setting WHERE tenant_id = $1', [t.tenantA.id]);
});

afterAll(async () => {
  await t.close();
});

const refused = async (
  response: ReturnType<typeof t.send>,
  code: keyof typeof referenceRefusals,
  status = 409,
) => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(referenceRefusals[code]);
};

const referee = (change: object = {}) => ({
  name: 'Rowan Referee',
  email: `referee-${randomUUID()}@example.org`,
  capacity: 'A partner on their last project',
  ...change,
});
const named = (change: object = {}) => referee({ askFirst: false, ...change });

const listPath = (id: string, tail = '') => `/console/submissions/${id}/references${tail}`;
const staff = (
  method: 'GET' | 'POST' | 'DELETE',
  id: string,
  tail = '',
  body?: object,
  member: Member = t.managerA,
) => t.send(member, method, listPath(id, tail), body);
const ask = (id: string, change: object = {}) =>
  answer<ApplicantReferenceList>(
    staff('POST', id, '', referee({ applicantTold: true, ...change })),
    201,
  );
const listOf = (id: string) => answer<ApplicantReferenceList>(staff('GET', id));

const mine = (method: 'GET' | 'POST' | 'DELETE', id: string, tail = '', body?: object) =>
  t.send(t.ann, method, t.path(id, `/referees${tail}`), body, 'portal');

/** A request from a referee, who is signed in to nothing. */
const asReferee = (what: 'page' | 'answers' | 'refusal', body: object) =>
  t.send(
    undefined,
    'POST',
    `/public/applicant-references/${what}`,
    { openedOn: t.tenantA.slug, ...body },
    'portal',
  );

/** The key in the last email sent. */
const lastKey = (): string => {
  const key = /#token=(\S+)/.exec(t.sent.at(-1)?.text ?? '')?.[1];
  if (key === undefined) throw new Error('No link was sent.');
  return key;
};

const answers = (first = 'We ran a food bank together.') =>
  questions.map((_, index) => (index === 0 ? first : ''));

const expectClosed = async (key: string) => {
  expect((await asReferee('page', { key })).statusCode).toBe(404);
  expect((await asReferee('answers', { key, answers: answers() })).statusCode).toBe(404);
  expect((await asReferee('refusal', { key })).statusCode).toBe(404);
};

const aSubmission = async () => t.submission(await t.reviewRound());

/** A round that asks each applicant to name this many people, and a draft in it ready to send. */
async function aDraftNaming(refereesWanted: number) {
  const round = await t.reviewRound();
  const path = `/console/rounds/${round.open.round.id}/entry`;
  const entry = await answer<RoundEntry>(
    t.send(t.managerA, 'PUT', path, {
      access: 'open',
      interestRoundId: null,
      reapplyAfterMonths: null,
      refereesWanted,
    }),
  );
  expect(entry.refereesWanted).toBe(refereesWanted);
  const draft = await t.aDraft(t.ann, round.open.round.id);
  return t.saved(t.ann, draft, reviewAnswers);
}

describe('naming referees', () => {
  it('is asked for before an application is sent, and emails nobody', async () => {
    const draft = await aDraftNaming(2);
    expect(draft.referees).toEqual({ wanted: 2, named: 0 });
    const early = await t.submit(t.ann, draft);
    expect(early.statusCode).toBe(400);
    expect(early.json<Problem>().errors).toEqual([
      { field: 'referees', message: referenceMessages.required },
    ]);

    await answer(mine('POST', draft.id, '', named({ email: 'First@Example.org' })));
    await refused(mine('POST', draft.id, '', named({ email: 'FIRST@example.org' })), 'named', 400);
    // One mailbox, however its address is written (#1120).
    const again = named({ email: 'first+home@example.org' });
    await refused(mine('POST', draft.id, '', again), 'named', 400);
    expect((await t.submit(t.ann, draft)).statusCode).toBe(400);
    const two = await answer<MyReferees>(mine('POST', draft.id, '', named({ askFirst: true })));
    expect(two.referees).toMatchObject([
      { email: 'first@example.org', askFirst: false, asked: false },
      { askFirst: true, asked: false },
    ]);
    await refused(mine('POST', draft.id, '', named()), 'enough');
    await answer(t.submit(t.ann, draft));
    expect(t.sent.filter(({ to }) => to === 'first@example.org')).toEqual([]);

    const logged = await t.events('grants.named_referee.added', [two.referees[0]?.id ?? '']);
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toMatch(/Rowan|example\.org/i);
  });

  it('refuses the applicant’s own address, and is nobody else’s to see', async () => {
    const draft = await aDraftNaming(1);
    const own = { ...t.ann, email: 'ann@example.org' };
    const self = named({ email: 'Ann@example.org' });
    const asking = t.send(own, 'POST', t.path(draft.id, '/referees'), self, 'portal');
    await refused(asking, 'self', 400);
    const path = t.path(draft.id, '/referees');
    expect((await t.send(t.ben, 'GET', path, undefined, 'portal')).statusCode).toBe(404);
    expect((await t.send(t.ben, 'POST', path, named(), 'portal')).statusCode).toBe(404);
  });

  it('keeps who was named once it is sent, until one says no, and not once it is over', async () => {
    const draft = await aDraftNaming(1);
    const [early] = (await answer<MyReferees>(mine('POST', draft.id, '', named()))).referees;
    await answer(mine('DELETE', draft.id, `/${early?.id ?? ''}`));
    const [first] = (await answer<MyReferees>(mine('POST', draft.id, '', named()))).referees;
    const takeOut = (id = '') => mine('DELETE', draft.id, `/${id}`);
    await answer(t.submit(t.ann, draft));
    await refused(takeOut(first?.id), 'sent');

    const asked = await ask(draft.id, { email: first?.email });
    expect(asked.named).toEqual([]);
    expect(await answer(mine('GET', draft.id))).toMatchObject({
      referees: [{ asked: true, answer: null }],
    });
    await refused(takeOut(first?.id), 'asked');

    await answer(asReferee('refusal', { key: lastKey() }));
    expect(await answer(mine('GET', draft.id))).toMatchObject({
      referees: [{ asked: true, answer: 'declined' }],
    });
    await answer(takeOut(first?.id));
    const [next] = (await answer<MyReferees>(mine('POST', draft.id, '', named()))).referees;
    // Staff keep the record of who said no.
    expect(await listOf(draft.id)).toMatchObject({
      references: [{ state: 'declined' }],
      named: [{ id: next?.id }],
    });

    await ask(draft.id, { email: next?.email });
    await answer(asReferee('answers', { key: lastKey(), answers: answers('Only for staff.') }));
    const seen = await mine('GET', draft.id);
    expect(seen.json()).toMatchObject({ referees: [{ answer: 'given' }] });
    expect(seen.body).not.toContain('Only for staff.');
    await refused(takeOut(next?.id), 'asked');

    await answer(t.send(t.ann, 'POST', t.path(draft.id, '/withdraw'), undefined, 'portal'));
    await refused(takeOut(next?.id), 'over');
  });

  it('lets staff take out someone nobody has asked, even once it is over', async () => {
    const draft = await aDraftNaming(2);
    await answer(mine('POST', draft.id, '', named()));
    const two = await answer<MyReferees>(mine('POST', draft.id, '', named()));
    const [first, second] = two.referees;
    await answer(t.submit(t.ann, draft));
    const takeOut = (id = '', on = draft.id, member = t.managerA) =>
      t.send(member, 'DELETE', `/console/submissions/${on}/referees/${id}`);
    expect((await takeOut(first?.id, await aSubmission())).statusCode).toBe(404);
    expect((await takeOut(first?.id, draft.id, t.reviewerA)).statusCode).toBe(403);
    await ask(draft.id, { email: first?.email });
    await refused(takeOut(first?.id), 'asked');

    await answer(t.send(t.ann, 'POST', t.path(draft.id, '/withdraw'), undefined, 'portal'));
    const left = await answer<ApplicantReferenceList>(takeOut(second?.id));
    expect(left).toMatchObject({ named: [], references: [{ email: first?.email }] });
    expect(await t.events('grants.named_referee.removed', [second?.id ?? ''])).toHaveLength(1);
  });

  it('keeps an address staff corrected, and takes the name out with the reference', async () => {
    const draft = await aDraftNaming(1);
    const wrong = named({ email: `slip-${randomUUID()}@exmaple.org` });
    const [first] = (await answer<MyReferees>(mine('POST', draft.id, '', wrong))).referees;
    await answer(t.submit(t.ann, draft));

    const email = `right-${randomUUID()}@example.org`;
    const right = { name: ` ${wrong.name.toUpperCase()}`, email, namedRefereeId: first?.id };
    // An address the applicant never gave needs them to be told.
    const untold = referee({ ...right, applicantTold: false });
    await refused(staff('POST', draft.id, '', untold), 'told', 400);
    const asked = await ask(draft.id, right);
    expect(asked).toMatchObject({ named: [], references: [{ applicantTold: true }] });
    const held = await answer<MyReferees>(mine('GET', draft.id));
    expect(held.referees).toMatchObject([{ email, name: wrong.name, asked: true }]);

    const removed = await answer<ApplicantReferenceList>(
      staff('DELETE', draft.id, `/${asked.references[0]?.id ?? ''}`),
    );
    expect(removed).toMatchObject({ references: [], named: [] });
    expect(await answer(mine('GET', draft.id))).toMatchObject({ referees: [] });
    const kept = await t.rows(
      'SELECT id FROM grants.named_referee WHERE tenant_id = $1 AND application_id = $2',
      [t.tenantA.id, draft.id],
    );
    expect(kept).toEqual([]);
  });

  it('never takes a stranger for someone the applicant named', async () => {
    const draft = await aDraftNaming(1);
    const given = named();
    const [first] = (await answer<MyReferees>(mine('POST', draft.id, '', given))).referees;
    await answer(t.submit(t.ann, draft));

    const email = `stranger-${randomUUID()}@example.org`;
    const stranger = { name: 'Somebody Else', email, namedRefereeId: first?.id };
    await refused(
      staff('POST', draft.id, '', referee({ ...stranger, applicantTold: false })),
      'told',
      400,
    );
    const asked = await ask(draft.id, stranger);
    // Who they named is as they gave them, and still to be asked.
    expect(asked.named).toMatchObject([{ name: given.name, email: given.email }]);
    const { referees } = await answer<MyReferees>(mine('GET', draft.id));
    expect(referees).toMatchObject([{ email: given.email, asked: false }]);
    const written = t.sent.find(({ to }) => to === email);
    expect(written?.text).toContain('Open this link');
    expect(written?.text).not.toContain('gave your name');
  });

  it('never asks someone who works on the application, and says so', async () => {
    const id = await aSubmission();
    const [applicant] = await t.rows<{ email: string }>(
      `SELECT p.email FROM grants.application a
         JOIN party.person p ON p.tenant_id = a.tenant_id AND p.id = a.applicant_person_id
        WHERE a.tenant_id = $1 AND a.id = $2`,
      [t.tenantA.id, id],
    );
    const own = referee({ email: applicant?.email.toUpperCase() });
    await refused(staff('POST', id, '', own), 'applying', 400);
    // The same mailbox, with a tag on it.
    const tagged = referee({ email: applicant?.email.replace('@', '+referee@') });
    await refused(staff('POST', id, '', tagged), 'applying', 400);
  });

  it.each([
    'Sign in at https://example.test',
    'www.example.test',
    'rowan@example.test',
    'Rowan example.test',
  ])('does not take %s as a name', async (name) => {
    const answered = await staff('POST', await aSubmission(), '', referee({ name }));
    expect(answered.statusCode).toBe(400);
    expect(answered.json<Problem>().errors).toMatchObject([
      { field: 'body.name', message: referenceMessages.nameOnly },
    ]);
  });

  it('asks for nobody where the round does not', async () => {
    const id = await aSubmission();
    const application = await answer<Application>(
      t.send(t.ann, 'GET', t.path(id), undefined, 'portal'),
    );
    expect(application.referees).toEqual({ wanted: 0, named: 0 });
    await refused(mine('POST', id, '', named()), 'enough');
  });
});

describe('asking for a reference', () => {
  it('emails a link that does not say who it is about', async () => {
    const id = await aSubmission();
    const list = await ask(id, { email: 'Rowan.Referee@Example.org' });
    expect(list.questions).toEqual(questions);
    expect(list.references).toMatchObject([
      { name: 'Rowan Referee', email: 'rowan.referee@example.org', state: 'asked', asks: 1 },
    ]);
    const [email] = t.sent;
    expect(email?.to).toBe('rowan.referee@example.org');
    expect(email?.text).toContain(`${PORTAL}/${t.tenantA.slug}/applicant-reference#token=fcg_`);
    const page = await answer<ApplicantRefereePage>(asReferee('page', { key: lastKey() }));
    expect(page.applicant).not.toBe('');
    for (const about of [page.applicant, page.programme]) {
      expect(`${email?.subject ?? ''} ${email?.text ?? ''}`).not.toContain(about);
    }

    const [row] = await t.rows<{ held: string }>(
      'SELECT to_jsonb(r)::text AS held FROM grants.reference r WHERE r.application_id = $1',
      [id],
    );
    expect(row?.held).not.toContain(lastKey());
    const logged = await t.events('grants.reference.asked', [list.references[0]?.id ?? '']);
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toMatch(/Rowan|example\.org/i);
  });

  it('never says the applicant gave a name they did not, and needs them told', async () => {
    const id = await aSubmission();
    await refused(staff('POST', id, '', referee()), 'told', 400);
    await refused(staff('POST', id, '', referee({ applicantTold: false })), 'told', 400);
    expect(t.sent).toEqual([]);
    await ask(id);
    expect(t.sent[0]?.text).toContain('we would like to ask you about them');
    expect(t.sent[0]?.text).not.toContain('gave your name');
    const page = await answer<ApplicantRefereePage>(asReferee('page', { key: lastKey() }));
    expect(page.named).toBe(false);
  });

  it('asks who they named at once, unless they wanted to know first', async () => {
    const draft = await aDraftNaming(2);
    await answer(mine('POST', draft.id, '', named({ email: 'free@example.org' })));
    const first = named({ email: 'first-tell-me@example.org', askFirst: true });
    await answer(mine('POST', draft.id, '', first));
    await answer(t.submit(t.ann, draft));
    t.sent.length = 0;

    await answer(staff('POST', draft.id, '', referee({ email: 'Free@example.org' })), 201);
    expect(t.sent[0]?.text).toContain('gave your name');
    const page = await answer<ApplicantRefereePage>(asReferee('page', { key: lastKey() }));
    expect(page.named).toBe(true);
    const wary = referee({ email: 'first-tell-me@example.org' });
    await refused(staff('POST', draft.id, '', wary), 'told', 400);
    await answer(staff('POST', draft.id, '', { ...wary, applicantTold: true }), 201);
  });

  it('records nobody as asked when the email does not go', async () => {
    const id = await aSubmission();
    t.sendWith(() => Promise.resolve({ sent: false, retry: true, code: 'connection_failed' }));
    const told = referee({ applicantTold: true });
    expect((await staff('POST', id, '', told)).statusCode).toBe(503);
    expect((await listOf(id)).references).toEqual([]);
  });

  it('asks one address once, needs questions, and stops at a released decline', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await ask(id, { email: 'once@example.org' });
    await refused(staff('POST', id, '', referee({ email: 'ONCE@example.org' })), 'twice', 400);

    const saved = await answer<ReferenceQuestions>(
      t.send(t.managerA, 'PUT', LIST, { questions: [] }),
    );
    expect(saved).toMatchObject({ questions: [] });
    await refused(staff('POST', id, '', referee()), 'noQuestions');
    await answer(t.send(t.managerA, 'PUT', LIST, { questions: ['Would you fund them?'] }));
    const next = await ask(id);
    expect(next.questions).toEqual(['Would you fund them?']);
    // The one asked before keeps the questions they were sent.
    const [first] = t.sent;
    const key = /#token=(\S+)/.exec(first?.text ?? '')?.[1] ?? '';
    expect((await answer<ApplicantRefereePage>(asReferee('page', { key }))).questions).toEqual(
      questions,
    );

    await t.recorded(id, declined);
    expect((await listOf(id)).open).toBe(true);
    await answer(t.release(round.open.round.id));
    expect((await listOf(id)).open).toBe(false);
    await refused(staff('POST', id, '', referee()), 'over');
    await expectClosed(key);
  });

  it('says what the project is on the page and never in the email', async () => {
    const id = await aSubmission();
    const project = 'A weekly lunch club in the village hall.';
    const list = await ask(id, { project });
    expect(list.references).toMatchObject([{ project, remindedAt: null }]);
    expect(t.sent.at(-1)?.text).not.toContain('lunch club');
    const page = await answer<ApplicantRefereePage>(asReferee('page', { key: lastKey() }));
    expect(page).toMatchObject({ project });
    const long = await staff('POST', id, '', referee({ project: 'a'.repeat(301) }));
    expect(long.json<Problem>().errors).toEqual([
      { field: 'body.project', message: referenceMessages.projectTooLong },
    ]);
    // Nothing said is nothing shown.
    await ask(id);
    expect(await answer(asReferee('page', { key: lastKey() }))).toMatchObject({ project: '' });
  });

  it('is for members who process applications, never a reviewer', async () => {
    const round = await t.reviewRound();
    const id = await t.submission(round);
    await t.assign(round.review.id, [id], t.reviewerA);
    expect((await staff('GET', id, '', undefined, t.reviewerA)).statusCode).toBe(403);
    expect((await staff('POST', id, '', referee(), t.reviewerA)).statusCode).toBe(403);
    expect((await t.send(t.reviewerA, 'GET', LIST)).statusCode).toBe(403);
  });
});

describe('giving a reference', () => {
  it('shows the questions, takes one answer for good, and records who reads it', async () => {
    const id = await aSubmission();
    const { references } = await ask(id);
    const key = lastKey();
    const page = await answer<ApplicantRefereePage>(asReferee('page', { key }));
    expect(page).toMatchObject({ referee: 'Rowan Referee', questions });
    expect(page).not.toHaveProperty('capacity');

    const none = await asReferee('answers', { key, answers: questions.map(() => ' ') });
    expect(none.statusCode).toBe(400);
    expect(none.body).toContain(referenceMessages.oneAnswer);
    await refused(asReferee('answers', { key, answers: ['Too few'] }), 'changed');
    await answer(asReferee('answers', { key, answers: answers('Four good years.\nReliable.') }));
    await expectClosed(key);

    const [given] = (await listOf(id)).references;
    expect(given).toMatchObject({ id: references[0]?.id, state: 'given', linkEndsAt: null });
    expect(given?.answers).toEqual(
      questions.map((question, index) => ({
        question,
        answer: index === 0 ? 'Four good years.\nReliable.' : '',
      })),
    );
    expect(await t.events('grants.application.viewed', [id])).not.toEqual([]);
    await refused(staff('POST', id, `/${given?.id ?? ''}/link`), 'answered');
    const logged = await t.events<{ actor_id: string | null }>('grants.reference.given', [
      given?.id ?? '',
    ]);
    expect(logged).toMatchObject([{ actor_id: null }]);
    expect(JSON.stringify(logged)).not.toContain('Four good years');
    const portal = await t.send(t.ann, 'GET', t.path(id), undefined, 'portal');
    expect(portal.body).not.toContain('Four good years');
  });

  it('takes every answer at its longest, in any script', async () => {
    const id = await aSubmission();
    const many = Array.from({ length: 20 }, (_, index) => `Question ${String(index)}?`);
    await answer(t.send(t.managerA, 'PUT', LIST, { questions: many }));
    await ask(id);
    const long = many.map(() => '\u6f22'.repeat(4_000));
    const given = await asReferee('answers', { key: lastKey(), answers: long });
    expect(given.statusCode, given.body.slice(0, 200)).toBe(200);
  });

  it('takes no for an answer', async () => {
    const id = await aSubmission();
    await ask(id);
    const key = lastKey();
    await answer(asReferee('refusal', { key }));
    await expectClosed(key);
    expect((await listOf(id)).references).toMatchObject([{ state: 'declined', answers: [] }]);
  });

  it('gives whoever asked one task to read it, and another when somebody says no', async () => {
    const id = await aSubmission();
    const tasks = async () =>
      (await answer<TaskList>(t.send(t.managerA, 'GET', `/console/submissions/${id}/tasks`))).tasks;
    for (const first of ['Reliable.', 'Kind.']) {
      await ask(id);
      await answer(asReferee('answers', { key: lastKey(), answers: answers(first) }));
    }
    const mineToDo = { status: 'open', automatic: true, overdueDays: 0 };
    const assignee = { membershipId: t.managerA.membershipId };
    expect(await tasks()).toMatchObject([{ title: referenceTasks.given, assignee, ...mineToDo }]);
    await ask(id);
    await answer(asReferee('refusal', { key: lastKey() }));
    const now = await tasks();
    expect(now.map(({ title }) => title).toSorted()).toEqual(
      [referenceTasks.declined, referenceTasks.given].toSorted(),
    );
    expect(JSON.stringify(now)).not.toMatch(/Rowan|example\.org/);
    const logged = await t.events('grants.application.task_added', [id]);
    expect(logged).toHaveLength(2);
  });

  it('opens with the newest link alone, a few times over', async () => {
    const id = await aSubmission();
    const { references } = await ask(id);
    const first = lastKey();
    const again = `/${references[0]?.id ?? ''}/link`;
    const list = await answer<ApplicantReferenceList>(staff('POST', id, again));
    expect(list.references).toMatchObject([{ asks: 2, state: 'asked' }]);
    expect(t.sent[0]?.text).not.toContain('emailed you about this before');
    expect(t.sent[1]?.text).toContain('The link in that email has stopped working.');
    await expectClosed(first);
    expect((await asReferee('page', { key: lastKey() })).statusCode).toBe(200);
    for (let asks = 3; asks <= MAX_REFEREE_LINKS; asks += 1) await answer(staff('POST', id, again));
    await refused(staff('POST', id, again), 'links');
  });

  it.each([
    ['its time is up', 'UPDATE grants.reference SET expires_at = now() WHERE application_id = $1'],
    [
      'the tool is switched off',
      "UPDATE app.tenant_module SET enabled = false WHERE module = 'grants' AND $1::uuid IS NOT NULL",
    ],
  ])('stops once %s', async (_, statement) => {
    const id = await aSubmission();
    await ask(id);
    await t.rows(statement, [id]);
    try {
      await expectClosed(lastKey());
    } finally {
      await switchModule(t.tenantA, 'grants');
    }
  });

  it('is found only in the organisation the key was made in', async () => {
    await ask(await aSubmission());
    const key = lastKey();
    // The key's tenant is a claim: the same secret naming another organisation opens nothing.
    const bytes = Buffer.from(key.slice(4), 'base64url');
    Buffer.from(t.tenantB.id.replaceAll('-', ''), 'hex').copy(bytes);
    await expectClosed(`fcg_${bytes.toString('base64url')}`);
    // And a key for a job's referee is not one for an applicant's.
    await expectClosed(key.replace('fcg_', 'fcf_'));
    await expectClosed('fcg_nonsense');
    expect((await asReferee('page', { key })).statusCode).toBe(200);
  });

  it('belongs to one organisation’s page', async () => {
    await ask(await aSubmission());
    const key = lastKey();
    const elsewhere = { key, openedOn: t.tenantB.slug };

    expect((await asReferee('page', elsewhere)).statusCode).toBe(404);
    expect((await asReferee('answers', { ...elsewhere, answers: answers() })).statusCode).toBe(404);
    expect((await asReferee('refusal', elsewhere)).statusCode).toBe(404);
    // The page has to say whose it is.
    expect((await asReferee('page', { key, openedOn: undefined })).statusCode).toBe(400);
    expect((await asReferee('page', { key })).statusCode).toBe(200);
  });

  it('goes when a member removes it, and its link with it', async () => {
    const id = await aSubmission();
    const { references } = await ask(id);
    const key = lastKey();
    const tail = `/${references[0]?.id ?? ''}`;
    expect((await staff('DELETE', await aSubmission(), tail)).statusCode).toBe(404);
    expect((await answer<ApplicantReferenceList>(staff('DELETE', id, tail))).references).toEqual(
      [],
    );
    await expectClosed(key);
  });
});

/** Runs `job` as the worker does, over what is queued for it here. */
async function work(job: ModuleJob, given?: Record<string, unknown>): Promise<number> {
  const waiting =
    given === undefined
      ? await t.rows<{ data: Record<string, unknown> }>(
          "DELETE FROM pgboss.job WHERE name = $1 AND data->>'tenantId' = $2 RETURNING data",
          [job.queue.name, t.tenantA.id],
        )
      : [{ data: given }];
  for (const { data } of waiting) {
    const { requestId, causingUserId, ...rest } = data;
    delete rest.tenantId;
    await withTenant(t.worker, trustedTenantId(t.tenantA.id), (trx) =>
      job.handler(trx, {
        id: randomUUID(),
        data: rest,
        context: {
          sender: t.jobs,
          requestId: (requestId as string | undefined) ?? randomUUID(),
          causingUserId: (causingUserId as string | null | undefined) ?? null,
        },
      }),
    );
  }
  return waiting.length;
}
const scan = () => work(reminderScanJob(), { slot: randomUUID() });
const remind = () => work(refereeReminderJob({ sender: t.mail.sender }));

describe('reminding a referee', () => {
  /** Moves a link's last day, as time passing would. */
  const endsIn = (id: string, days: number) =>
    t.rows(
      'UPDATE grants.reference SET expires_at = now() + make_interval(days => $2) WHERE application_id = $1',
      [id, days],
    );
  /** Someone asked about a new application, whose link has this many days left. */
  async function waitingOn(days: number) {
    const id = await aSubmission();
    const { references } = await ask(id);
    const key = lastKey();
    await endsIn(id, days);
    t.sent.length = 0;
    return { id, key, email: references[0]?.email ?? '', referenceId: references[0]?.id ?? '' };
  }
  const remindedOf = async (id: string) => (await listOf(id)).references[0]?.remindedAt ?? null;
  const emailsTo = (address: string) => t.sent.filter(({ to }) => to === address);

  it('writes once, in the last week, and the link they have still works', async () => {
    const { id, key, email, referenceId } = await waitingOn(8);
    await scan();
    await remind();
    expect(emailsTo(email)).toEqual([]);

    await endsIn(id, 6);
    await scan();
    await remind();
    const [sent] = emailsTo(email);
    expect(sent?.subject).toMatch(/^Reminder: .+ would like a reference from you$/);
    expect(sent?.text).toMatch(/Your link is in that email/);
    // No key in it, and no word of who it is about.
    expect(sent?.text).not.toMatch(/#token|fcg_|https?:/);
    expect(await remindedOf(id)).not.toBeNull();
    expect(await t.events('grants.reference.reminded', [referenceId])).toHaveLength(1);
    expect((await asReferee('page', { key })).statusCode).toBe(200);

    await scan();
    await remind();
    expect(emailsTo(email)).toHaveLength(1);

    // A new link has a week of its own.
    const list = await answer<ApplicantReferenceList>(staff('POST', id, `/${referenceId}/link`));
    expect(list.references).toMatchObject([{ remindedAt: null }]);
  });

  it('leaves alone anyone who answered since, and an application that is over', async () => {
    const answeredOne = await waitingOn(5);
    const withdrawn = await waitingOn(5);
    await scan();
    await answer(asReferee('refusal', { key: answeredOne.key }));
    await answer(t.send(t.ann, 'POST', t.path(withdrawn.id, '/withdraw'), undefined, 'portal'));
    await remind();
    await scan();
    await remind();
    expect(emailsTo(answeredOne.email)).toEqual([]);
    expect(emailsTo(withdrawn.email)).toEqual([]);
  });

  it('tries again when the mail server cannot be reached, and not when it refuses', async () => {
    const { id } = await waitingOn(5);
    await scan();
    t.sendWith(() => Promise.resolve({ sent: false, code: 'connection_failed' }));
    await expect(remind()).rejects.toThrow();
    expect(await remindedOf(id)).toBeNull();
    t.restore();
    await scan();
    await remind();
    expect(await remindedOf(id)).not.toBeNull();

    const { id: refusing } = await waitingOn(5);
    await scan();
    t.sendWith(() => Promise.resolve({ sent: false, code: 'recipient_refused' }));
    await remind();
    t.restore();
    expect((await listOf(refusing)).references).toMatchObject([{ reminderFailed: true }]);
    await scan();
    expect(await remind()).toBe(0);
  });
});
