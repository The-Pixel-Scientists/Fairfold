// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms response routes through the whole API against the test database,
// as app_api: sessions, the policy, row-level security, the idempotency keys
// and the audit log, for two tenants. The anonymous routes are tested where
// the database has `forms.public_form()`, which the migrations do not create
// yet; until then those tests skip, and the response lookup is tested through
// the function that does exist.

import { randomBytes, randomUUID } from 'node:crypto';

import { staleProblem } from '@pixel-scientists/domain/api';
import { formSettingsInputSchema, formsMessages } from '@pixel-scientists/forms/contracts';
import { tokenHash } from '@pixel-scientists/forms/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { submit } from '../../../../packages/db/test/forms/fixtures.ts';
import { asMigratorIn, createTestTenant } from '../../../../packages/db/test/tenants.ts';
import { solve } from '../../../../modules/forms/src/server/public/testing.ts';
import { addActor } from '../../test/approvals-support.ts';
import { switchModule } from '../../test/modules-on.ts';
import { expectOlderCopyRefused, sending } from '../../test/older-copy.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type Problem,
  type ProgrammeApi,
} from '../../test/programme-api.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { expectLooksMissing } from '../../test/support.ts';
import { Secret } from '../config.ts';
import { ApiError } from '../problems.ts';
import { formsPublicDependencies } from './forms-public.ts';
import type { ModuleDatabase } from './types.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

interface Form {
  id: string;
}
interface Version {
  id: string;
}
interface Portal {
  id: string;
  formVersionId: string;
}
interface Draft {
  formVersionId: string | null;
  answers: Record<string, unknown>;
  updatedAt: string | null;
}
interface Receipt {
  responseId: string;
  confirmationMessage: string;
}
interface Summary {
  id: string;
  route: string;
  personId: string | null;
  sentWithoutCheck: boolean;
  spamReason: string | null;
}
interface Response extends Summary {
  answers: Record<string, unknown>;
  definition: unknown;
}
interface Page {
  responses: Summary[];
  nextCursor: string | null;
}
interface Totals {
  received: number;
  signedIn: number;
  anonymous: number;
  sentWithoutCheck: number;
  spam: number;
  responseLimit: number | null;
  places: { held: number; waiting: number; givenUp: number } | null;
  followUp: { new: number; inHand: number; done: number } | null;
}

const FORMS = '/console/forms';
const PORTAL = '/portal/forms';
const KEY = (letter: string) => new Secret(letter.repeat(32));
const HASH_KEY = Buffer.from(KEY('b').reveal(), 'utf8');
/** A reference as the browser makes one. A token's hash is unique across the database, so each use needs its own. */
const newToken = (): string => randomBytes(32).toString('base64url');

const definition = {
  sections: [
    {
      id: 's_one',
      title: 'Your feedback',
      fields: [
        {
          id: 'f_rating',
          type: 'short_text',
          label: 'Rating',
          required: true,
          classification: 'internal',
        },
        { id: 'f_note', type: 'long_text', label: 'Note', classification: 'personal' },
        {
          id: 'f_count',
          type: 'short_text',
          label: 'Counted only',
          audiences: 'aggregate_only',
          classification: 'special_category',
        },
      ],
    },
  ],
};

const anonymousDefinition = {
  sections: [
    {
      ...definition.sections[0],
      fields: definition.sections[0]?.fields.filter((field) => field.id !== 'f_count'),
    },
  ],
};

let t: ProgrammeApi;
let applicantA: Member;
let otherApplicantA: Member;
let applicantB: Member;
let publicFormExists = false;
let pool: ModuleDatabase;

beforeAll(async () => {
  t = await startProgrammeApi('41391', undefined, undefined, (database) => ({
    database: (pool = database),
    settings: {
      crm: undefined,
      marketing: undefined,
      assure: { registryKeys: {}, sanctionsListUrl: undefined },
      forms: { proofKey: KEY('a'), hashKey: KEY('b'), difficulty: 8, noProof: true },
    },
  }));
  await switchModule(t.tenantA, 'forms');
  await switchModule(t.tenantB, 'forms');
  applicantA = await addMember(t.tenantA, 'portal', 'applicant');
  otherApplicantA = await addMember(t.tenantA, 'portal', 'applicant');
  applicantB = await addMember(t.tenantB, 'portal', 'applicant');
  const [probe] = await asMigratorIn(
    t.tenantA.id,
    async (client) =>
      (
        await client.query<{ found: boolean }>(
          `SELECT to_regproc('forms.public_form') IS NOT NULL AS found`,
        )
      ).rows,
  );
  publicFormExists = probe?.found ?? false;
}, 60_000);

afterAll(async () => {
  await t.close();
});

const everythingDone = { followUp: 'done', assignedTo: null };

const send = (member: Member | undefined, method: Method, url: string, body?: unknown) =>
  t.send(member, method, url, body);

/** A published form of tenant A whose questions are the definition above. */
async function aForm(
  change: {
    respondents?: string;
    closesAt?: string;
    responseLimit?: number;
    waitingList?: boolean;
    oneEach?: boolean;
    closedMessage?: string;
    sendReceipt?: boolean;
    followUp?: boolean;
  } = {},
  who: Member = t.managerA,
) {
  // A form anyone can answer has no question only counted in reports.
  const questions = change.respondents === 'anonymous' ? anonymousDefinition : definition;
  const form = await answer<Form>(
    send(who, 'POST', FORMS, {
      title: 'Event feedback',
      description: 'What people thought.',
      respondents: 'signed_in',
      opensAt: null,
      closesAt: null,
      confirmationMessage: 'Thank you for telling us.',
      ...change,
    }),
    201,
  );
  await answer(send(who, 'PUT', `${FORMS}/${form.id}/draft`, { definition: questions }));
  const version = await answer<Version>(send(who, 'POST', `${FORMS}/${form.id}/versions`), 201);
  return { form, version };
}

const answers = (change: object = {}) => ({ f_rating: 'good', f_note: 'It was fine.', ...change });

/** Answers a form as `who`: its pinned version and the answers. */
const sent = (versionId: string, change: object = {}) => ({
  formVersionId: versionId,
  answers: answers(change),
});

const submitAs = (who: Member, formId: string, body: unknown, key: string = randomUUID()) =>
  t.send(who, 'POST', `${PORTAL}/${formId}/responses`, body, who.app, null, key);

const counts = () =>
  rowsOf<{ responses: number; events: number; people: number }>(
    t.tenantA,
    `SELECT (SELECT count(*) FROM forms.response)::int AS responses,
            (SELECT count(*) FROM app.audit_event WHERE action LIKE 'forms.%')::int AS events,
            (SELECT count(*) FROM party.person)::int AS people`,
  );

describe('who may use the response routes', () => {
  it('refuse everyone but a programme manager on the console routes, a signed-in respondent on the portal routes, and a signed-out caller on both', async () => {
    const { form, version } = await aForm();
    const receipt = await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201);
    const before = await counts();
    const response = receipt.responseId;

    const consoleRoutes: [Method, string, unknown][] = [
      ['GET', `${FORMS}/${form.id}/responses`, undefined],
      ['GET', `${FORMS}/${form.id}/response-totals`, undefined],
      ['GET', `${FORMS}/${form.id}/answer-summary`, undefined],
      ['GET', `${FORMS}/${form.id}/response-export`, undefined],
      ['GET', '/console/form-follow-ups', undefined],
      ['GET', `${FORMS}/${form.id}/response-trend`, undefined],
      ['GET', `${FORMS}/${form.id}/answer-comparison?by=f_rating`, undefined],
      ['GET', `${FORMS}/${form.id}/watch`, undefined],
      ['PUT', `${FORMS}/${form.id}/watch`, { howOften: 'soon' }],
      ['PUT', `/console/form-responses/${response}/follow-up`, everythingDone],
      ['PUT', `/console/form-responses/${response}/place`, { place: 'given_up' }],
      ['GET', `/console/form-responses/${response}/notes`, undefined],
      ['POST', `/console/form-responses/${response}/notes`, { body: 'A note.' }],
      ['GET', `/console/form-responses/${response}`, undefined],
      ['POST', '/console/form-responses/lookup', { reference: newToken() }],
      ['POST', `/console/form-responses/${response}/spam`, { reason: 'test' }],
      ['POST', `/console/form-responses/${response}/not-spam`, undefined],
    ];
    for (const [method, url, body] of consoleRoutes) {
      for (const [who, member] of [
        ['a reviewer', t.reviewerA],
        ['an administrator', t.adminA],
        ['an applicant', applicantA],
      ] as const) {
        const denied = await send(member, method, url, body);
        expect(denied.statusCode, `${method} ${url} as ${who}`).toBe(403);
      }
      expect(
        (await send(undefined, method, url, body)).statusCode,
        `${method} ${url} signed out`,
      ).toBe(401);
    }

    const portalRoutes: [Method, string, unknown][] = [
      ['GET', `${PORTAL}/${form.id}`, undefined],
      ['GET', `${PORTAL}/${form.id}/draft`, undefined],
      ['PUT', `${PORTAL}/${form.id}/draft`, sent(version.id)],
      ['POST', `${PORTAL}/${form.id}/responses`, sent(version.id)],
      ['GET', '/portal/form-responses', undefined],
      ['GET', `/portal/form-responses/${response}`, undefined],
      ['POST', `/portal/form-responses/${response}/given-up-place`, undefined],
    ];
    for (const [method, url, body] of portalRoutes) {
      for (const [who, member] of [
        ['a programme manager', t.managerA],
        ['a reviewer', t.reviewerA],
      ] as const) {
        const denied = await t.send(member, method, url, body, 'portal');
        expect(denied.statusCode, `${method} ${url} as ${who}`).toBe(403);
      }
      const inConsole = await t.send(applicantA, method, url, body, 'console');
      expect(inConsole.statusCode, `${method} ${url} in the console`).toBe(403);
      expect(
        (await send(undefined, method, url, body)).statusCode,
        `${method} ${url} signed out`,
      ).toBe(401);
    }
    expect(await counts()).toEqual(before);
  });

  it('answer 404 on every route while forms is off', async () => {
    const off = await createTestTenant();
    const owner = await addMember(off, 'console', 'programme_manager');
    const person = await addMember(off, 'portal', 'applicant');
    for (const [method, url, body] of [
      ['GET', `${FORMS}/${randomUUID()}/responses`, undefined],
      ['GET', `/console/form-responses/${randomUUID()}`, undefined],
    ] as const) {
      expect((await send(owner, method, url, body)).statusCode, url).toBe(404);
    }
    expect((await send(person, 'GET', `${PORTAL}/${randomUUID()}`)).statusCode).toBe(404);
    expect((await send(person, 'GET', '/portal/form-responses')).statusCode).toBe(404);
  });
});

describe('a signed-in respondent', () => {
  it('saves a draft, moves on to submit, and gets a receipt that a replay repeats', async () => {
    const { form, version } = await aForm();
    const url = `${PORTAL}/${form.id}`;

    const open = await answer<Portal>(send(applicantA, 'GET', url));
    expect(open).toMatchObject({ id: form.id, formVersionId: version.id });
    expect(await answer<Draft>(send(applicantA, 'GET', `${url}/draft`))).toEqual({
      formVersionId: null,
      answers: {},
      updatedAt: null,
    });

    const first = await answer<Draft>(
      send(applicantA, 'PUT', `${url}/draft`, {
        formVersionId: version.id,
        answers: { f_note: 'Half' },
      }),
    );
    expect(first).toMatchObject({ formVersionId: version.id, answers: { f_note: 'Half' } });
    const second = await answer<Draft>(
      send(applicantA, 'PUT', `${url}/draft`, sent(version.id, { f_note: 'Whole' })),
    );
    expect(second.answers).toEqual({ f_rating: 'good', f_note: 'Whole' });
    expect(
      await rowsOf(t.tenantA, `SELECT status FROM forms.response WHERE form_id = $1`, [form.id]),
    ).toEqual([{ status: 'draft' }]);

    const key = randomUUID();
    const body = sent(version.id, { f_note: 'Whole' });
    const receipt = await answer<Receipt>(submitAs(applicantA, form.id, body, key), 201);
    expect(receipt.confirmationMessage).toBe('Thank you for telling us.');
    const replay = await answer<Receipt>(submitAs(applicantA, form.id, body, key), 201);
    expect(replay.responseId).toBe(receipt.responseId);

    const stored = await rowsOf<{ status: string; route: string; retained: boolean }>(
      t.tenantA,
      `SELECT status, route, retain_until IS NOT NULL AS retained FROM forms.response WHERE form_id = $1`,
      [form.id],
    );
    expect(stored).toEqual([{ status: 'submitted', route: 'signed_in', retained: true }]);
    expect(await answer<Draft>(send(applicantA, 'GET', `${url}/draft`))).toMatchObject({
      formVersionId: null,
    });
  });

  it('is refused a save or a submission based on a draft that was saved again somewhere else', async () => {
    const { form, version } = await aForm();
    const url = `${PORTAL}/${form.id}`;
    const saveFrom = (basedOn: string | null, note: string) =>
      send(applicantA, 'PUT', `${url}/draft`, {
        ...sent(version.id, { f_note: note }),
        basedOn,
      });
    const longer = await answer<Draft>(saveFrom(null, 'A long answer from the phone'));

    const refused = await saveFrom(null, 'One word');
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ type: string }>().type).toBe(staleProblem.type);
    expect(
      (
        await submitAs(
          applicantA,
          form.id,
          { ...sent(version.id, { f_note: 'One word' }), basedOn: null },
          randomUUID(),
        )
      ).statusCode,
    ).toBe(409);
    expect(await answer<Draft>(send(applicantA, 'GET', `${url}/draft`))).toEqual(longer);

    const next = await answer<Draft>(saveFrom(longer.updatedAt, 'Longer still'));
    expect(next.answers).toMatchObject({ f_note: 'Longer still' });
    await answer(
      submitAs(
        applicantA,
        form.id,
        { ...sent(version.id, { f_note: 'Longer still' }), basedOn: next.updatedAt },
        randomUUID(),
      ),
      201,
    );
  });

  it('keeps one of two first saves sent at the same moment, and refuses the other', async () => {
    const { form, version } = await aForm();
    const url = `${PORTAL}/${form.id}/draft`;
    const saves = await Promise.all(
      ['From the phone', 'From the desktop', 'From the tablet'].map((note) =>
        send(applicantA, 'PUT', url, { ...sent(version.id, { f_note: note }), basedOn: null }),
      ),
    );
    expect(saves.map(({ statusCode }) => statusCode).toSorted()).toEqual([200, 409, 409]);
    const kept = saves.find(({ statusCode }) => statusCode === 200)?.json<Draft>();
    expect(await answer<Draft>(send(applicantA, 'GET', url))).toEqual(kept);
  });

  it('audits a submission with the person as its subject and no answer, and a draft with nothing', async () => {
    const { form, version } = await aForm();
    await answer(send(applicantA, 'PUT', `${PORTAL}/${form.id}/draft`, sent(version.id)));
    const receipt = await answer<Receipt>(
      submitAs(applicantA, form.id, sent(version.id, { f_note: 'Very private' })),
      201,
    );

    const [event] = (await events(t.tenantA, 'forms.response.submitted')).filter(
      (row) => row.entity_id === receipt.responseId,
    );
    expect(event?.changes).toEqual({
      'forms.response.form_id': { after: form.id },
      'forms.response.form_version_id': { after: version.id },
    });
    const [row] = await rowsOf<{ subject_party_id: string; person: string }>(
      t.tenantA,
      `SELECT e.subject_party_id, r.respondent_person_id AS person
         FROM app.audit_event e JOIN forms.response r ON r.id = e.entity_id
        WHERE e.action = 'forms.response.submitted' AND e.entity_id = $1`,
      [receipt.responseId],
    );
    expect(row?.subject_party_id).toBe(row?.person);
    expect(
      JSON.stringify(await rowsOf(t.tenantA, `SELECT changes FROM app.audit_event`)),
    ).not.toContain('Very private');
    const draftEvents = await rowsOf(
      t.tenantA,
      `SELECT 1 FROM app.audit_event WHERE action LIKE 'forms.%draft%' AND entity_id = $1`,
      [form.id],
    );
    expect(draftEvents).toEqual([]);
  });

  it('is told what to fix by field id, and that the form changed for a version it does not take', async () => {
    const { form, version } = await aForm();
    const url = `${PORTAL}/${form.id}/responses`;

    const missing = await submitAs(applicantA, form.id, {
      formVersionId: version.id,
      answers: { f_note: 'No rating' },
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json<Problem>().errors?.map((error) => error.field)).toEqual(['f_rating']);

    const unknown = await submitAs(applicantA, form.id, {
      formVersionId: version.id,
      answers: answers({ f_other: 'x' }),
    });
    expect(unknown.statusCode).toBe(400);

    const changed = await submitAs(applicantA, form.id, sent(randomUUID()));
    expect(changed.statusCode).toBe(409);
    expect(changed.json<{ type: string }>().type).toBe('/problems/form-changed');
    expect(
      (await t.send(applicantA, 'POST', url, { ...sent(version.id), extra: true })).statusCode,
    ).toBe(400);
  });

  it('reaches forms that take signed-in answers now, and no others', async () => {
    const anonymous = await aForm({ respondents: 'anonymous' });
    const unpublished = await answer<Form>(
      send(t.managerA, 'POST', FORMS, {
        title: 'Not yet',
        description: '',
        respondents: 'signed_in',
        opensAt: null,
        closesAt: null,
        confirmationMessage: '',
      }),
      201,
    );
    for (const { id, versionId } of [
      { id: anonymous.form.id, versionId: anonymous.version.id },
      { id: unpublished.id, versionId: randomUUID() },
    ]) {
      for (const [method, suffix, body] of [
        ['GET', '', undefined],
        ['GET', '/draft', undefined],
        ['PUT', '/draft', sent(versionId)],
        ['POST', '/responses', sent(versionId)],
      ] as const) {
        const response = await send(applicantA, method, `${PORTAL}/${id}${suffix}`, body);
        expect(response.statusCode, `${method} ${suffix} of ${id}`).toBe(404);
      }
    }
  });

  it('lists and reads only their own responses, as a respondent sees them', async () => {
    const { form, version } = await aForm();
    const mine = await answer<Receipt>(
      submitAs(applicantA, form.id, sent(version.id, { f_count: 'Counted' })),
      201,
    );
    await answer<Receipt>(submitAs(otherApplicantA, form.id, sent(version.id)), 201);

    const page = await answer<{ responses: { id: string; formTitle: string }[] }>(
      send(applicantA, 'GET', '/portal/form-responses'),
    );
    expect(page.responses.map((response) => response.id)).toContain(mine.responseId);
    expect(page.responses.every((response) => response.formTitle !== '')).toBe(true);
    const read = await answer<{ answers: Record<string, unknown>; formId: string }>(
      send(applicantA, 'GET', `/portal/form-responses/${mine.responseId}`),
    );
    expect(read.answers).toEqual({ f_rating: 'good', f_note: 'It was fine.', f_count: 'Counted' });
    expect(Object.keys(read)).not.toContain('spamReason');

    const theirs = await send(otherApplicantA, 'GET', `/portal/form-responses/${mine.responseId}`);
    const absent = await send(otherApplicantA, 'GET', `/portal/form-responses/${randomUUID()}`);
    expectLooksMissing(theirs, absent);
    const others = await answer<{ responses: { id: string }[] }>(
      send(otherApplicantA, 'GET', '/portal/form-responses'),
    );
    expect(others.responses.map((response) => response.id)).not.toContain(mine.responseId);
  });

  it('cannot reach another tenant’s form, draft or response', async () => {
    const { form, version } = await aForm();
    const receipt = await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201);
    const before = await counts();

    for (const [method, url, body] of [
      ['GET', `${PORTAL}/${form.id}`, undefined],
      ['GET', `${PORTAL}/${form.id}/draft`, undefined],
      ['PUT', `${PORTAL}/${form.id}/draft`, sent(version.id)],
      ['POST', `${PORTAL}/${form.id}/responses`, sent(version.id)],
      ['GET', `/portal/form-responses/${receipt.responseId}`, undefined],
    ] as const) {
      const outside = await send(applicantB, method, url, body);
      const missing = await send(
        applicantB,
        method,
        url.replace(form.id, randomUUID()).replace(receipt.responseId, randomUUID()),
        body,
      );
      expectLooksMissing(outside, missing);
    }
    expect(await counts()).toEqual(before);
  });
});

const problemOf = async (response: ReturnType<typeof submitAs>) => {
  const { statusCode, json } = await response;
  return [statusCode, json<{ type: string }>().type];
};

describe('a form that takes only so many responses', () => {
  it('says it has closed in the funder’s words, and takes no draft or response', async () => {
    const { form, version } = await aForm({
      closesAt: '2020-01-01T00:00:00Z',
      closedMessage: 'We open again in May.',
    });
    expect(await answer(send(applicantA, 'GET', `${PORTAL}/${form.id}`))).toMatchObject({
      state: 'closed',
      title: 'Event feedback',
      closedMessage: 'We open again in May.',
      description: '',
      definition: null,
      formVersionId: null,
    });
    const closed = [409, '/problems/form-closed'];
    expect(await problemOf(submitAs(applicantA, form.id, sent(version.id)))).toEqual(closed);
    expect(
      await problemOf(send(applicantA, 'PUT', `${PORTAL}/${form.id}/draft`, sent(version.id))),
    ).toEqual(closed);
  });

  it('gives the last place to one of two people who send at once, and it comes back if theirs is spam', async () => {
    const { form, version } = await aForm({ responseLimit: 1 });
    const both = await Promise.all(
      [applicantA, otherApplicantA].map((who) => submitAs(who, form.id, sent(version.id))),
    );
    expect(both.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409]);
    const refused = both.find(({ statusCode }) => statusCode === 409);
    expect(refused?.json<{ type: string }>().type).toBe('/problems/form-full');
    expect(await answer(send(applicantA, 'GET', `${PORTAL}/${form.id}`))).toMatchObject({
      state: 'full',
    });

    const taken = both.find(({ statusCode }) => statusCode === 201)?.json<Receipt>();
    const url = `/console/form-responses/${taken?.responseId ?? ''}`;
    await answer(send(t.managerA, 'POST', `${url}/spam`, { reason: 'test' }));
    expect(await answer(send(applicantA, 'GET', `${PORTAL}/${form.id}`))).toMatchObject({
      state: 'open',
    });
  });

  it('takes one response from each person, and leads them to the one they gave', async () => {
    const { form, version } = await aForm({ oneEach: true });
    const twice = await Promise.all([
      submitAs(applicantA, form.id, sent(version.id)),
      submitAs(applicantA, form.id, sent(version.id, { f_note: 'Again' })),
    ]);
    expect(twice.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409]);
    const mine = twice.find(({ statusCode }) => statusCode === 201)?.json<Receipt>();
    expect(twice.find(({ statusCode }) => statusCode === 409)?.json<{ type: string }>().type).toBe(
      '/problems/form-answered',
    );
    expect(await answer(send(applicantA, 'GET', `${PORTAL}/${form.id}`))).toMatchObject({
      state: 'answered',
      responseId: mine?.responseId,
      definition: null,
    });
    await answer(submitAs(otherApplicantA, form.id, sent(version.id)), 201);
  });

  it('cannot be found once it is archived, though what people sent can', async () => {
    const { form, version } = await aForm();
    const receipt = await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201);
    await answer(send(t.managerA, 'POST', `${FORMS}/${form.id}/archive`));

    expect((await send(applicantA, 'GET', `${PORTAL}/${form.id}`)).statusCode).toBe(404);
    expect((await submitAs(otherApplicantA, form.id, sent(version.id))).statusCode).toBe(404);
    await answer(send(applicantA, 'GET', `/portal/form-responses/${receipt.responseId}`));
    await answer(send(t.managerA, 'GET', `/console/form-responses/${receipt.responseId}`));
  });
});

describe('a form with a waiting list', () => {
  const placeOf = (receipt: Receipt) => `/console/form-responses/${receipt.responseId}/place`;
  const ownOf = (receipt: Receipt) => `/portal/form-responses/${receipt.responseId}`;

  it('lets someone wait, and gives them the place somebody else gives up', async () => {
    const free = async () =>
      (
        await answer<{ places: { count: number; formId: string | null } }>(
          send(t.managerA, 'GET', '/console/form-follow-ups'),
        )
      ).places;
    const before = await free();
    const { form, version } = await aForm({ responseLimit: 1, waitingList: true, oneEach: true });
    const first = await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201);
    expect(first).toMatchObject({
      place: 'held',
      confirmationMessage: 'Thank you for telling us.',
    });
    expect(await answer(send(otherApplicantA, 'GET', `${PORTAL}/${form.id}`))).toMatchObject({
      state: 'open',
      waitingList: true,
    });
    const second = await answer<Receipt>(submitAs(otherApplicantA, form.id, sent(version.id)), 201);
    expect(second).toMatchObject({ place: 'waiting', confirmationMessage: '' });

    const list = (query: string) =>
      answer<Page>(send(t.managerA, 'GET', `${FORMS}/${form.id}/responses${query}`));
    expect((await list('?place=waiting')).responses.map(({ id }) => id)).toEqual([
      second.responseId,
    ]);
    expect(
      (await send(t.managerA, 'PUT', placeOf(second), { place: 'held' })).json<{ detail: string }>()
        .detail,
    ).toBe(formsMessages.placesTaken);
    expect(await free()).toEqual(before);

    // Only the person whose response it is may give the place up, and once.
    expect((await send(otherApplicantA, 'POST', `${ownOf(first)}/given-up-place`)).statusCode).toBe(
      404,
    );
    for (let i = 0; i < 2; i += 1) {
      expect(
        await answer(send(applicantA, 'POST', `${ownOf(first)}/given-up-place`)),
      ).toMatchObject({ place: 'given_up' });
    }
    expect((await free()).count).toBe(before.count + 1);
    expect(await answer(send(t.managerA, 'PUT', placeOf(second), { place: 'held' }))).toMatchObject(
      { place: 'held' },
    );
    expect(await free()).toEqual(before);
    expect(await answer(send(otherApplicantA, 'GET', ownOf(second)))).toMatchObject({
      place: 'held',
    });
    expect(
      await answer<Totals>(send(t.managerA, 'GET', `${FORMS}/${form.id}/response-totals`)),
    ).toMatchObject({ received: 2, places: { held: 1, waiting: 0, givenUp: 1 } });

    const changes = (await events(t.tenantA, 'forms.response.place_changed')).filter(
      ({ entity_id }) => [first.responseId, second.responseId].includes(entity_id),
    );
    expect(changes).toMatchObject([
      {
        entity_id: first.responseId,
        changes: { 'forms.response.place': { before: 'held', after: 'given_up' } },
      },
      {
        entity_id: second.responseId,
        changes: { 'forms.response.place': { before: 'waiting', after: 'held' } },
      },
    ]);
    // They answer again after all, and take their turn.
    expect(await answer(submitAs(applicantA, form.id, sent(version.id)), 201)).toMatchObject({
      place: 'waiting',
    });
  });

  it('keeps its number of places while anybody waits', async () => {
    const { form, version } = await aForm({ responseLimit: 1, waitingList: true });
    for (const who of [applicantA, otherApplicantA]) {
      await answer(submitAs(who, form.id, sent(version.id)), 201);
    }
    const now = await answer<Record<string, unknown>>(
      send(t.managerA, 'GET', `${FORMS}/${form.id}`),
    );
    const settings = Object.fromEntries(
      Object.keys(formSettingsInputSchema.shape).map((key) => [key, now[key]]),
    );
    const change = (more: object) =>
      send(t.managerA, 'PUT', `${FORMS}/${form.id}/settings`, { ...settings, ...more });
    const refused = await change({ responseLimit: null, waitingList: false });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toBe(formsMessages.someoneWaits);
    expect(await answer(change({ responseLimit: 5 }))).toMatchObject({ responseLimit: 5 });
  });
});

describe('following responses up', () => {
  it('records who has each and how far it has got, counts them and filters by them', async () => {
    const { form, version } = await aForm({ followUp: true });
    const [one, two] = [
      await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201),
      await answer<Receipt>(submitAs(otherApplicantA, form.id, sent(version.id)), 201),
    ];
    const url = `/console/form-responses/${one.responseId}/follow-up`;
    const mine = { followUp: 'in_hand', assignedTo: t.ada.membershipId };

    const changed = await answer<Record<string, unknown>>(send(t.managerA, 'PUT', url, mine));
    expect(changed).toMatchObject({
      followUp: 'in_hand',
      assignedTo: { membershipId: t.ada.membershipId, name: 'Ada Lovelace' },
    });
    expect(changed['followedUpAt']).not.toBeNull();
    await answer(send(t.managerA, 'PUT', url, mine));
    const recorded = (await events(t.tenantA, 'forms.response.followed_up')).filter(
      (row) => row.entity_id === one.responseId,
    );
    expect(recorded.map(({ changes }) => changes)).toEqual([
      {
        'forms.response.follow_up': { before: 'new', after: 'in_hand' },
        'forms.response.assigned_to': { before: null, after: t.ada.membershipId },
      },
    ]);

    const ids = async (who: Member, query: string) =>
      (await answer<Page>(send(who, 'GET', `${FORMS}/${form.id}/responses${query}`))).responses.map(
        ({ id }) => id,
      );
    expect(await ids(t.ada, '?assigned=me')).toEqual([one.responseId]);
    expect(await ids(t.managerA, '?assigned=me')).toEqual([]);
    expect(await ids(t.managerA, '?assigned=nobody')).toEqual([two.responseId]);
    expect(await ids(t.managerA, '?followUp=in_hand')).toEqual([one.responseId]);
    expect(
      await answer<Totals>(send(t.managerA, 'GET', `${FORMS}/${form.id}/response-totals`)),
    ).toMatchObject({ received: 2, followUp: { new: 1, inHand: 1, done: 0 } });

    await answer(send(t.managerA, 'PUT', url, { followUp: 'done', assignedTo: null }));
    const { forms } = await answer<{ forms: { id: string; toFollowUp: number | null }[] }>(
      send(t.managerA, 'GET', FORMS),
    );
    expect(forms.find(({ id }) => id === form.id)?.toFollowUp).toBe(1);
  });

  it('tells each member what waits for them and for anyone, across the forms followed up', async () => {
    const waiting = (who: Member) =>
      answer<
        Record<
          'mine' | 'nobodys',
          { count: number; formId: string | null; mostFormId: string | null }
        >
      >(send(who, 'GET', '/console/form-follow-ups'));
    const before = await waiting(t.ada);
    const { form, version } = await aForm({ followUp: true });
    const quiet = await aForm();
    await answer(submitAs(applicantA, quiet.form.id, sent(quiet.version.id)), 201);
    const receipts: Receipt[] = [];
    for (const who of [applicantA, otherApplicantA, applicantA]) {
      receipts.push(await answer<Receipt>(submitAs(who, form.id, sent(version.id)), 201));
    }
    const give = (n: number, change: object) =>
      answer(
        send(
          t.managerA,
          'PUT',
          `/console/form-responses/${receipts[n]?.responseId ?? ''}/follow-up`,
          change,
        ),
      );
    await give(0, { followUp: 'in_hand', assignedTo: t.ada.membershipId });
    await give(1, { followUp: 'done', assignedTo: t.ada.membershipId });

    const after = await waiting(t.ada);
    expect(after.mine).toEqual({
      count: before.mine.count + 1,
      formId: form.id,
      mostFormId: form.id,
    });
    expect(after.nobodys.count).toBe(before.nobodys.count + 1);
    expect((await waiting(t.managerA)).mine).toEqual({ count: 0, formId: null, mostFormId: null });
    await answer(send(t.managerA, 'POST', `${FORMS}/${form.id}/archive`));
    expect((await waiting(t.ada)).mine).toEqual(before.mine);
  });

  it('gives a response to nobody who could not read it', async () => {
    const { form, version } = await aForm({ followUp: true });
    const receipt = await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201);
    for (const member of [t.reviewerA, applicantA, t.managerB]) {
      const refused = await send(
        t.managerA,
        'PUT',
        `/console/form-responses/${receipt.responseId}/follow-up`,
        { followUp: 'in_hand', assignedTo: member.membershipId },
      );
      expect(refused.statusCode).toBe(400);
      expect(refused.json<Problem>().errors?.[0]?.field).toBe('body.assignedTo');
    }
  });

  it('keeps notes with the response, once each, whose words are in no audit event', async () => {
    const { form, version } = await aForm();
    const receipt = await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201);
    const url = `/console/form-responses/${receipt.responseId}/notes`;
    const key = randomUUID();
    const add = () =>
      t.send(t.ada, 'POST', url, { body: 'Rang on Tuesday.' }, 'console', null, key);

    const note = await answer<{ id: string }>(add(), 201);
    expect((await answer<{ id: string }>(add(), 201)).id).toBe(note.id);
    const read = await answer<{ notes: object[]; assignable: { membershipId: string }[] }>(
      send(t.managerA, 'GET', url),
    );
    expect(read.notes).toMatchObject([
      { id: note.id, body: 'Rang on Tuesday.', author: { name: 'Ada Lovelace' } },
    ]);
    expect(read.assignable.map(({ membershipId }) => membershipId)).toContain(t.ada.membershipId);
    expect(read.assignable.map(({ membershipId }) => membershipId)).not.toContain(
      t.reviewerA.membershipId,
    );
    expect(
      JSON.stringify(await rowsOf(t.tenantA, `SELECT changes FROM app.audit_event`)),
    ).not.toContain('Tuesday');
    // The person who answered is not shown them.
    const own = await send(applicantA, 'GET', `/portal/form-responses/${receipt.responseId}`);
    expect(own.body).not.toContain('Tuesday');
  });
});

describe('seeing how responses compare', () => {
  it('counts them by day in the funder’s time zone, spam aside', async () => {
    const { form, version } = await aForm();
    const receipts: Receipt[] = [];
    for (const who of [applicantA, otherApplicantA, applicantA]) {
      receipts.push(await answer<Receipt>(submitAs(who, form.id, sent(version.id)), 201));
    }
    await answer(
      send(t.managerA, 'POST', `/console/form-responses/${receipts[2]?.responseId ?? ''}/spam`, {
        reason: 'test',
      }),
    );
    const trend = await answer<{ unit: string; points: { from: string; received: number }[] }>(
      send(t.managerA, 'GET', `${FORMS}/${form.id}/response-trend`),
    );
    expect(trend.unit).toBe('day');
    expect(trend.points.reduce((sum, { received }) => sum + received, 0)).toBe(2);
    const { form: empty } = await aForm();
    expect(await answer(send(t.managerA, 'GET', `${FORMS}/${empty.id}/response-trend`))).toEqual({
      unit: 'day',
      points: [],
    });
  });

  it('refuses to split by a question that takes no choice, or is only counted in reports', async () => {
    const { form, version } = await aForm();
    await answer(submitAs(applicantA, form.id, sent(version.id)), 201);
    for (const by of ['f_rating', 'f_count', 'f_none']) {
      const refused = await send(
        t.managerA,
        'GET',
        `${FORMS}/${form.id}/answer-comparison?by=${by}`,
      );
      expect(refused.statusCode, by).toBe(400);
    }
  });

  it('remembers how often each member wants to hear, for themselves only', async () => {
    const { form } = await aForm();
    const url = `${FORMS}/${form.id}/watch`;
    const often = async (who: Member) =>
      (await answer<{ howOften: string }>(send(who, 'GET', url))).howOften;
    expect(await often(t.managerA)).toBe('off');
    await answer(send(t.managerA, 'PUT', url, { howOften: 'daily' }));
    await answer(send(t.managerA, 'PUT', url, { howOften: 'soon' }));
    expect(await often(t.managerA)).toBe('soon');
    expect(await often(t.ada)).toBe('off');
    await answer(send(t.managerA, 'PUT', url, { howOften: 'off' }));
    expect(await often(t.managerA)).toBe('off');
    expect(
      await rowsOf(t.tenantA, 'SELECT 1 FROM forms.form_watcher WHERE form_id = $1', [form.id]),
    ).toEqual([]);
  });
});

describe('a choice made from a copy somebody has changed since (ADR 0089)', () => {
  it('is refused for a follow-up and for a place', async () => {
    const { form, version } = await aForm({ followUp: true, responseLimit: 5 });
    const { responseId } = await answer<Receipt>(
      submitAs(applicantA, form.id, sent(version.id)),
      201,
    );
    const read = `/console/form-responses/${responseId}`;
    const staff = sending(t, t.managerA);
    await expectOlderCopyRefused(staff, {
      url: `${read}/follow-up`,
      read,
      bodies: [
        { followUp: 'in_hand', assignedTo: t.ada.membershipId },
        { followUp: 'done', assignedTo: null },
      ],
    });
    await expectOlderCopyRefused(staff, {
      url: `${read}/place`,
      read,
      bodies: [{ place: 'given_up' }, { place: 'held' }],
    });
  });

  it('is refused for how often a member hears, and being told is no change', async () => {
    const { form } = await aForm();
    const url = `${FORMS}/${form.id}/watch`;
    await expectOlderCopyRefused(sending(t, t.managerA), {
      url,
      bodies: [{ howOften: 'soon' }, { howOften: 'daily' }],
    });
    const before = await answer<object>(send(t.managerA, 'GET', url));
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query('UPDATE forms.form_watcher SET told_until = now() WHERE form_id = $1', [
        form.id,
      ]),
    );
    expect(await answer(send(t.managerA, 'GET', url))).toEqual(before);
  });
});

describe('staff reading responses', () => {
  it('list, count and read them with only the answers staff may see, recording each read', async () => {
    const { form, version } = await aForm();
    const receipt = await answer<Receipt>(
      submitAs(applicantA, form.id, sent(version.id, { f_count: 'Counted' })),
      201,
    );

    const page = await answer<Page>(send(t.managerA, 'GET', `${FORMS}/${form.id}/responses`));
    expect(page.responses).toHaveLength(1);
    expect(page.responses[0]).toMatchObject({
      id: receipt.responseId,
      route: 'signed_in',
      sentWithoutCheck: false,
      spamReason: null,
    });
    expect(page.nextCursor).toBeNull();
    expect(
      await answer<Totals>(send(t.managerA, 'GET', `${FORMS}/${form.id}/response-totals`)),
    ).toEqual({
      received: 1,
      signedIn: 1,
      anonymous: 0,
      sentWithoutCheck: 0,
      spam: 0,
      responseLimit: null,
      places: null,
      followUp: null,
    });

    const read = await answer<Response>(
      send(t.managerA, 'GET', `/console/form-responses/${receipt.responseId}`),
    );
    expect(read.answers).toEqual({ f_rating: 'good', f_note: 'It was fine.' });
    expect(JSON.stringify(read.answers)).not.toContain('Counted');
    const viewed = await rowsOf<{ subject_party_id: string | null; actor_id: string }>(
      t.tenantA,
      `SELECT subject_party_id, actor_id FROM app.audit_event
        WHERE action = 'forms.response.viewed' AND entity_id = $1`,
      [receipt.responseId],
    );
    expect(viewed).toEqual([
      { subject_party_id: read.personId, actor_id: t.managerA.membershipId },
    ]);
    await answer(send(t.managerA, 'GET', `${FORMS}/${form.id}/responses`));
    expect(
      await rowsOf(
        t.tenantA,
        `SELECT 1 FROM app.audit_event WHERE action = 'forms.response.viewed' AND entity_id = $1`,
        [receipt.responseId],
      ),
    ).toHaveLength(1);
  });

  it('count and download the answers staff may see, leaving out spam, and record the download', async () => {
    const { form, version } = await aForm();
    await answer(submitAs(applicantA, form.id, sent(version.id, { f_count: 'Counted' })), 201);
    const spam = await answer<Receipt>(
      submitAs(otherApplicantA, form.id, sent(version.id, { f_rating: 'spam' })),
      201,
    );
    await answer(
      send(t.managerA, 'POST', `/console/form-responses/${spam.responseId}/spam`, {
        reason: 'test',
      }),
    );

    const summary = await answer<{ responses: number; questions: unknown[] }>(
      send(t.managerA, 'GET', `${FORMS}/${form.id}/answer-summary`),
    );
    // Every question here is text, so there is nothing to chart.
    expect(summary).toEqual({ responses: 1, more: false, questions: [] });
    const list = await answer<{ forms: { id: string; responses: number }[] }>(
      send(t.managerA, 'GET', FORMS),
    );
    expect(list.forms.find(({ id }) => id === form.id)?.responses).toBe(1);
    expect(
      await rowsOf(
        t.tenantA,
        `SELECT 1 FROM app.audit_event WHERE action = 'forms.form.responses_exported'`,
      ),
    ).toEqual([]);

    const download = await answer<{
      fields: { fieldId: string }[];
      responses: Response[];
      more: boolean;
    }>(send(t.managerA, 'GET', `${FORMS}/${form.id}/response-export`));
    expect(download.fields.map((field) => field.fieldId)).toEqual(['f_rating', 'f_note']);
    expect(download.responses).toHaveLength(1);
    expect(download.responses[0]?.answers).toEqual({ f_rating: 'good', f_note: 'It was fine.' });
    expect(JSON.stringify(download)).not.toContain('Counted');
    const exported = await rowsOf<{ entity_id: string; actor_id: string }>(
      t.tenantA,
      `SELECT entity_id, actor_id FROM app.audit_event
        WHERE action = 'forms.form.responses_exported'`,
    );
    expect(exported).toEqual([{ entity_id: form.id, actor_id: t.managerA.membershipId }]);

    // Every response at once takes its own permission, and reading them one at a time as well.
    for (const [key, permission, reads] of [
      ['custom_reads_responses', 'forms.responses.read', 200],
      ['custom_exports_responses', 'forms.responses.export', 403],
    ] as const) {
      await rowsOf(
        t.tenantA,
        `INSERT INTO app.tenant_role (tenant_id, key, name, permissions, created_by, updated_by)
         VALUES ('${t.tenantA.id}', '${key}', '${key}', '{${permission}}',
                 '${t.managerA.membershipId}', '${t.managerA.membershipId}')`,
      );
      const actor = await addActor(t.tenantA, [key]);
      const member: Member = { ...actor, membershipId: actor.id, app: 'console' };
      expect((await send(member, 'GET', `${FORMS}/${form.id}/responses`)).statusCode).toBe(reads);
      expect((await send(member, 'GET', `${FORMS}/${form.id}/response-export`)).statusCode).toBe(
        403,
      );
    }
  });

  it('page with a cursor, filter by route and refuse a cursor that is not theirs', async () => {
    const { form, version } = await aForm();
    for (let index = 0; index < 3; index += 1) {
      await answer(
        submitAs(index === 0 ? applicantA : otherApplicantA, form.id, sent(version.id)),
        201,
      );
    }
    const all = await answer<Page>(send(t.managerA, 'GET', `${FORMS}/${form.id}/responses`));
    expect(all.responses).toHaveLength(3);
    const none = await answer<Page>(
      send(t.managerA, 'GET', `${FORMS}/${form.id}/responses?route=anonymous`),
    );
    expect(none.responses).toEqual([]);
    expect(
      (await send(t.managerA, 'GET', `${FORMS}/${form.id}/responses?cursor=AAAA`)).statusCode,
    ).toBe(400);
    expect(
      (await send(t.managerA, 'GET', `${FORMS}/${form.id}/responses?view=nope`)).statusCode,
    ).toBe(400);
    expect((await send(t.managerA, 'GET', `${FORMS}/${randomUUID()}/responses`)).statusCode).toBe(
      404,
    );
  });

  it('see another tenant’s responses as missing on every route, and change nothing', async () => {
    const { form, version } = await aForm();
    const receipt = await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201);
    const before = await counts();

    const routes: [Method, (form: string, response: string) => string, unknown][] = [
      ['GET', (f) => `${FORMS}/${f}/responses`, undefined],
      ['GET', (f) => `${FORMS}/${f}/response-totals`, undefined],
      ['GET', (f) => `${FORMS}/${f}/answer-summary`, undefined],
      ['GET', (f) => `${FORMS}/${f}/response-export`, undefined],
      ['GET', (f) => `${FORMS}/${f}/response-trend`, undefined],
      ['GET', (f) => `${FORMS}/${f}/answer-comparison?by=f_rating`, undefined],
      ['GET', (f) => `${FORMS}/${f}/watch`, undefined],
      ['PUT', (f) => `${FORMS}/${f}/watch`, { howOften: 'soon' }],
      ['PUT', (_f, r) => `/console/form-responses/${r}/follow-up`, everythingDone],
      ['PUT', (_f, r) => `/console/form-responses/${r}/place`, { place: 'given_up' }],
      ['GET', (_f, r) => `/console/form-responses/${r}/notes`, undefined],
      ['POST', (_f, r) => `/console/form-responses/${r}/notes`, { body: 'A note.' }],
      ['GET', (_f, r) => `/console/form-responses/${r}`, undefined],
      ['POST', (_f, r) => `/console/form-responses/${r}/spam`, { reason: 'test' }],
      ['POST', (_f, r) => `/console/form-responses/${r}/not-spam`, undefined],
    ];
    for (const [method, url, body] of routes) {
      const outside = await send(t.managerB, method, url(form.id, receipt.responseId), body);
      const missing = await send(t.managerB, method, url(randomUUID(), randomUUID()), body);
      expect(outside.statusCode, url(form.id, receipt.responseId)).toBe(404);
      expectLooksMissing(outside, missing);
    }
    expect(await counts()).toEqual(before);
  });

  it('finds an anonymous response by its reference, which never leaves the body', async () => {
    const { form, version } = await aForm({ respondents: 'anonymous' });
    const reference = newToken();
    const token = await tokenHash(HASH_KEY, reference);
    const made = await submit({
      slug: t.tenantA.slug,
      formId: form.id,
      formVersionId: version.id,
      answers: { f_rating: 'good' },
      tokenHash: token,
      proofHash: null,
    });
    expect(made.code).toBeNull();

    const found = await answer<Response>(
      send(t.managerA, 'POST', '/console/form-responses/lookup', { reference }),
    );
    expect(found).toMatchObject({
      id: made.response_id,
      route: 'anonymous',
      personId: null,
      sentWithoutCheck: true,
    });
    expect(JSON.stringify(found)).not.toContain(reference);
    const viewed = await events(t.tenantA, 'forms.response.viewed');
    expect(viewed.filter((row) => row.entity_id === made.response_id)).toHaveLength(1);

    const wrong = 'AgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE';
    expect(
      (await send(t.managerA, 'POST', '/console/form-responses/lookup', { reference: wrong }))
        .statusCode,
    ).toBe(404);
    expect(
      (await send(t.managerA, 'POST', '/console/form-responses/lookup', { reference: 'short' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send(t.managerB, 'POST', '/console/form-responses/lookup', { reference })).statusCode,
    ).toBe(404);

    const without = await answer<Page>(
      send(t.managerA, 'GET', `${FORMS}/${form.id}/responses?view=without_check`),
    );
    expect(without.responses.map((response) => response.id)).toEqual([made.response_id]);
    const totals = await answer<Totals>(
      send(t.managerA, 'GET', `${FORMS}/${form.id}/response-totals`),
    );
    expect(totals).toMatchObject({ received: 1, anonymous: 1, sentWithoutCheck: 1 });
  });
});

describe('marking spam', () => {
  it('keeps a response out of the received list and the count, with one event for each change', async () => {
    const { form, version } = await aForm();
    const receipt = await answer<Receipt>(submitAs(applicantA, form.id, sent(version.id)), 201);
    const url = `/console/form-responses/${receipt.responseId}`;

    const marked = await answer<Summary>(
      send(t.managerA, 'POST', `${url}/spam`, { reason: 'duplicate' }),
    );
    expect(marked.spamReason).toBe('duplicate');
    await answer<Summary>(send(t.managerA, 'POST', `${url}/spam`, { reason: 'duplicate' }));
    const received = await answer<Page>(send(t.managerA, 'GET', `${FORMS}/${form.id}/responses`));
    const spam = await answer<Page>(
      send(t.managerA, 'GET', `${FORMS}/${form.id}/responses?view=spam`),
    );
    expect(received.responses).toEqual([]);
    expect(spam.responses.map((response) => response.id)).toEqual([receipt.responseId]);
    expect(
      await answer<Totals>(send(t.managerA, 'GET', `${FORMS}/${form.id}/response-totals`)),
    ).toMatchObject({ received: 0, spam: 1 });

    const [event, ...more] = (await events(t.tenantA, 'forms.response.marked_spam')).filter(
      (row) => row.entity_id === receipt.responseId,
    );
    expect(more).toEqual([]);
    expect(event).toMatchObject({
      actor_id: t.managerA.membershipId,
      changes: { 'forms.response.spam_reason': { before: null, after: 'duplicate' } },
    });
    const stored = await rowsOf<{ spam_marked_by: string; spam_marked_at: Date }>(
      t.tenantA,
      `SELECT spam_marked_by, spam_marked_at FROM forms.response WHERE id = $1`,
      [receipt.responseId],
    );
    expect(stored[0]?.spam_marked_by).toBe(t.managerA.membershipId);
    expect(stored[0]?.spam_marked_at).toBeInstanceOf(Date);

    const cleared = await answer<Summary>(send(t.managerA, 'POST', `${url}/not-spam`));
    expect(cleared.spamReason).toBeNull();
    await answer<Summary>(send(t.managerA, 'POST', `${url}/not-spam`));
    expect(
      (await events(t.tenantA, 'forms.response.unmarked_spam')).filter(
        (row) => row.entity_id === receipt.responseId,
      ),
    ).toHaveLength(1);
    expect(
      (await answer<Page>(send(t.managerA, 'GET', `${FORMS}/${form.id}/responses`))).responses,
    ).toHaveLength(1);
    expect((await send(t.managerA, 'POST', `${url}/spam`, { reason: 'made up' })).statusCode).toBe(
      400,
    );
  });
});

describe('the anonymous routes', () => {
  const base = (formId: string) => `/public/tenants/${t.tenantA.slug}/forms/${formId}`;

  it('read a form, send a response with a solved check, replay a retry and refuse a proof used again', async (context) => {
    if (!publicFormExists) context.skip();
    const { form, version } = await aForm({ respondents: 'anonymous' });
    const open = await answer<{ formVersionId: string }>(send(undefined, 'GET', base(form.id)));
    expect(open.formVersionId).toBe(version.id);

    const proofOf = async () => {
      const issued = await answer<{ challenge: string; difficulty: number }>(
        send(undefined, 'GET', `${base(form.id)}/challenge`),
      );
      return solve(issued.challenge, issued.difficulty);
    };
    const post = (body: object, key: string) =>
      t.send(undefined, 'POST', `${base(form.id)}/responses`, body, 'console', null, key);
    const token = newToken();
    const request = async (change: object = {}) => ({
      formVersionId: version.id,
      respondentToken: token,
      proof: await proofOf(),
      answers: { f_rating: 'good' },
      ...change,
    });

    const key = randomUUID();
    const used = await request();
    const first = await answer<Receipt>(post(used, key), 201);
    expect(first.confirmationMessage).toBe('Thank you for telling us.');
    expect((await answer<Receipt>(post(await request(), key), 201)).responseId).toBe(
      first.responseId,
    );
    expect((await post(await request({ answers: { f_rating: 'poor' } }), key)).statusCode).toBe(
      409,
    );

    const again = await post({ ...used, respondentToken: newToken() }, randomUUID());
    expect(again.statusCode).toBe(400);
    expect(again.json<{ type: string }>().type).toBe('/problems/proof-invalid');
    const wrong = await post(
      {
        ...used,
        respondentToken: newToken(),
        proof: { ...(await proofOf()), nonces: Array(16).fill(0) },
      },
      randomUUID(),
    );
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<{ type: string }>().type).toBe('/problems/proof-invalid');
    const stored = await rowsOf<{ n: number }>(
      t.tenantA,
      `SELECT count(*)::int AS n FROM forms.response WHERE form_id = $1`,
      [form.id],
    );
    expect(stored).toEqual([{ n: 1 }]);

    const outside = await send(
      undefined,
      'GET',
      `/public/tenants/${t.tenantB.slug}/forms/${form.id}`,
    );
    expectLooksMissing(
      outside,
      await send(undefined, 'GET', `/public/tenants/${t.tenantB.slug}/forms/${randomUUID()}`),
    );
  });
});

describe('an anonymous form that takes no more', () => {
  it('says why, and refuses a response sent before the page knew', async () => {
    const { form, version } = await aForm({
      respondents: 'anonymous',
      responseLimit: 1,
      closedMessage: 'Join the waiting list.',
    });
    const base = `/public/tenants/${t.tenantA.slug}/forms/${form.id}`;
    const post = async () => {
      const { challenge, difficulty } = await answer<{ challenge: string; difficulty: number }>(
        send(undefined, 'GET', `${base}/challenge`),
      );
      return t.send(
        undefined,
        'POST',
        `${base}/responses`,
        {
          formVersionId: version.id,
          respondentToken: newToken(),
          proof: await solve(challenge, difficulty),
          answers: { f_rating: 'good' },
        },
        'console',
        null,
        randomUUID(),
      );
    };
    // The challenge is had before the last place goes, as on a page left open.
    const late = await answer<{ challenge: string; difficulty: number }>(
      send(undefined, 'GET', `${base}/challenge`),
    );
    await answer(post(), 201);

    expect(await answer(send(undefined, 'GET', base))).toMatchObject({
      state: 'full',
      closedMessage: 'Join the waiting list.',
      description: '',
      formVersionId: null,
      definition: null,
    });
    const refused = await t.send(
      undefined,
      'POST',
      `${base}/responses`,
      {
        formVersionId: version.id,
        respondentToken: newToken(),
        proof: await solve(late.challenge, late.difficulty),
        answers: { f_rating: 'good' },
      },
      'console',
      null,
      randomUUID(),
    );
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ type: string }>().type).toBe('/problems/form-full');
  });
});

describe('the anonymous routes’ database calls', () => {
  const settings = {
    proofKey: KEY('a'),
    hashKey: KEY('b'),
    difficulty: 8,
    noProof: true,
  };
  const deps = () =>
    formsPublicDependencies(
      pool,
      {
        notFound: () => new ApiError(404),
        refuse: (_status, detail, errors) => new ApiError(400, detail, { errors }),
      },
      settings,
      undefined,
    );
  const hash = () => randomBytes(32);

  async function aSubmission(change: object = {}) {
    const { form, version } = await aForm({ respondents: 'anonymous' });
    return {
      slug: t.tenantA.slug,
      formId: form.id,
      formVersionId: version.id,
      answers: { f_rating: 'good' },
      tokenHash: hash(),
      keyHash: hash(),
      requestHash: hash(),
      proofHash: hash(),
      requestId: randomUUID(),
      ...change,
    };
  }

  it('write one response for a key, replay it, and refuse a key or proof used for something else', async () => {
    const { forms } = deps();
    const submission = await aSubmission();

    const first = await forms.submit(submission);
    expect(first.code).toBe('ok');
    const replay = await forms.submit({
      ...submission,
      tokenHash: hash(),
      proofHash: hash(),
    });
    expect(replay).toEqual(first);
    expect(await forms.submit({ ...submission, requestHash: hash() })).toEqual({
      code: 'key_reused',
    });
    expect(await forms.submit({ ...submission, keyHash: hash(), tokenHash: hash() })).toEqual({
      code: 'proof_used',
    });
    expect(await forms.submit({ ...submission, keyHash: hash(), proofHash: hash() })).toEqual({
      code: 'key_reused',
    });
    const stored = await rowsOf<{ n: number; events: number }>(
      t.tenantA,
      `SELECT count(*)::int AS n,
              (SELECT count(*)::int FROM app.audit_event
                WHERE action = 'forms.response.submitted' AND request_id = $2) AS events
         FROM forms.response WHERE form_id = $1`,
      [submission.formId, submission.requestId],
    );
    expect(stored).toEqual([{ n: 1, events: 1 }]);
  });

  it('answer not found for an unknown tenant, a signed-in form or another tenant’s, and form-changed for a version the form does not take', async () => {
    const { forms } = deps();
    const submission = await aSubmission();
    const signedIn = await aForm();

    expect(await forms.submit({ ...submission, slug: 'no-such-tenant' })).toEqual({
      code: 'not_found',
    });
    expect(await forms.submit({ ...submission, slug: t.tenantB.slug })).toEqual({
      code: 'not_found',
    });
    expect(await forms.submit({ ...submission, formId: signedIn.form.id })).toEqual({
      code: 'not_found',
    });
    expect(await forms.submit({ ...submission, formVersionId: signedIn.version.id })).toEqual({
      code: 'form_changed',
    });
    expect(
      await rowsOf(t.tenantA, 'SELECT 1 FROM forms.response WHERE form_id = $1', [
        submission.formId,
      ]),
    ).toEqual([]);
  });

  it('count a key in its window apart from every other, and spend a proof once', async () => {
    const { limits, proofs } = deps();
    const subject = randomUUID();

    const counted = [
      await limits.count('public_form_submit', subject, 3600),
      await limits.count('public_form_submit', subject, 3600),
      await limits.count('public_form_challenge', subject, 3600),
    ];
    expect(counted.map(({ count }) => count)).toEqual([1, 2, 1]);

    const proof = hash();
    const issuedAt = new Date(Date.now() - 60_000);
    expect(await proofs.claim(proof, issuedAt)).toBe(true);
    expect(await proofs.claim(proof, issuedAt)).toBe(false);
    expect(await proofs.claim(hash(), issuedAt)).toBe(true);
  });
});
