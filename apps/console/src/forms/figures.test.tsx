// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Impact adds to a form's responses page: what the answers come to,
// recorded as a result.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const ok = (body: unknown) => ({ status: 200, body });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FORM = uuid(1);
const FRAMEWORK = uuid(2);
const HOURS = uuid(3);
const stamp = '2026-10-15T10:00:00.000Z';

const hours = {
  frameworkId: FRAMEWORK,
  framework: 'More time given',
  indicatorId: HOURS,
  name: 'Hours volunteered',
  unit: 'hours',
  unitLabel: '',
  currency: null,
  aggregation: 'sum',
  question: 'How many hours did you give?',
  answered: 23,
  total: 184,
  average: 8,
};

const figures = (change: object = {}, results: object[] = []) => ({
  title: 'Volunteer survey',
  more: false,
  indicators: [{ ...hours, ...change }],
  results,
  moreResults: 0,
});

const recorded = {
  id: uuid(9),
  frameworkId: FRAMEWORK,
  indicatorId: HOURS,
  periodStart: '2026-07-01',
  periodEnd: '2026-09-30',
  value: 60,
};

type Session = NonNullable<Parameters<typeof consoleSession>[0]>;

const reads = (modules: Session['modules']) => ({
  'GET /auth/session': ok(consoleSession({ roles: ['programme_manager'], modules })),
  [`GET /console/forms/${FORM}`]: ok({
    id: FORM,
    title: 'Volunteer survey',
    description: '',
    respondents: 'both',
    kind: 'feedback',
    opensAt: null,
    closesAt: null,
    retentionMonths: 12,
    confirmationMessage: '',
    responseLimit: null,
    waitingList: false,
    oneEach: false,
    closedMessage: '',
    sendReceipt: false,
    followUp: false,
    status: 'published',
    archivedAt: null,
    latestVersion: 1,
    createdAt: stamp,
    updatedAt: stamp,
  }),
  [`GET /console/forms/${FORM}/versions`]: ok({ versions: [] }),
  [`GET /console/forms/${FORM}/response-totals`]: ok({
    received: 23,
    signedIn: 0,
    anonymous: 23,
    sentWithoutCheck: 0,
    spam: 0,
    responseLimit: null,
    places: null,
    followUp: null,
  }),
  [`GET /console/forms/${FORM}/response-trend`]: ok({ unit: 'day', points: [] }),
  [`GET /console/forms/${FORM}/answer-summary`]: ok({ responses: 23, more: false, questions: [] }),
  [`GET /console/forms/${FORM}/watch`]: ok({
    howOften: 'off',
    updatedAt: '1970-01-01T00:00:00.000Z',
  }),
  [`GET /console/forms/${FORM}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
  'GET /console/outcome-programmes': ok({ programmes: [] }),
});

const soFar = `GET /console/form-figures?formId=${FORM}`;
const RECORD = 'POST /console/form-figures';

describe("the figures on a form's responses page", () => {
  it('records what the answers come to over a period', async () => {
    const answers = [figures(), figures({}, [recorded])];
    const sent = stubApi({
      ...reads(['forms', 'impact']),
      [soFar]: () => ok(answers.length > 1 ? answers.shift() : answers[0]),
      [`${soFar}&from=2026-07-01&to=2026-09-30`]: ok(
        figures({ answered: 3, total: 60, average: 20 }),
      ),
      [RECORD]: {
        status: 201,
        body: {
          ...recorded,
          programmeId: null,
          applicationId: null,
          reportId: null,
          projectId: null,
          formId: FORM,
          caseServiceId: null,
          source: 'form',
          note: '',
          evidence: [],
          recordedAt: stamp,
          updatedAt: stamp,
        },
      },
    });
    openConsole(`/northfield/forms/${FORM}/responses`);
    const panel = within(await screen.findByRole('region', { name: 'Figures for Impact' }));
    expect(panel.getByText('184 hours')).toBeTruthy();
    expect(panel.getByText('8 hours')).toBeTruthy();

    const user = userEvent.setup();
    await user.click(panel.getByRole('button', { name: /^Record a result/ }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Record result' }));
    expect(await dialog.findAllByText('Enter the date the period starts.')).toBeTruthy();
    await user.type(dialog.getByLabelText('Answers from'), '2026-07-01');
    await user.type(dialog.getByLabelText('Answers to'), '2026-09-30');
    const total = await dialog.findByRole('radio', { name: 'The total: 60 hours' });
    expect((total as HTMLInputElement).checked).toBe(true);
    expect(dialog.getByText('Very few people answered')).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Record result' }));

    expect(await screen.findByText('The result is recorded.')).toBeTruthy();
    expect(sent.find(({ key }) => key === RECORD)?.body).toEqual({
      formId: FORM,
      indicatorId: HOURS,
      programmeId: null,
      periodStart: '2026-07-01',
      periodEnd: '2026-09-30',
      rule: 'total',
      note: 'The total of the answers to "How many hours did you give?".',
    });
    const results = within(await panel.findByRole('table', { name: /latest first/ }));
    expect(results.getByText('60 hours')).toBeTruthy();
  });

  it('shows nothing for a form that asks for no indicator', async () => {
    stubApi({
      ...reads(['forms', 'impact']),
      [soFar]: ok({ ...figures(), indicators: [] }),
    });
    openConsole(`/northfield/forms/${FORM}/responses`);
    expect(await screen.findByRole('heading', { name: 'Each response' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Figures for Impact' })).toBeNull();
  });

  it('asks nothing of Impact while it is off', async () => {
    const sent = stubApi(reads(['forms']));
    openConsole(`/northfield/forms/${FORM}/responses`);
    expect(await screen.findByRole('heading', { name: 'Each response' })).toBeTruthy();
    expect(sent.some(({ key }) => key.includes('form-figures'))).toBe(false);
  });
});
