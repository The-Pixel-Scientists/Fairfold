// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The question bank (#196) through the whole API against the test database,
// as app_api: a question saved and listed with the forms that ask it, its
// answers totalled across forms, its wording changed as a new version while
// what it asks stays fixed, retired and restored, refused to a member who
// may not manage it, and out of another tenant's reach.

import { bankMessages } from '@pixel-scientists/domain/platform/questions';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { complete, fields, startApplicationsApi } from './applications-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember, events } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: Awaited<ReturnType<typeof startApplicationsApi>>;

beforeAll(async () => {
  t = await startApplicationsApi('41487');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Banked {
  id: string;
  question: { id: string; type: string; label: string; hint?: string; conditions: unknown[] };
  topic: string | null;
  version: number;
  retired: boolean;
  uses: { applicationForms: number; reportForms: number; surveys: number };
}

interface Bank {
  questions: Banked[];
  topics: string[];
  figures: { saved: number; inUse: number; retired: number; forms: number };
}

interface Detail {
  question: Banked;
  usedIn: {
    kind: string;
    id: string;
    title: string;
    figures: boolean;
    answered: number;
    options: { value: string; count: number }[] | null;
    total: number | null;
  }[];
}

const venue = {
  id: 'f_venue',
  type: 'single_choice',
  label: 'Where do you meet?',
  hint: 'Choose the main place.',
  required: true,
  options: [
    { value: 'hall', label: 'A village hall' },
    { value: 'outdoors', label: 'Outdoors' },
  ],
  conditions: [{ field: 'f_charity', equals: true }],
};

const save = (body: object, member = t.managerA) =>
  t.send(member, 'POST', '/console/question-bank', body);
const bank = () => answer<Bank>(t.send(t.managerA, 'GET', '/console/question-bank'));
const detail = (id: string) =>
  answer<Detail>(t.send(t.managerA, 'GET', `/console/question-bank/${id}`));

describe('the question bank', () => {
  it('saves a question without its conditions, and totals the answers of every form that asks it', async () => {
    const saved = await answer<Banked>(save({ question: venue, topic: 'About your group' }), 201);
    expect(saved).toMatchObject({
      topic: 'About your group',
      version: 1,
      retired: false,
      question: { label: 'Where do you meet?', conditions: [] },
      uses: { applicationForms: 0, reportForms: 0, surveys: 0 },
    });
    const [event] = await events(t.tenantA, 'platform.question.saved');
    expect(event?.changes).toEqual({
      'app.question_bank.label': { after: 'Where do you meet?' },
      'app.question_bank.question_type': { after: 'single_choice' },
      'app.question_bank.topic': { after: 'About your group' },
    });

    const asked = { ...venue, id: 'f_meet', conditions: [], bankQuestion: saved.id };
    const { round } = await t.openRound(t.managerA, [...fields, asked]);
    for (const [member, where] of [
      [t.ann, 'hall'],
      [t.ben, 'outdoors'],
    ] as const) {
      const draft = await t.aDraft(member, round.id);
      const filled = await t.saved(member, draft, { ...complete, f_meet: where });
      await answer(t.submit(member, filled));
    }
    // A draft is never counted.
    const draft = await t.aDraft(t.ann, round.id);
    await t.saved(t.ann, draft, { ...complete, f_meet: 'hall' });

    const listed = await bank();
    expect(listed.questions.find(({ id }) => id === saved.id)?.uses).toEqual({
      applicationForms: 1,
      reportForms: 0,
      surveys: 0,
    });
    expect(listed.topics).toContain('About your group');
    expect(listed.figures.inUse).toBeGreaterThanOrEqual(1);

    const read = await detail(saved.id);
    expect(read.usedIn).toEqual([
      expect.objectContaining({
        kind: 'application',
        id: round.id,
        figures: true,
        answered: 2,
        options: [
          { value: 'hall', label: 'A village hall', count: 1 },
          { value: 'outdoors', label: 'Outdoors', count: 1 },
        ],
        total: null,
      }),
    ]);
  });

  it('changes the wording as a new version, never what is asked', async () => {
    const saved = await answer<Banked>(
      save({ question: { ...venue, conditions: [] }, topic: null }),
      201,
    );
    const changed = await answer<Banked>(
      t.send(t.managerA, 'PUT', `/console/question-bank/${saved.id}`, {
        label: 'Where does your group meet?',
        hint: null,
        topic: 'Places',
        version: 1,
      }),
    );
    expect(changed).toMatchObject({ version: 2, topic: 'Places' });
    expect(changed.question.label).toBe('Where does your group meet?');
    expect(changed.question.hint).toBeUndefined();

    const stale = await answer<Problem>(
      t.send(t.managerA, 'PUT', `/console/question-bank/${saved.id}`, {
        label: 'Something else',
        hint: null,
        topic: null,
        version: 1,
      }),
      409,
    );
    expect(stale.detail).toContain('Someone else changed this question');

    // The database keeps the type and choices too, whoever writes.
    await expect(
      asMigratorIn(t.tenantA.id, (client) =>
        client.query(
          `UPDATE app.question_bank
              SET question = jsonb_set(question, '{options,0,label}', '"A church"'),
                  version = version + 1
            WHERE id = $1`,
          [saved.id],
        ),
      ),
    ).rejects.toThrow('keeps its type and answers');
  });

  it('changes the wording of a question saved before a default was added to questions', async () => {
    const saved = await answer<Banked>(
      save({ question: { ...venue, id: 'f_older', conditions: [] }, topic: null }),
      201,
    );
    // The row as an older version left it: without the keys reading fills in.
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query('ALTER TABLE app.question_bank DISABLE TRIGGER keep_question_bank_shape');
      await client.query(
        "UPDATE app.question_bank SET question = question - 'conditions' - 'audiences' WHERE id = $1",
        [saved.id],
      );
      await client.query('ALTER TABLE app.question_bank ENABLE TRIGGER keep_question_bank_shape');
    });
    const changed = await answer<Banked>(
      t.send(t.managerA, 'PUT', `/console/question-bank/${saved.id}`, {
        label: 'Where does your group meet now?',
        hint: 'The place you use most.',
        topic: null,
        version: 1,
      }),
    );
    expect(changed).toMatchObject({
      version: 2,
      question: { label: 'Where does your group meet now?', hint: 'The place you use most.' },
    });
  });

  it('retires a question, refuses changes to it, and restores it', async () => {
    const saved = await answer<Banked>(
      save({ question: { ...venue, id: 'f_retire', conditions: [] }, topic: null }),
      201,
    );
    const retired = await answer<Banked>(
      t.send(t.managerA, 'POST', `/console/question-bank/${saved.id}/retire`),
    );
    expect(retired.retired).toBe(true);
    const refused = await answer<Problem>(
      t.send(t.managerA, 'PUT', `/console/question-bank/${saved.id}`, {
        label: 'New',
        hint: null,
        topic: null,
        version: 1,
      }),
      409,
    );
    expect(refused.detail).toBe(bankMessages.retired);
    const restored = await answer<Banked>(
      t.send(t.managerA, 'POST', `/console/question-bank/${saved.id}/restore`),
    );
    expect(restored.retired).toBe(false);
  });

  it('refuses text for applicants to read, and a question that breaks the form rules', async () => {
    expect(
      (await save({ question: { id: 'f_read', type: 'content', body: 'Read this' }, topic: null }))
        .statusCode,
    ).toBe(400);
    const broken = await answer<Problem>(
      save({
        question: { ...venue, conditions: [], options: [venue.options[0], venue.options[0]] },
        topic: null,
      }),
      422,
    );
    expect(broken.detail).toBe(bankMessages.notValid);
  });

  it('is not for a reviewer, nor another tenant', async () => {
    const reviewer = await addMember(t.tenantA, 'console', 'reviewer');
    expect((await t.send(reviewer, 'GET', '/console/question-bank')).statusCode).toBe(403);
    const saved = await answer<Banked>(
      save({ question: { ...venue, conditions: [] }, topic: null }),
      201,
    );
    expect((await t.send(t.managerB, 'GET', `/console/question-bank/${saved.id}`)).statusCode).toBe(
      404,
    );
    const theirs = await answer<Bank>(t.send(t.managerB, 'GET', '/console/question-bank'));
    expect(theirs.questions.map(({ id }) => id)).not.toContain(saved.id);
  });
});
