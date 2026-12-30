// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References through the whole API against the test database (ADR 0095):
// staff ask, a referee with no account answers with the key from their
// email, and nothing else opens it. Every name and address is invented.

import { randomUUID } from 'node:crypto';

import {
  MAX_ASKS,
  peopleMessages,
  peopleRefusals,
  suggestedSettings,
  type CandidatePage,
  type Overview,
  type RefereePage,
  type ReferenceList,
  type Settings,
  type SettingsInput,
} from '@pixel-scientists/people/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow, type TestTenant } from '../../../packages/db/test/tenants.ts';
import type { Email } from '../src/email/sender.ts';
import { addActor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import { events, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

const BASE = '/console/recruitment';
const PORTAL = 'https://portal.example.org';

let t: ProgrammeApi;
let recruiter: Member;
let reader: Member;
let vacancyId: string;
let offerStage: string;
const sent: Email[] = [];
let mailWorks = true;

const staff = async (tenant: TestTenant, role: string): Promise<Member> => {
  const actor = await addActor(tenant, [role]);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

const send = (
  method: 'GET' | 'POST' | 'DELETE' | 'PUT',
  path: string,
  body?: unknown,
  member: Member = recruiter,
) => t.send(member, method, `${BASE}${path}`, body, 'console', new Date());

/** A request from a referee, who is signed in to nothing, from the page of the organisation that asked. */
const asReferee = (what: 'page' | 'answers' | 'refusal', body: object) =>
  t.send(
    undefined,
    'POST',
    `/public/references/${what}`,
    { openedOn: t.tenantA.slug, ...body },
    'portal',
  );

const refused = async (
  response: ReturnType<typeof t.send>,
  code: keyof typeof peopleRefusals,
  status = 409,
) => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(peopleRefusals[code]);
};

/** Someone at the offer stage, whose references are wanted. */
const aCandidate = (family = 'Candidate') =>
  asMigratorIn(t.tenantA.id, async (client) => {
    const person = await addPerson(client, t.tenantA, {
      given_name: 'Synthetic',
      family_name: family,
    });
    const {
      rows: [last],
    } = await client.query<{ next: number }>(
      'SELECT coalesce(max(number), 0) + 1 AS next FROM people.candidate WHERE vacancy_id = $1',
      [vacancyId],
    );
    return insertRow(client, 'people.candidate', {
      tenant_id: t.tenantA.id,
      vacancy_id: vacancyId,
      number: last?.next,
      person_id: person,
      source: 'staff',
      stage_id: offerStage,
      created_by: recruiter.membershipId,
      updated_by: recruiter.membershipId,
    });
  });

const referee = (change: object = {}) => ({
  name: 'Rowan Referee',
  email: `referee-${randomUUID()}@example.org`,
  capacity: 'Their last manager',
  ...change,
});

const ask = (candidateId: string, change: object = {}) =>
  answer<ReferenceList>(
    send('POST', `/candidates/${candidateId}/references`, referee(change)),
    201,
  );

const listOf = (candidateId: string) =>
  answer<ReferenceList>(send('GET', `/candidates/${candidateId}/references`));

/** The key in the last email sent. */
const lastKey = (): string => {
  const key = /#token=(\S+)/.exec(sent.at(-1)?.text ?? '')?.[1];
  if (key === undefined) throw new Error('No link was sent.');
  return key;
};

const questions = suggestedSettings.lists
  .filter(({ list }) => list === 'reference')
  .map(({ name }) => name);
const answers = (first = 'We worked together for four years.') =>
  questions.map((_, index) => (index === 0 ? first : ''));

const expectClosed = async (key: string) => {
  expect((await asReferee('page', { key })).statusCode).toBe(404);
  expect((await asReferee('answers', { key, answers: answers() })).statusCode).toBe(404);
  expect((await asReferee('refusal', { key })).statusCode).toBe(404);
};

beforeAll(async () => {
  t = await startProgrammeApi(
    '41497',
    {
      sender: {
        send: (email) => {
          if (!mailWorks) {
            return Promise.resolve({ sent: false, retry: true, code: 'connection_failed' });
          }
          sent.push(email);
          return Promise.resolve({ sent: true });
        },
      },
      portalOrigin: PORTAL,
    },
    undefined,
    (database) => ({ database }),
  );
  await switchModule(t.tenantA, 'people');
  recruiter = await staff(t.tenantA, 'recruiter');
  reader = await staff(t.tenantA, 'reviewer');
  const settings = await answer<Settings>(send('POST', '/settings'));
  offerStage = settings.stages.find(({ kind }) => kind === 'offer')?.id ?? '';
  vacancyId = await asMigratorIn(t.tenantA.id, (client) =>
    insertRow(client, 'people.vacancy', {
      tenant_id: t.tenantA.id,
      title: 'Community organiser',
      summary: 'Bring neighbours together.',
      status: 'closed',
      opened_at: new Date('2026-01-01T09:00:00Z'),
      closed_at: new Date('2026-02-01T09:00:00Z'),
      blind: false,
      scorers_needed: 1,
      score_words: ['No', 'Yes'],
      lead_membership_id: recruiter.membershipId,
      created_by: recruiter.membershipId,
      updated_by: recruiter.membershipId,
    }),
  );
}, 60_000);

beforeEach(() => {
  mailWorks = true;
  sent.length = 0;
});

afterAll(async () => {
  await t.close();
});

describe('asking for a reference', () => {
  it('emails a link that says nothing of who it is about', async () => {
    const candidateId = await aCandidate('Quillfeather');
    const list = await ask(candidateId, { email: 'Rowan.Referee@Example.org' });
    expect(list.questions).toEqual(questions);
    expect(list.references).toMatchObject([
      {
        name: 'Rowan Referee',
        email: 'rowan.referee@example.org',
        capacity: 'Their last manager',
        state: 'asked',
        asks: 1,
        answers: [],
      },
    ]);
    const [email] = sent;
    expect(email?.to).toBe('rowan.referee@example.org');
    expect(email?.text).toContain(`${PORTAL}/${t.tenantA.slug}/reference#token=fcf_`);
    expect(`${email?.subject ?? ''} ${email?.text ?? ''}`).not.toMatch(/Quillfeather|organiser/);

    // The key is kept as its hash alone, and the audit log holds no name or address.
    const [row] = await rowsOf<{ held: string }>(
      t.tenantA,
      'SELECT to_jsonb(r)::text AS held FROM people.reference r WHERE r.candidate_id = $1',
      [candidateId],
    );
    expect(row?.held).toContain('Rowan Referee');
    expect(row?.held).not.toContain(lastKey());
    const logged = await events(t.tenantA, 'people.reference.asked');
    expect(logged.map((event) => event.entity_id)).toContain(list.references[0]?.id);
    expect(JSON.stringify(logged)).not.toMatch(/Rowan|example\.org/i);
  });

  it.each([
    'Rowan https://example.test',
    'www.example.test',
    'rowan@example.test',
    'Rowan example.test',
  ])('does not take %s as a name', async (name) => {
    const candidateId = await aCandidate();
    const answered = await send('POST', `/candidates/${candidateId}/references`, referee({ name }));
    expect(answered.statusCode).toBe(400);
    expect(answered.json<{ errors: unknown[] }>().errors).toMatchObject([
      { field: 'body.name', message: peopleMessages.refereeNameOnly },
    ]);
    expect((await listOf(candidateId)).references).toEqual([]);
  });

  it('greets a referee by a name of an ordinary length', async () => {
    await ask(await aCandidate(), { name: 'Dr. Rowan Referee' });
    expect(sent.at(-1)?.text.startsWith('Hello Dr. Rowan Referee,\n')).toBe(true);
    await ask(await aCandidate(), { name: `Rowan ${'Referee '.repeat(12)}`.trim() });
    expect(sent.at(-1)?.text.startsWith('Hello,\n')).toBe(true);
  });

  it('records nobody as asked when the email does not go', async () => {
    const candidateId = await aCandidate();
    mailWorks = false;
    const failed = await send('POST', `/candidates/${candidateId}/references`, referee());
    expect(failed.statusCode).toBe(503);
    expect((await listOf(candidateId)).references).toEqual([]);
  });

  it('asks one address once, someone still in it, and needs questions', async () => {
    const candidateId = await aCandidate();
    await ask(candidateId, { email: 'once@example.org' });
    await refused(
      send('POST', `/candidates/${candidateId}/references`, referee({ email: 'ONCE@example.org' })),
      'refereeTwice',
      400,
    );
    const over = await aCandidate();
    await rowsOf(
      t.tenantA,
      `UPDATE people.candidate SET ended_at = now(), stage_id =
         (SELECT id FROM people.stage WHERE kind = 'withdrawn' LIMIT 1) WHERE id = $1`,
      [over],
    );
    await refused(send('POST', `/candidates/${over}/references`, referee()), 'ended');

    const settings = await answer<Settings>(send('GET', '/settings'));
    const { rules, stages, lists } = settings;
    const save = (kept: SettingsInput['lists']) =>
      answer<Settings>(
        send('PUT', '/settings', {
          rules,
          stages: stages.map(({ id, name, kind, portalWords }) => ({
            id,
            name,
            kind,
            portalWords,
          })),
          lists: kept.map(({ id, list, name }) => ({ id, list, name })),
        }),
      );
    await save(lists.filter(({ list }) => list !== 'reference'));
    await refused(
      send('POST', `/candidates/${candidateId}/references`, referee()),
      'referenceQuestions',
    );
    // One taken out does not come back, so these are new.
    await save(lists.map((item) => (item.list === 'reference' ? { ...item, id: null } : item)));
  });

  it('is for members who manage candidates', async () => {
    const candidateId = await aCandidate();
    const path = `/candidates/${candidateId}/references`;
    expect((await send('GET', path, undefined, reader)).statusCode).toBe(403);
    expect((await send('POST', path, referee(), reader)).statusCode).toBe(403);
  });
});

describe('giving a reference', () => {
  it('shows the questions as they were asked, and takes one answer for good', async () => {
    const candidateId = await aCandidate('Marlowe');
    const { references } = await ask(candidateId);
    const key = lastKey();
    const page = await answer<RefereePage>(asReferee('page', { key }));
    expect(page).toMatchObject({
      referee: 'Rowan Referee',
      candidate: 'Synthetic Marlowe',
      job: 'Community organiser',
      questions,
    });
    expect(page).not.toHaveProperty('capacity');

    const none = await asReferee('answers', { key, answers: questions.map(() => ' ') });
    expect(none.statusCode).toBe(400);
    expect(none.body).toContain(peopleMessages.oneAnswer);
    await refused(asReferee('answers', { key, answers: ['Too few'] }), 'referenceChanged');

    await answer(
      asReferee('answers', { key, answers: answers('Four good years.\nI would again.') }),
    );
    await expectClosed(key);

    const before = await answer<Overview>(send('GET', '/overview'));
    const unread = () =>
      answer<CandidatePage>(send('POST', '/candidates/search', { standing: 'reference' }));
    expect((await unread()).items.map(({ id }) => id)).toContain(candidateId);
    const [given] = (await listOf(candidateId)).references;
    expect(given).toMatchObject({ id: references[0]?.id, state: 'given', linkEndsAt: null });
    expect(given?.answers).toEqual(
      questions.map((question, index) => ({
        question,
        answer: index === 0 ? 'Four good years.\nI would again.' : '',
      })),
    );
    // Opening it is what reads it.
    const after = await answer<Overview>(send('GET', '/overview'));
    expect(after.waiting.referencesToRead).toBe(before.waiting.referencesToRead - 1);
    expect((await unread()).items.map(({ id }) => id)).not.toContain(candidateId);
    await refused(
      send('POST', `/candidates/${candidateId}/references/${references[0]?.id ?? ''}/link`),
      'referenceAnswered',
    );
    const logged = await events(t.tenantA, 'people.reference.given');
    expect(logged).toMatchObject([{ entity_id: references[0]?.id, actor_id: null }]);
    expect(JSON.stringify(logged)).not.toContain('Four good years');
  });

  it('takes no for an answer', async () => {
    const candidateId = await aCandidate();
    await ask(candidateId);
    const key = lastKey();
    await answer(asReferee('refusal', { key }));
    await expectClosed(key);
    expect((await listOf(candidateId)).references).toMatchObject([
      { state: 'declined', answers: [] },
    ]);
  });

  it('opens with the newest link alone, a few times over', async () => {
    const candidateId = await aCandidate();
    const { references } = await ask(candidateId);
    const first = lastKey();
    const again = `/candidates/${candidateId}/references/${references[0]?.id ?? ''}/link`;
    const list = await answer<ReferenceList>(send('POST', again));
    expect(list.references).toMatchObject([{ asks: 2, state: 'asked' }]);
    await expectClosed(first);
    expect((await asReferee('page', { key: lastKey() })).statusCode).toBe(200);
    for (let asks = 3; asks <= MAX_ASKS; asks += 1) await answer(send('POST', again));
    await refused(send('POST', again), 'referenceAsks');
  });

  it.each([
    ['its time is up', `UPDATE people.reference SET expires_at = now() WHERE candidate_id = $1`],
    ['the application is over', `UPDATE people.candidate SET ended_at = now() WHERE id = $1`],
    [
      'the tool is switched off',
      `UPDATE app.tenant_module SET enabled = false WHERE module = 'people' AND $1::uuid IS NOT NULL`,
    ],
  ])('stops once %s', async (_, statement) => {
    const candidateId = await aCandidate();
    await ask(candidateId);
    const key = lastKey();
    await rowsOf(t.tenantA, statement, [candidateId]);
    try {
      await expectClosed(key);
    } finally {
      await switchModule(t.tenantA, 'people');
    }
  });

  it('is found only in the organisation the key was made in', async () => {
    const candidateId = await aCandidate();
    await ask(candidateId);
    const key = lastKey();
    // The key's tenant is a claim: the same secret naming another organisation opens nothing.
    const bytes = Buffer.from(key.slice(4), 'base64url');
    Buffer.from(t.tenantB.id.replaceAll('-', ''), 'hex').copy(bytes);
    await switchModule(t.tenantB, 'people');
    await expectClosed(`fcf_${bytes.toString('base64url')}`);
    await expectClosed('fcf_nonsense');
    expect((await asReferee('page', { key })).statusCode).toBe(200);
  });

  it('belongs to one organisation’s page', async () => {
    const candidateId = await aCandidate();
    await ask(candidateId);
    const key = lastKey();
    const elsewhere = { key, openedOn: t.tenantB.slug };

    expect((await asReferee('page', elsewhere)).statusCode).toBe(404);
    expect((await asReferee('answers', { ...elsewhere, answers: answers() })).statusCode).toBe(404);
    expect((await asReferee('refusal', elsewhere)).statusCode).toBe(404);
    // The page has to say whose it is.
    expect((await asReferee('page', { key, openedOn: undefined })).statusCode).toBe(400);
    expect((await asReferee('page', { key })).statusCode).toBe(200);
  });
});

describe('what is kept', () => {
  it('goes when a member removes it, and its link with it', async () => {
    const candidateId = await aCandidate();
    const { references } = await ask(candidateId);
    const key = lastKey();
    const id = references[0]?.id ?? '';
    const other = await aCandidate();
    expect((await send('DELETE', `/candidates/${other}/references/${id}`)).statusCode).toBe(404);
    const left = await answer<ReferenceList>(
      send('DELETE', `/candidates/${candidateId}/references/${id}`),
    );
    expect(left.references).toEqual([]);
    await expectClosed(key);
    expect(
      await rowsOf(t.tenantA, 'SELECT 1 FROM people.reference_answer WHERE reference_id = $1', [
        id,
      ]),
    ).toEqual([]);
  });

  it('takes the name the candidate gave with it, though staff corrected the address', async () => {
    const candidateId = await aCandidate();
    const name = (email: string) =>
      asMigratorIn(t.tenantA.id, (client) =>
        insertRow(client, 'people.named_referee', {
          tenant_id: t.tenantA.id,
          candidate_id: candidateId,
          name: 'Rowan Referee',
          email,
          capacity: 'Their last manager',
          ask_first: false,
          created_by: recruiter.membershipId,
        }),
      );
    const slip = await name('slip@exmaple.org');
    const email = `right-${randomUUID()}@example.org`;
    const stranger = { name: 'Somebody Else', email: `other-${randomUUID()}@example.org` };
    const askedOther = await ask(candidateId, { ...stranger, candidateRefereeId: slip });
    expect(askedOther.named).toMatchObject([{ email: 'slip@exmaple.org' }]);
    const right = { name: 'Rowan Referee', email, candidateRefereeId: slip };
    const asked = await ask(candidateId, right);
    expect(asked.named).toEqual([]);
    const reference = asked.references.find((one) => one.email === email);
    await answer(send('DELETE', `/candidates/${candidateId}/references/${reference?.id ?? ''}`));
    const kept = 'SELECT email FROM people.named_referee WHERE candidate_id = $1';
    expect(await rowsOf(t.tenantA, kept, [candidateId])).toEqual([]);

    // Someone nobody has asked can be taken out by hand.
    const other = await name('leave-me-out@example.org');
    const path = `/candidates/${candidateId}/referees/${other}`;
    expect((await send('DELETE', path, undefined, reader)).statusCode).toBe(403);
    expect((await answer<ReferenceList>(send('DELETE', path))).named).toEqual([]);
    expect(await rowsOf(t.tenantA, kept, [candidateId])).toEqual([]);
  });
});
