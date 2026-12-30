// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Insight's screens: reports and runs, a monitoring report with its hidden
// cells in words, the disclosure rule, publication runs and recording a
// submission, and the data contract pages. Synthetic data only, with the API
// stubbed (auth-api.ts). Screens are chosen by the search string of /insight.

import type { Page } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import { consoleSession, problem, stubSignedIn } from './auth-api.ts';
import type { Handler, SentRequest } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, widths } from './auth-axe.ts';

/** Each page loads its code when first opened, which a busy machine can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const REPORT = '33333333-3333-4333-8333-333333333333';
const RUN = '44444444-4444-4444-8444-444444444444';
const FILE = '55555555-5555-4555-8555-555555555555';
/** The member's own membership in the session stub, so the run reads "You". */
const ME = '0b8f7c1e-7a3d-4c55-9a52-2f6f1a9d4e10';
const now = '2027-04-01T10:00:00.000Z';

const permissions = [
  'insight.reports.read',
  'insight.reports.manage',
  'insight.monitoring.report',
  'insight.publications.manage',
  'insight.disclosure_rules.manage',
];

const ok = (body: unknown) => ({ status: 200, body });
const modules = ['grants', 'insight'];

const definition = {
  id: REPORT,
  kind: 'monitoring',
  name: 'Disability monitoring',
  description: null,
  source: 'disability',
  groupBy: {},
  filters: {},
  version: 2,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
};

const shown = (count: number) => ({ suppressed: false, count });

const WAREHOUSE = '66666666-6666-4666-8666-666666666666';
const AWARDS = '88888888-8888-4888-8888-888888888888';
const DASHBOARD = '77777777-7777-4777-8777-777777777777';
const item = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const warehouse = {
  ...definition,
  id: WAREHOUSE,
  kind: 'warehouse',
  name: 'Awards by programme',
  source: 'grants_application',
  measures: { [item(2)]: 'count' },
  groupBy: { [item(3)]: 'programme_title' },
  charts: ['bar', 'table'],
  version: 1,
};

const warehouseRun = {
  run: {
    id: RUN,
    reportId: WAREHOUSE,
    reportVersion: 1,
    kind: 'warehouse',
    outcome: 'shown',
    disclosureRuleVersion: null,
    ranAt: now,
    ranByMembershipId: ME,
  },
  columns: [
    { itemId: item(3), role: 'group' },
    { itemId: item(2), role: 'measure' },
  ],
  rows: [
    ['Arts and heritage', 12],
    ['Safety research', 30],
    ['Skills', 7],
  ],
  truncated: false,
  names: {},
};

/** A tile's report as a ready-made dashboard gives it, with none of a saved one's fields. */
const copyable = {
  kind: 'warehouse',
  name: 'Awards by programme',
  description: null,
  source: 'grants_application',
  measures: { [item(2)]: 'count' },
  groupBy: { [item(3)]: 'status' },
  filters: {},
};

const dashboard = {
  id: DASHBOARD,
  name: 'Board pack figures',
  description: 'What the board sees each quarter.',
  sharedWith: 'everyone',
  teamId: null,
  teamName: null,
  mine: true,
  updatedAt: now,
  tiles: [
    {
      reportId: AWARDS,
      reportName: 'Awards made',
      chart: 'figure',
      target: { value: 60, better: 'higher', within: 20 },
      archived: false,
    },
    {
      reportId: WAREHOUSE,
      reportName: 'Awards by programme',
      chart: 'bar',
      target: null,
      archived: false,
    },
    {
      reportId: WAREHOUSE,
      reportName: 'Awards by programme',
      chart: 'table',
      target: null,
      archived: false,
    },
  ],
};

/** Every award, so its tile is one number: 49, close to the 60 it should reach. */
const awards = {
  ...warehouse,
  id: AWARDS,
  name: 'Awards made',
  groupBy: {},
  filters: { [item(4)]: { field: 'submitted_at', operator: 'gte', value: 'day:12_months_ago' } },
  charts: ['figure', 'table'],
};

const awardsRun = {
  ...warehouseRun,
  run: { ...warehouseRun.run, reportId: AWARDS },
  columns: [{ itemId: item(2), role: 'measure' }],
  rows: [[49]],
};

const month = item(6);
const status = item(7);

/** The Grants dashboard cut down to one tile of each kind. */
const readyMade = {
  tool: 'grants',
  description: 'What has come in, what was decided and what has been paid.',
  tiles: [
    {
      chart: 'figure',
      report: {
        kind: 'warehouse',
        name: 'Applications received',
        description: 'In the last 12 months.',
        source: 'grants_application',
        measures: { [item(2)]: 'count' },
        groupBy: {},
        filters: {},
      },
      figures: {
        columns: [{ itemId: item(2), role: 'measure' }],
        rows: [[128]],
        truncated: false,
        names: {},
      },
    },
    {
      chart: 'heat',
      report: {
        kind: 'warehouse',
        name: 'Where applications are',
        description: null,
        source: 'grants_application',
        measures: { [item(2)]: 'count' },
        groupBy: { [month]: 'month.submitted_at', [status]: 'status' },
        filters: {},
      },
      figures: {
        columns: [
          { itemId: month, role: 'group' },
          { itemId: status, role: 'group' },
          { itemId: item(2), role: 'measure' },
        ],
        rows: [
          ['2026-10', 'draft', 4],
          ['2026-10', 'submitted', 30],
          ['2026-11', 'submitted', 41],
          ['2026-12', 'draft', 9],
        ],
        truncated: false,
        names: {},
      },
    },
    { chart: 'bar', report: { ...copyable, name: 'Applications by status' }, figures: null },
  ],
};

const monitoring = {
  runId: RUN,
  reportId: REPORT,
  reportVersion: 2,
  question: 'disability',
  breakdown: null,
  filter: null,
  disclosureRule: { version: 3, threshold: 10, minimumGroup: 20 },
  columnNames: [],
  result: {
    status: 'shown',
    table: {
      columns: [],
      rows: [
        { option: 'yes', cells: [], total: shown(30) },
        { option: 'no', cells: [], total: { suppressed: true } },
        { option: 'prefer_not_to_say', cells: [], total: { suppressed: true } },
      ],
      totals: { cells: [], total: shown(45) },
    },
  },
};

/** The same question by outcome: one small group hidden, with another beside it. */
const byOutcome = {
  ...monitoring,
  breakdown: 'outcome',
  result: {
    status: 'shown',
    table: {
      columns: ['accepted', 'declined'],
      rows: [
        { option: 'yes', cells: [shown(30), shown(90)], total: shown(120) },
        {
          option: 'no',
          cells: [{ suppressed: true }, { suppressed: true }],
          total: shown(60),
        },
        {
          option: 'prefer_not_to_say',
          cells: [{ suppressed: true }, { suppressed: true }],
          total: shown(24),
        },
      ],
      totals: { cells: [shown(50), shown(154)], total: shown(204) },
    },
  },
};

const run = {
  id: RUN,
  kind: 'three_sixty_giving',
  periodStart: '2027-04-01',
  periodEnd: '2028-03-31',
  state: 'prepared',
  outputFileId: FILE,
  errorCode: null,
  preparedByMembershipId: ME,
  preparedByName: 'Ada Lovelace',
  createdAt: now,
  submittedByMembershipId: null,
  submittedByName: null,
  submittedAt: null,
};

const rule = { version: null, threshold: 10, minimumGroup: 20, updatedAt: null };

const contracts = {
  contracts: [
    {
      module: 'grants',
      version: 1,
      tables: [
        {
          name: 'programme',
          rows: 'each programme',
          key: 'id',
          columns: [
            {
              name: 'title',
              type: 'text',
              nullable: false,
              class: 'public',
              sources: ['grants.programme.title'],
            },
          ],
        },
      ],
    },
    { module: 'crm', version: null, tables: [] },
  ],
};

interface Stub {
  sent: SentRequest[];
  /** Whether the member has confirmed it is them. Marking a run submitted is refused until they have. */
  recent: boolean;
}

async function stub(page: Page, more: Record<string, Handler> = {}): Promise<Stub> {
  const state: Stub = { sent: [], recent: false };
  state.sent = await stubSignedIn(
    page,
    { permissions, modules },
    {
      'GET /console/reports': ok({
        reports: [
          { ...definition, kind: 'monitoring', charts: [], archivedAt: null, updatedAt: now },
          warehouse,
          awards,
        ],
      }),
      [`GET /console/reports/${WAREHOUSE}`]: ok(warehouse),
      [`POST /console/reports/${WAREHOUSE}/runs`]: ok(warehouseRun),
      [`GET /console/reports/${AWARDS}`]: ok(awards),
      [`POST /console/reports/${AWARDS}/runs`]: ok(awardsRun),
      'GET /console/ready-made-dashboards': ok({
        dashboards: [{ tool: 'grants', description: readyMade.description, tiles: 3 }],
      }),
      'POST /console/ready-made-runs': ok(readyMade),
      'POST /console/ready-made-copies': { status: 201, body: dashboard },
      'GET /console/dashboards': ok({ dashboards: [{ ...dashboard, tiles: 3 }] }),
      [`GET /console/dashboards/${DASHBOARD}`]: ok(dashboard),
      'GET /console/dashboard-teams': ok({ teams: [{ id: item(5), name: 'Programmes' }] }),
      [`GET /console/reports/${WAREHOUSE}/schedule`]: ok({
        timezone: 'Europe/London',
        schedule: null,
      }),
      [`GET /console/reports/${REPORT}`]: ok(definition),
      [`POST /console/reports/${REPORT}/monitoring-runs`]: ok(monitoring),
      'GET /console/disclosure-rule': ok(rule),
      'GET /console/publication-runs': ok({ runs: [run] }),
      [`GET /console/publication-runs/${RUN}`]: ok(run),
      'GET /console/data-contracts': ok(contracts),
      'POST /auth/step-up': () => {
        state.recent = true;
        return ok({
          ...consoleSession({ permissions, modules }),
          recentAuthUntil: '2099-01-01T00:00:00.000Z',
        });
      },
      ...more,
    },
  );
  return state;
}

async function confirmItsYou(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Password').fill('correct horse battery');
  await dialog.getByLabel('Code from your authenticator app').fill('123456');
  await dialog.getByRole('button', { name: 'Confirm it is you' }).click();
  await expect(dialog).toBeHidden();
}

const open = (page: Page, search = '') => page.goto(`/northfield/insight${search}`);
const h1 = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

test.describe('insight reports', () => {
  test('lists reports and runs one, with hidden cells in words and no number for them', async ({
    page,
  }) => {
    const { sent } = await stub(page);
    await open(page, '?view=reports');
    await page.getByRole('link', { name: 'Disability monitoring' }).click();
    await h1(page, 'Disability monitoring').waitFor();
    await page.getByRole('button', { name: 'Run report' }).dblclick();

    const table = page.getByRole('table', { name: /Disability monitoring: Disability/ });
    await expect(table).toBeVisible();
    await expect(table.getByText('Hidden')).toHaveCount(2);
    await expect(table.getByRole('row', { name: /^No Hidden$/ })).toBeVisible();
    await expect(page.getByText(/To keep people anonymous/)).toBeVisible();
    expect(sent.filter(({ key }) => key.endsWith('monitoring-runs'))).toHaveLength(1);
    expect(sent.some(({ key }) => key.startsWith('POST /console/report-runs'))).toBe(false);
  });

  test('shows a breakdown with shares beside the figures shown, and saves it as a file', async ({
    page,
  }) => {
    const { sent } = await stub(page, {
      [`POST /console/reports/${REPORT}/monitoring-runs`]: ok(byOutcome),
      [`POST /console/reports/${REPORT}/monitoring-downloads`]: ok({
        filename: 'disability-monitoring.csv',
        csv: 'Answer,Total',
      }),
    });
    await open(page, `?view=report&id=${REPORT}`);
    await page.getByRole('button', { name: 'Run report' }).click();

    const table = page.getByRole('table', { name: /by outcome/ });
    await expect(table.getByRole('row', { name: /^Yes 30 \(25%\) 90 \(75%\) 120$/ })).toBeVisible();
    await expect(table.getByText('Hidden')).toHaveCount(4);

    const saving = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();
    expect((await saving).suggestedFilename()).toBe('disability-monitoring.csv');
    await expect(page.getByText('Downloaded disability-monitoring.csv.')).toBeVisible();
    expect(sent.filter(({ key }) => key.endsWith('monitoring-downloads'))).toHaveLength(1);
  });

  test('shows the server words when a run is refused', async ({ page }) => {
    await stub(page, {
      [`POST /console/reports/${REPORT}/monitoring-runs`]: problem(
        409,
        'Choose fewer breakdowns or a wider filter.',
      ),
    });
    await open(page, `?view=report&id=${REPORT}`);
    await page.getByRole('button', { name: 'Run report' }).click();

    await expect(page.getByRole('alert', { name: 'There is a problem' })).toContainText(
      'Choose fewer breakdowns or a wider filter.',
    );
  });

  test('shows no run button for a monitoring report without the monitoring permission', async ({
    page,
  }) => {
    await stubSignedIn(
      page,
      { permissions: ['insight.reports.read'], modules },
      { [`GET /console/reports/${REPORT}`]: ok(definition) },
    );
    await open(page, `?view=report&id=${REPORT}`);

    await h1(page, 'Disability monitoring').waitFor();
    await expect(page.getByRole('button', { name: 'Run report' })).toHaveCount(0);
  });
});

test.describe('insight disclosure rule', () => {
  test('refuses a threshold below the floor, then raises it after step-up', async ({ page }) => {
    const state = await stub(page, {
      'PUT /console/disclosure-rule': () =>
        state.recent
          ? ok({ version: 1, threshold: 12, minimumGroup: 20, updatedAt: now })
          : problem(403, 'Confirm it is you again, then try again.'),
    });
    await open(page, '?view=disclosure');
    await page.getByRole('button', { name: 'Change threshold' }).click();
    await page.getByRole('textbox', { name: 'Threshold', exact: true }).fill('5');
    await page.getByRole('button', { name: 'Save threshold' }).click();
    await expect(page.getByRole('alert', { name: 'There is a problem' })).toContainText(
      'Enter a threshold of 10 or more.',
    );
    expect(state.sent.some(({ key }) => key.startsWith('PUT'))).toBe(false);

    await page.getByRole('textbox', { name: 'Threshold', exact: true }).fill('12');
    await page.getByRole('button', { name: 'Save threshold' }).click();
    await confirmItsYou(page);

    await expect(page.getByText('Fewer than 12 people are hidden')).toBeVisible();
    await expect(page.getByText('Version', { exact: true })).toBeVisible();
  });
});

test.describe('insight publication runs', () => {
  test('prepares a run, sees it become ready, downloads it and records the submission', async ({
    page,
  }) => {
    // Still preparing until the member checks again, however often the page
    // reads: the development server runs each effect twice.
    let prepared = false;
    const state = await stub(page, {
      'POST /console/publication-runs': {
        status: 201,
        body: { ...run, state: 'preparing', outputFileId: null },
      },
      [`GET /console/publication-runs/${RUN}`]: () =>
        ok(prepared ? run : { ...run, state: 'preparing', outputFileId: null }),
      [`POST /console/publication-runs/${RUN}/mark-submitted`]: () =>
        state.recent
          ? ok({
              ...run,
              state: 'submitted',
              submittedByMembershipId: ME,
              submittedByName: 'Ada Lovelace',
              submittedAt: now,
            })
          : problem(403, 'Confirm it is you again, then try again.'),
    });
    await open(page, '?view=publication');
    await page.getByRole('link', { name: 'Prepare a run' }).click();
    await page.getByLabel('Period start').fill('2027-04-01');
    await page.getByLabel('Period end').fill('2028-03-31');
    await page.getByRole('button', { name: 'Prepare a run' }).click();

    await expect(page.getByText('This can take a few minutes')).toBeVisible();
    prepared = true;
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Ready to review' })).toBeVisible();
    const download = page.getByRole('link', { name: 'Download file' });
    await expect(download).toHaveAttribute('href', new RegExp(RUN));

    await page.getByRole('button', { name: 'Mark as submitted' }).click();
    const dialog = page.getByRole('dialog', { name: 'Record that you submitted this?' });
    await expect(dialog).toContainText('The software has not sent anything');
    await dialog.getByRole('button', { name: 'Record that I submitted this' }).click();
    await confirmItsYou(page);

    await expect(page.getByText('Submitted by You on 1 April 2027').first()).toBeVisible();
    const prepare = state.sent.find(({ key }) => key === 'POST /console/publication-runs');
    expect(prepare?.body).toEqual({
      kind: 'three_sixty_giving',
      periodStart: '2027-04-01',
      periodEnd: '2028-03-31',
    });
    const marks = state.sent.filter(({ key }) => key.endsWith('mark-submitted'));
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every(({ body }) => body === undefined)).toBe(true);
  });

  test('shows no screen for publication runs without the publication permission', async ({
    page,
  }) => {
    await stubSignedIn(page, { permissions: ['insight.reports.read'], modules }, {});
    await open(page, '?view=publication');

    await expect(page.getByText('You cannot open this page')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark as submitted' })).toHaveCount(0);
  });
});

test.describe('insight data contracts', () => {
  test('lists each module, then its tables and columns with their class', async ({ page }) => {
    await stub(page);
    await open(page, '?view=contracts');
    await page.getByRole('link', { name: 'Grants', exact: true }).click();

    await h1(page, 'Grants data contract').waitFor();
    await expect(page.getByRole('cell', { name: 'Public' })).toBeVisible();
  });
});

test.describe('opening Reporting from the menu (#243)', () => {
  test('opens the dashboard shared with everyone, and Back leaves Reporting', async ({ page }) => {
    await stub(page);
    await page.goto('/northfield/');
    await open(page);
    await h1(page, 'Board pack figures').waitFor();
    await expect(page).toHaveURL(new RegExp(`view=dashboard&id=${DASHBOARD}`));
    await page.goBack();
    await expect(page).toHaveURL(/\/northfield\/$/);
  });
});

test.describe('ready-made dashboards (#872)', () => {
  test('opens the one for a tool, and a copy opens as a dashboard of your own', async ({
    page,
  }) => {
    const { sent } = await stub(page);
    await open(page, '?view=dashboards');
    await page.getByRole('link', { name: 'Grants', exact: true }).click();
    await h1(page, 'Grants').waitFor();
    await expect(page.getByText('128', { exact: true })).toBeVisible();
    await expect(page.getByText('These figures are not available here')).toBeVisible();

    await page.getByRole('button', { name: 'Make your own copy' }).dblclick();
    await h1(page, 'Board pack figures').waitFor();
    expect(sent.filter(({ key }) => key.endsWith('ready-made-copies'))).toHaveLength(1);
  });

  test('says in words how a headline figure stands against its target', async ({ page }) => {
    await stub(page);
    await open(page, `?view=dashboard&id=${DASHBOARD}`);
    await expect(page.getByText('Close to target')).toBeVisible();
    await expect(page.getByText('Target: 60 or more')).toBeVisible();
  });
});

test.describe('insight switched off', () => {
  test('shows the not-found page and makes no insight request', async ({ page }) => {
    const sent = await stubSignedIn(
      page,
      { permissions, modules: ['grants'] },
      { 'GET /console/programmes': ok({ programmes: [] }) },
    );
    await open(page);

    await h1(page, 'Page not found').waitFor();
    expect(sent.some(({ key }) => key.includes('/console/reports'))).toBe(false);
  });
});

const screens: { name: string; search: string; ready: (page: Page) => Promise<void> }[] = [
  {
    name: 'the report list',
    search: '?view=reports',
    ready: (page) => h1(page, 'Reports').waitFor(),
  },
  {
    name: 'a monitoring report with its chart',
    search: `?view=report&id=${REPORT}`,
    ready: async (page) => {
      await page.getByRole('button', { name: 'Run report' }).click();
      await expect(page.locator('figure')).toBeAttached();
    },
  },
  {
    name: 'a dashboard with a chart and a table',
    search: `?view=dashboard&id=${DASHBOARD}`,
    ready: async (page) => {
      await expect(page.getByRole('table', { name: 'Awards by programme: figures' })).toBeVisible();
    },
  },
  {
    name: 'a ready-made dashboard',
    search: '?view=ready-made&module=grants',
    ready: async (page) => {
      await expect(page.getByRole('table', { name: /^Where applications are/ })).toBeVisible();
    },
  },
  {
    name: 'the dashboard list with the ready-made ones',
    search: '?view=dashboards',
    ready: async (page) => {
      await expect(page.getByRole('link', { name: 'Grants', exact: true })).toBeVisible();
    },
  },
  {
    name: 'the report form with a filter and a date to group by',
    search: `?view=report-edit&id=${AWARDS}`,
    ready: async (page) => {
      await page.getByLabel('First by').selectOption('submitted_at');
      await expect(page.getByLabel('Submitted at, by')).toHaveValue('month');
      await expect(page.getByRole('list', { name: 'Filters' })).toBeVisible();
    },
  },
  {
    name: 'a warehouse report with its email form open',
    search: `?view=report&id=${WAREHOUSE}`,
    ready: async (page) => {
      await page.getByRole('button', { name: 'Email this report' }).click();
      await page.getByLabel('A team I am in').check();
      await expect(page.getByLabel('Team', { exact: true })).toBeVisible();
    },
  },
  {
    name: 'the dashboard form with a report on it',
    search: `?view=dashboard-edit&id=${DASHBOARD}`,
    ready: async (page) => {
      await expect(page.getByRole('list', { name: 'Reports on the dashboard' })).toBeVisible();
    },
  },
  {
    name: 'the publication list',
    search: '?view=publication',
    ready: (page) => h1(page, 'Publication runs').waitFor(),
  },
  {
    name: 'the review page with the dialog open',
    search: `?view=publication-run&id=${RUN}`,
    ready: async (page) => {
      await page.getByRole('button', { name: 'Mark as submitted' }).click();
      await expect(
        page.getByRole('dialog', { name: 'Record that you submitted this?' }),
      ).toBeVisible();
    },
  },
  {
    name: 'a data contract page',
    search: '?view=contract&module=grants',
    ready: (page) => h1(page, 'Grants data contract').waitFor(),
  },
];

for (const width of widths) {
  test.describe(`at ${width.name}`, () => {
    test.use({ viewport: width.viewport, deviceScaleFactor: width.deviceScaleFactor });

    for (const screen of screens) {
      test(`@a11y ${screen.name} has no axe violations`, async ({ page }) => {
        await stub(page);
        await open(page, screen.search);
        await screen.ready(page);
        await expect(page.locator('h1')).toHaveCount(1);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
