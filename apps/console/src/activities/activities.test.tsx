// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A project's page as the whole console shows it, with what Impact and Fund
// Accounting add to it.

import { shippedDcaSettings } from '@pixel-scientists/dca/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PROJECT = uuid(1);
const FRAMEWORK = uuid(2);
const OUTCOME = uuid(3);
const LEARNERS = uuid(4);
const stamp = '2026-11-01T09:00:00.000Z';
/** Whether Fund Accounting knows of the project, asked before its page is. */
const knownFunds = `GET /console/award-funds?q=&show=all&use=${PROJECT}&page=1`;

const project = {
  id: PROJECT,
  reference: 'P-007',
  name: 'Harbour hub',
  kind: { key: 'delivery', label: 'Service or programme' },
  stage: { key: 'running', label: 'Running', phase: 'during' },
  activity: null,
  lead: null,
  startsOn: null,
  endsOn: null,
  currency: 'GBP',
  figures: { budgetMinor: 1_000_000, spentMinor: 0, promisedMinor: 0, leftMinor: 1_000_000 },
  next: null,
  milestonesLate: 0,
  closedAt: null,
  summary: '',
  closeNote: '',
  frameworks: [{ id: FRAMEWORK, name: 'Digital skills' }],
  frameworkIds: [FRAMEWORK],
  milestones: [],
  team: [],
  partners: [],
  budget: [],
  budgetSetAt: null,
  categories: [],
  months: [],
  documents: [],
  counts: { purchases: 0, contracts: 0, costs: 0, support: 0 },
  createdAt: stamp,
  updatedAt: stamp,
};

const outcomes = (value: number | null) => ({
  name: 'Harbour hub',
  frameworks: [
    {
      id: FRAMEWORK,
      name: 'Digital skills',
      archived: false,
      indicators: [
        {
          id: LEARNERS,
          name: 'Learners who finish',
          outcome: 'People gain skills',
          unit: 'count',
          unitLabel: '',
          currency: null,
          value,
          resultCount: value === null ? 0 : 1,
          latestPeriodEnd: value === null ? null : '2026-09-30',
        },
      ],
    },
  ],
  results:
    value === null
      ? []
      : [
          {
            id: uuid(5),
            frameworkId: FRAMEWORK,
            indicatorId: LEARNERS,
            periodStart: '2026-07-01',
            periodEnd: '2026-09-30',
            value,
            evidenceCount: 0,
          },
        ],
  more: 0,
});

const framework = {
  id: FRAMEWORK,
  name: 'Digital skills',
  description: '',
  outcomes: { [OUTCOME]: { name: 'People gain skills', description: '' } },
  indicators: {
    [LEARNERS]: {
      outcomeId: OUTCOME,
      name: 'Learners who finish',
      unit: 'count',
      unitLabel: '',
      currency: null,
      direction: 'increase',
      aggregation: 'sum',
    },
  },
  version: 1,
  archivedAt: null,
  createdAt: stamp,
  updatedAt: stamp,
};

const page = { total: 0, page: 1, pageSize: 25 };

const reads = (session: NonNullable<Parameters<typeof consoleSession>[0]>) => ({
  'GET /auth/session': ok(consoleSession(session)),
  'GET /console/activity-settings': ok({ ...shippedDcaSettings, updatedAt: null }),
  'GET /console/activity-choices': ok({
    staff: [],
    currencies: ['GBP'],
    frameworks: [{ id: FRAMEWORK, name: 'Digital skills' }],
    programmes: [],
    nextReference: 'P-008',
    payments: false,
    funds: true,
  }),
  [`GET /console/projects/${PROJECT}`]: ok(project),
  [`GET /console/projects/${PROJECT}/costs`]: ok({ ...page, costs: [], currency: 'GBP' }),
  [`GET /console/projects/${PROJECT}/tasks`]: ok({ tasks: [], assignable: [] }),
  [`GET /console/purchases?show=all&project=${PROJECT}`]: ok({ ...page, purchases: [] }),
  [`GET /console/supplier-contracts?show=all&project=${PROJECT}`]: ok({ ...page, contracts: [] }),
  [`GET /console/grantee-support?project=${PROJECT}`]: ok({
    ...page,
    support: [],
    minutes: 0,
    grantees: 0,
  }),
});

const outcomesKey = `GET /console/project-outcomes?projectId=${PROJECT}`;

describe("a project's page", () => {
  it('takes a result for the project, and shows it in the results', async () => {
    const answers = [outcomes(null), outcomes(41)];
    const sent = stubApi({
      ...reads({
        roles: ['activities_manager', 'programme_manager'],
        modules: ['dca', 'impact'],
      }),
      [outcomesKey]: () => ok(answers.length > 1 ? answers.shift() : answers[0]),
      [`GET /console/outcome-frameworks/${FRAMEWORK}`]: ok(framework),
      'POST /console/indicator-results': {
        status: 201,
        body: {
          id: uuid(5),
          frameworkId: FRAMEWORK,
          indicatorId: LEARNERS,
          programmeId: null,
          applicationId: null,
          projectId: PROJECT,
          formId: null,
          caseServiceId: null,
          reportId: null,
          periodStart: '2026-07-01',
          periodEnd: '2026-09-30',
          value: 41,
          source: 'project',
          recordedAt: stamp,
          updatedAt: stamp,
          evidenceCount: 0,
          note: '',
          evidence: [],
        },
      },
    });
    openConsole(`/northfield/activities/projects/${PROJECT}`);
    const panel = within(await screen.findByRole('region', { name: 'Outcomes' }));
    expect(panel.getByRole('link', { name: 'Digital skills' }).getAttribute('href')).toBe(
      `/northfield/impact/${FRAMEWORK}`,
    );
    await userEvent.click(panel.getByRole('button', { name: /^Record a result/ }));
    const dialog = within(await screen.findByRole('dialog'));
    // A result for a project is never also for a grant or a programme.
    expect(dialog.queryByLabelText(/Programme/)).toBeNull();
    await userEvent.selectOptions(dialog.getByLabelText('Indicator'), 'Learners who finish');
    await userEvent.type(dialog.getByLabelText('Period starts'), '2026-07-01');
    await userEvent.type(dialog.getByLabelText('Period ends'), '2026-09-30');
    await userEvent.type(dialog.getByLabelText('Result'), '41');
    await userEvent.click(dialog.getByRole('button', { name: 'Record result' }));
    expect(await screen.findByText('The result is recorded.')).toBeTruthy();
    const results = within(await panel.findByRole('table', { name: /latest first/ }));
    expect(results.getByText('41')).toBeTruthy();
    expect(sent.find(({ key }) => key === 'POST /console/indicator-results')?.body).toMatchObject({
      projectId: PROJECT,
      programmeId: null,
      indicatorId: LEARNERS,
      value: 41,
    });
  });

  it('says what funds pay for it, and asks neither tool where it is off', async () => {
    const funded = {
      ...reads({ roles: ['activities_manager', 'funds_manager'], modules: ['dca', 'funds'] }),
      [knownFunds]: ok({ uses: [], total: 1, page: 1, pageSize: 50 }),
      [`GET /console/award-funds/${PROJECT}`]: ok({
        id: PROJECT,
        name: 'Harbour hub',
        use: 'activities',
        programme: null,
        path: `/activities/projects/${PROJECT}`,
        currency: 'GBP',
        amountMinor: 1_000_000,
        allocatedMinor: 0,
        state: 'none',
        closed: false,
        funds: [],
        undatedMinor: 0,
        updatedAt: stamp,
        payments: [],
      }),
    };
    stubApi(funded);
    openConsole(`/northfield/activities/projects/${PROJECT}`);
    const panel = within(await screen.findByRole('region', { name: 'Paid from' }));
    expect(panel.getByText('No fund has been chosen for this project yet.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Outcomes' })).toBeNull();
  });

  it('asks for no page of a project Fund Accounting does not know of yet', async () => {
    const sent = stubApi({
      ...reads({ roles: ['activities_manager', 'funds_manager'], modules: ['dca', 'funds'] }),
      [knownFunds]: ok({ uses: [], total: 0, page: 1, pageSize: 50 }),
    });
    openConsole(`/northfield/activities/projects/${PROJECT}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Harbour hub' })).toBeTruthy();
    await waitFor(() => {
      expect(sent.some(({ key }) => key === knownFunds)).toBe(true);
    });
    expect(sent.some(({ key }) => key === `GET /console/award-funds/${PROJECT}`)).toBe(false);
    expect(screen.queryByRole('region', { name: 'Paid from' })).toBeNull();
  });
});
