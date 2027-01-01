// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Impact adds to Case Management's figures: a service's numbers,
// recorded as a result.

import { defaultCaseLists } from '@pixel-scientists/cases/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const ok = (body: unknown) => ({ status: 200, body });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SERVICE = uuid(1);
const FRAMEWORK = uuid(2);
const PEOPLE = uuid(3);
const HOME = uuid(4);
const stamp = '2026-10-15T10:00:00.000Z';

const recorded = {
  id: uuid(9),
  frameworkId: FRAMEWORK,
  indicator: 'People housed',
  unit: 'people',
  unitLabel: '',
  currency: null,
  periodStart: '2026-07-01',
  periodEnd: '2026-09-30',
  value: 12,
};

const counts = (closed: number | null, reached: number | null) => [
  { measure: 'referred', outcomeId: null, outcome: null, count: 20 },
  { measure: 'opened', outcomeId: null, outcome: null, count: 18 },
  { measure: 'closed', outcomeId: null, outcome: null, count: closed },
  { measure: 'reached', outcomeId: HOME, outcome: 'A safe home', count: reached },
  { measure: 'reached_or_partly', outcomeId: HOME, outcome: 'A safe home', count: 14 },
];

const casework = (change: object = {}) => ({
  service: 'Housing advice',
  framework: { id: FRAMEWORK, name: 'Housed and well' },
  lastMonth: '2026-09',
  indicators: [
    {
      indicatorId: PEOPLE,
      name: 'People housed',
      outcome: 'A safe home',
      unit: 'people',
      unitLabel: '',
      currency: null,
    },
  ],
  counts: counts(6, null),
  results: [],
  moreResults: 0,
  ...change,
});

type Session = NonNullable<Parameters<typeof consoleSession>[0]>;

const month = {
  month: '2026-09',
  referred: 4,
  opened: 4,
  closed: 6,
  declined: 0,
  waiting: 1,
  open: 9,
  waitDays: 7,
};

const reads = (modules: Session['modules'], roles: Session['roles'] = both) => ({
  'GET /auth/session': ok(consoleSession({ roles, modules })),
  'GET /console/case-figures': ok(figures),
  [`GET /console/case-figures?serviceId=${SERVICE}`]: ok(figures),
  'GET /console/case-figure-lists': ok({ lists: defaultCaseLists, updatedAt: null }),
});

const both: NonNullable<Session['roles']> = ['case_manager', 'programme_manager'];
const figures = {
  services: [{ id: SERVICE, name: 'Housing advice' }],
  months: [month],
  caseloads: [],
  sources: [],
  endReasons: [],
  outcomes: [],
};

const soFar = `GET /console/casework-figures?serviceId=${SERVICE}`;
const RECORD = 'POST /console/casework-figures';
const page = `/northfield/cases/figures?serviceId=${SERVICE}`;
const panelIn = async () =>
  within(await screen.findByRole('region', { name: 'Results for Impact' }));

describe('the results on the case figures page', () => {
  it('records what a service comes to over some months', async () => {
    const answers = [casework(), casework({ results: [recorded] })];
    const sent = stubApi({
      ...reads(['cases', 'impact']),
      [soFar]: () => ok(answers.length > 1 ? answers.shift() : answers[0]),
      [`${soFar}&from=2026-09&to=2026-09`]: ok(casework()),
      [`${soFar}&from=2026-07&to=2026-09`]: ok(casework({ counts: counts(15, 12) })),
      [RECORD]: {
        status: 201,
        body: {
          id: recorded.id,
          frameworkId: FRAMEWORK,
          indicatorId: PEOPLE,
          periodStart: recorded.periodStart,
          periodEnd: recorded.periodEnd,
          value: 12,
          programmeId: null,
          applicationId: null,
          reportId: null,
          projectId: null,
          formId: null,
          caseServiceId: SERVICE,
          source: 'casework',
          note: '',
          evidence: [],
          recordedAt: stamp,
          updatedAt: stamp,
        },
      },
    });
    openConsole(page);
    const panel = await panelIn();
    const user = userEvent.setup();
    await user.click(await panel.findByRole('button', { name: 'Record a result' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Record result' }));
    expect((await dialog.findAllByText('Choose what to count.')).length).toBeGreaterThan(0);
    expect(dialog.getAllByText('Choose an indicator.').length).toBeGreaterThan(0);

    await user.selectOptions(dialog.getByLabelText('What to count'), 'Reached: A safe home');
    // One month comes to too few people, and says so before anything is sent.
    expect(await dialog.findByText(/fewer than five cases/)).toBeTruthy();
    await user.selectOptions(dialog.getByLabelText('First month'), 'July 2026');
    expect(await dialog.findByText('The result to record is 12.')).toBeTruthy();
    await user.selectOptions(dialog.getByLabelText('Indicator'), 'People housed');
    await user.click(dialog.getByRole('button', { name: 'Record result' }));

    expect(await screen.findByText('The result is recorded.')).toBeTruthy();
    expect(sent.find(({ key }) => key === RECORD)?.body).toEqual({
      serviceId: SERVICE,
      indicatorId: PEOPLE,
      measure: 'reached',
      outcomeId: HOME,
      from: '2026-07',
      to: '2026-09',
      note: 'Reached: A safe home. Counted from the cases in Housing advice.',
    });
    const results = within(await panel.findByRole('table', { name: /latest first/ }));
    expect(results.getByRole('link', { name: 'People housed' })).toBeTruthy();
    expect(results.getByText('12')).toBeTruthy();
  });

  it('asks for a service first, and says when one has no framework', async () => {
    stubApi({
      ...reads(['cases', 'impact']),
      [soFar]: ok(
        casework({ framework: null, indicators: [], counts: counts(6, null).slice(0, 3) }),
      ),
    });
    openConsole('/northfield/cases/figures');
    const panel = await panelIn();
    expect(panel.getByText(/Choose a service at the top/)).toBeTruthy();
    await userEvent.setup().selectOptions(screen.getByLabelText('Service'), 'Housing advice');
    expect(await screen.findByText(/no framework in use/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record a result' })).toBeNull();
  });

  it('asks nothing of Impact while it is off, or for someone who cannot read it', async () => {
    for (const [modules, roles] of [
      [['cases'], both],
      [['cases', 'impact'], ['case_manager']],
    ] as const) {
      const sent = stubApi(reads([...modules], [...roles]));
      const { unmount } = openConsole(page);
      expect(await screen.findByRole('heading', { name: 'Case figures' })).toBeTruthy();
      expect(await screen.findByText('Usual wait')).toBeTruthy();
      expect(sent.some(({ key }) => key.includes('casework-figures'))).toBe(false);
      unmount();
    }
  });
});

describe('Case Management for a role that opens no case', () => {
  const permitted = (permissions: string[]) => ({
    'GET /auth/session': ok({
      ...consoleSession({ roles: ['case_manager'], modules: ['grants', 'cases'] }),
      permissions,
    }),
  });

  it('says so and who to ask, where the role has no page of its own (#1194)', async () => {
    stubApi(permitted(['cases.cases.allocate']));
    openConsole('/northfield/cases');

    expect(await screen.findByRole('heading', { name: 'You cannot open a case' })).toBeTruthy();
    expect(screen.getByText(/Ask an administrator/)).toBeTruthy();
  });

  it.each([
    ['cases.settings.manage', '/northfield/cases/settings/services'],
    ['cases.figures.read', '/northfield/cases/figures'],
  ])('takes %s to its own page (#1188)', async (permission, path) => {
    stubApi(permitted([permission]));
    openConsole('/northfield/cases');
    await waitFor(() => {
      expect(window.location.pathname).toBe(path);
    });
  });
});
