// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures from a form's answers through the whole API against the test
// database, as app_api: Forms adds the answers up, Impact records what they
// come to. The database gives a response its time, so every one here was
// sent today.

import { randomUUID } from 'node:crypto';

import { questionFromIndicator } from '@pixel-scientists/domain/forms';
import {
  impactMessages,
  impactRefusals,
  type FormFigures,
  type Framework,
  type Result,
  type ResultExport,
  type ResultPage,
} from '@pixel-scientists/impact/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  addFormsParts,
  anonymousRow,
  publishVersion,
  responseRow,
  type FormsParts,
} from '../../../packages/db/test/forms/fixtures.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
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

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const FIGURES = '/console/form-figures';

let t: ProgrammeApi;
let analyst: Member;
let today: string;
let yesterday: string;

beforeAll(async () => {
  t = await startProgrammeApi('41171');
  for (const tenant of [t.tenantA, t.tenantB]) {
    await switchModule(tenant, 'impact');
    await switchModule(tenant, 'forms');
  }
  analyst = await addMember(t.tenantA, 'console', 'analyst');
  const [day] = await rowsOf<{ today: string; yesterday: string }>(
    t.tenantA,
    `SELECT (now() AT TIME ZONE timezone)::date::text AS today,
            ((now() AT TIME ZONE timezone)::date - 1)::text AS yesterday
       FROM app.tenant WHERE id = $1`,
    [t.tenantA.id],
  );
  today = day?.today ?? '';
  yesterday = day?.yesterday ?? '';
}, 60_000);

afterAll(async () => {
  // Migration 0021's down refuses while a membership holds a wave 1 role, so
  // the round trip in packages/db/test/migrations.test.ts needs this one gone.
  await rowsOf(t.tenantA, "UPDATE app.membership SET roles = '{reviewer}' WHERE id = $1", [
    analyst.membershipId,
  ]);
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member: Member = t.managerA) =>
  t.send(member, method, url, body);

/** A framework with hours to add up, a score to average and money. */
async function aFramework() {
  const [outcome, hours, score, saved] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const indicator = (name: string, unit: string, aggregation: string) => ({
    outcomeId: outcome,
    name,
    unit,
    direction: 'increase',
    aggregation,
  });
  const { id } = await answer<{ id: string }>(
    send('POST', '/console/outcome-frameworks', {
      name: `Survey outcomes ${randomUUID()}`,
      description: '',
      outcomes: { [outcome]: { name: 'More time given', description: '' } },
      indicators: {
        [hours]: indicator('Hours volunteered', 'hours', 'sum'),
        [score]: indicator('Confidence score', 'number', 'average'),
        [saved]: indicator('Money saved', 'money', 'sum'),
      },
    }),
    201,
  );
  return { id, hours, score, saved };
}

type Made = Awaited<ReturnType<typeof aFramework>>;

const definition = (framework: Made, currency: 'GBP' | 'EUR' = 'GBP') => ({
  sections: [
    {
      id: 's_about',
      title: 'About your time',
      conditions: [],
      fields: (
        [
          ['hours', 'f_hours', 'Hours volunteered', 'hours'],
          ['score', 'f_score', 'Confidence score', 'number'],
          ['saved', 'f_saved', 'Money saved', 'money'],
        ] as const
      ).map(([key, id, name, unit]) =>
        questionFromIndicator(
          {
            frameworkId: framework.id,
            framework: 'Survey outcomes',
            indicatorId: framework[key],
            name,
            unit,
            unitLabel: '',
            currency: unit === 'money' ? currency : null,
          },
          id,
        ),
      ),
    },
  ],
});

/** A published survey that asks for the framework's indicators, with these answers sent today. */
async function aSurvey(
  framework: Made,
  answers: readonly object[],
  currency: 'GBP' | 'EUR' = 'GBP',
): Promise<FormsParts> {
  return asMigratorIn(t.tenantA.id, async (client) => {
    const parts = await addFormsParts(client, t.tenantA, { title: 'Volunteer survey' });
    const version = await publishVersion(client, t.tenantA, parts.form, parts.member, {
      version: 2,
      definition: JSON.stringify(definition(framework, currency)),
    });
    const made = { ...parts, version };
    for (const given of answers) {
      await insertRow(
        client,
        'forms.response',
        anonymousRow(t.tenantA, made, { answers: JSON.stringify(given) }),
      );
    }
    return made;
  });
}

const pounds = (amountMinor: number) => ({ amountMinor, currency: 'GBP' });

const given = [
  { f_hours: 2.5, f_score: 4, f_saved: pounds(1000) },
  { f_hours: 4, f_score: 5, f_saved: pounds(1001) },
  { f_hours: 1.25, f_score: 5 },
];

const body = (form: string, indicatorId: string, change: object = {}) => ({
  formId: form,
  indicatorId,
  programmeId: null,
  periodStart: today,
  periodEnd: today,
  rule: 'total',
  note: '',
  ...change,
});

const read = (form: string, days = '') =>
  answer<FormFigures>(send('GET', `${FIGURES}?formId=${form}${days}`));

describe("what a form's answers come to", () => {
  it('adds up and averages each indicator, leaving out spam and dates not asked for', async () => {
    const framework = await aFramework();
    const survey = await aSurvey(framework, given);
    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(
        client,
        'forms.response',
        anonymousRow(t.tenantA, survey, {
          answers: JSON.stringify({ f_hours: 900 }),
          spam_reason: 'automated',
          spam_marked_by: survey.member,
          spam_marked_at: new Date(),
        }),
      ),
    );

    const so = await read(survey.form);
    expect(so).toMatchObject({ title: 'Volunteer survey', more: false, results: [] });
    expect(
      so.indicators.map(({ name, answered, total, average }) => [name, answered, total, average]),
    ).toEqual([
      ['Hours volunteered', 3, 7.75, 2.58],
      ['Confidence score', 3, 14, 4.67],
      ['Money saved', 2, 2001, 1001],
    ]);
    const before = await read(survey.form, `&to=${yesterday}`);
    expect(before.indicators.map(({ answered, total }) => [answered, total])).toEqual([
      [0, null],
      [0, null],
      [0, null],
    ]);
  });

  it("counts money in the organisation's own currency, and no answer in another", async () => {
    const inBase = (currency: string) =>
      rowsOf(t.tenantA, 'UPDATE app.tenant SET base_currency = $2 WHERE id = $1', [
        t.tenantA.id,
        currency,
      ]);
    await inBase('EUR');
    const framework = await aFramework();
    // An indicator keeps the currency it was made in.
    await inBase('GBP');
    const { name, description, outcomes, indicators } = await answer<Framework>(
      send('GET', `/console/outcome-frameworks/${framework.id}`),
    );
    expect(indicators[framework.saved]?.currency).toBe('EUR');
    expect(indicators[framework.hours]?.currency).toBeNull();
    // What was read can be sent back as it is, but not with another currency.
    const save = (currency: string) =>
      send('PUT', `/console/outcome-frameworks/${framework.id}`, {
        name,
        description,
        outcomes,
        indicators: {
          ...indicators,
          [framework.saved]: { ...indicators[framework.saved], currency },
        },
      });
    expect((await save('EUR')).statusCode).toBe(200);
    expect((await save('GBP')).statusCode).toBe(409);

    const euros = { f_saved: { amountMinor: 1250, currency: 'EUR' } };
    const asked = await aSurvey(framework, [euros, euros], 'EUR');
    expect((await read(asked.form)).indicators.at(-1)).toMatchObject({
      name: 'Money saved',
      currency: 'EUR',
      answered: 2,
      total: 2500,
    });
    const made = await answer<Result>(
      send('POST', FIGURES, body(asked.form, framework.saved)),
      201,
    );
    expect(made.value).toBe(2500);
    const file = await answer<ResultExport>(
      send('GET', `/console/indicator-results-export?frameworkId=${framework.id}`),
    );
    expect(file.csv).toMatch(/Money saved,EUR,.*,25,/);

    const inPounds = await aSurvey(framework, given);
    expect((await read(inPounds.form)).indicators.map(({ name }) => name)).toEqual([
      'Hours volunteered',
      'Confidence score',
    ]);
    const refused = await send('POST', FIGURES, body(inPounds.form, framework.saved));
    expect(refused.statusCode).toBe(400);
  });

  it('records a figure once for a day, says where it came from and takes it out as CSV', async () => {
    const framework = await aFramework();
    const survey = await aSurvey(framework, given);
    const made = await answer<Result>(
      send('POST', FIGURES, body(survey.form, framework.hours, { note: 'From the survey.' })),
      201,
    );
    expect(made).toMatchObject({
      source: 'form',
      formId: survey.form,
      applicationId: null,
      projectId: null,
      value: 7.75,
      note: 'From the survey.',
    });
    const score = await answer<Result>(
      send('POST', FIGURES, body(survey.form, framework.score, { rule: 'average' })),
      201,
    );
    expect(score.value).toBe(4.67);

    const again = await send(
      'POST',
      FIGURES,
      body(survey.form, framework.hours, { periodStart: yesterday }),
    );
    expect(again.statusCode).toBe(409);
    expect(again.json<Problem>().detail).toBe(impactRefusals.formRecorded);
    expect((await read(survey.form)).results).toHaveLength(2);

    const [event] = (await events(t.tenantA, 'impact.result.recorded')).filter(
      (row) => row.entity_id === made.id,
    );
    expect(event?.changes['impact.result.form_id']).toEqual({ after: survey.form });

    const listed = await answer<ResultPage>(
      send('GET', `/console/indicator-results?frameworkId=${framework.id}`),
    );
    expect(listed.results.map(({ form }) => form)).toEqual([
      'Volunteer survey',
      'Volunteer survey',
    ]);
    const file = await answer<ResultExport>(
      send('GET', `/console/indicator-results-export?frameworkId=${framework.id}`),
    );
    expect(file.csv).toContain('Volunteer survey');
    expect(file.csv).toContain('Answers to one of our forms');

    // Removing it lets the same dates be recorded again.
    expect((await send('DELETE', `/console/indicator-results/${made.id}`)).statusCode).toBe(204);
    expect((await send('POST', FIGURES, body(survey.form, framework.hours))).statusCode).toBe(201);
  });

  it('refuses dates with no answers, dates to come and an indicator the form does not ask for', async () => {
    const framework = await aFramework();
    const survey = await aSurvey(framework, given);
    const none = await send(
      'POST',
      FIGURES,
      body(survey.form, framework.hours, { periodStart: yesterday, periodEnd: yesterday }),
    );
    expect(none.statusCode).toBe(409);
    expect(none.json<Problem>().detail).toBe(impactRefusals.noAnswers);
    for (const [change, field, message] of [
      [{ periodEnd: '2999-01-01' }, 'periodEnd', impactMessages.formPeriodEnd],
      [{ indicatorId: randomUUID() }, 'indicatorId', impactMessages.formIndicator],
      [{ programmeId: randomUUID() }, 'programmeId', impactMessages.programme],
    ] as const) {
      const response = await send('POST', FIGURES, body(survey.form, framework.hours, change));
      expect(response.statusCode, field).toBe(400);
      expect(response.json<Problem>().errors).toEqual([{ field: `body.${field}`, message }]);
    }
  });

  it('counts nobody who waits for a place', async () => {
    const framework = await aFramework();
    const survey = await asMigratorIn(t.tenantA.id, async (client) => {
      const parts = await addFormsParts(client, t.tenantA, {
        respondents: 'signed_in',
        response_limit: 1,
        waiting_list: true,
      });
      const version = await publishVersion(client, t.tenantA, parts.form, parts.member, {
        version: 2,
        definition: JSON.stringify(definition(framework)),
      });
      for (const f_hours of [3, 50]) {
        await insertRow(
          client,
          'forms.response',
          responseRow(
            t.tenantA,
            { ...parts, version },
            {
              respondent_person_id: await addPerson(client, t.tenantA),
              answers: JSON.stringify({ f_hours }),
            },
          ),
        );
      }
      return parts;
    });
    expect((await read(survey.form)).indicators[0]).toMatchObject({ answered: 1, total: 3 });
  });

  it('reads as missing without the right to read responses, in another organisation and while Forms is off', async () => {
    const framework = await aFramework();
    const survey = await aSurvey(framework, given);
    const url = `${FIGURES}?formId=${survey.form}`;
    expect((await send('GET', url, undefined, analyst)).statusCode).toBe(404);
    expect((await send('GET', `${FIGURES}?formId=${randomUUID()}`)).statusCode).toBe(404);
    const theirs = await addMember(t.tenantB, 'console', 'programme_manager');
    expect((await send('GET', url, undefined, theirs)).statusCode).toBe(404);
    await switchModule(t.tenantA, 'forms', false);
    expect((await send('GET', url)).statusCode).toBe(404);
    await switchModule(t.tenantA, 'forms');
  });
});
