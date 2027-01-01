// SPDX-License-Identifier: AGPL-3.0-or-later

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { Router, SessionProvider } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import InsightPage from './InsightPage.tsx';

const ME = '11111111-1111-4111-8111-111111111111';
const REPORT = '33333333-3333-4333-8333-333333333333';
const RUN = '44444444-4444-4444-8444-444444444444';
const FILE = '55555555-5555-4555-8555-555555555555';

const allPermissions = [
  'insight.reports.read',
  'insight.reports.manage',
  'insight.monitoring.report',
  'insight.publications.manage',
  'insight.disclosure_rules.manage',
] as const;

const routes = [{ path: '/insight', title: 'Insight', component: InsightPage }];

function sessionFor(permissions: readonly string[]): SessionData {
  const membership = { id: ME, tenant: { slug: 'northfield', name: 'Northfield Foundation' } };
  return {
    mfa: 'complete',
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    recentAuthUntil: null,
    user: { email: 'ada@example.org' },
    permissions,
    activeMembership: membership,
    memberships: [membership],
  };
}

/** Shows insight at `search`, such as `?view=publication`, for a member holding `permissions`. */
function openInsight(search = '', permissions: readonly string[] = allPermissions): RenderResult {
  window.history.replaceState(null, '', `/insight${search}`);
  const session = sessionFor(permissions);
  return render(
    <SessionProvider load={() => Promise.resolve(session)} signOut={() => Promise.resolve()}>
      <Router routes={routes} />
    </SessionProvider>,
  );
}

interface Reply {
  status: number;
  body?: unknown;
}

interface Sent {
  key: string;
  body: unknown;
}

/** Answers the keys given, such as `GET /api/console/reports`, and fails on any other request. */
function stubApi(handlers: Record<string, Reply | ((body: unknown) => Reply)>): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      const key = `${init.method ?? 'GET'} ${url}`;
      const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      sent.push({ key, body });
      const handler = handlers[key];
      if (handler === undefined) return Promise.reject(new Error(`Unexpected request: ${key}`));
      const reply = typeof handler === 'function' ? handler(body) : handler;
      return Promise.resolve(
        new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
          status: reply.status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
  return sent;
}

const problem = (status: number, detail: string) => ({
  status,
  body: { type: 'about:blank', title: 'Problem', status, detail, requestId: 'req_test' },
});

const now = '2027-04-01T10:00:00.000Z';

const monitoringDefinition = {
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

const reportList = {
  status: 200,
  body: {
    reports: [
      {
        id: REPORT,
        kind: 'monitoring',
        name: 'Disability monitoring',
        description: null,
        charts: [],
        version: 2,
        archivedAt: null,
        updatedAt: now,
      },
    ],
  },
};

const monitoringReport = {
  runId: RUN,
  reportId: REPORT,
  reportVersion: 2,
  question: 'disability',
  breakdown: null,
  filter: null,
  disclosureRule: { version: null, threshold: 10, minimumGroup: 20 },
  columnNames: [],
  result: {
    status: 'shown',
    table: {
      columns: [],
      rows: [
        { option: 'yes', cells: [], total: { suppressed: false, count: 30 } },
        { option: 'no', cells: [], total: { suppressed: true } },
        { option: 'unknown', cells: [], total: { suppressed: true } },
      ],
      totals: { cells: [], total: { suppressed: false, count: 45 } },
    },
  },
};

const preparedRun = {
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

const membership = {
  id: ME,
  tenant: { slug: 'northfield', name: 'Northfield Foundation' },
  roles: ['programme_manager'],
};

/** What the step-up route answers: the same session, now with a recent sign-in. */
const refreshedSession = {
  user: { id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', email: 'ada@example.org' },
  expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
  app: 'console',
  mfa: 'complete',
  recentAuthUntil: new Date(Date.now() + 300_000).toISOString(),
  activeMembership: membership,
  memberships: [membership],
  permissions: allPermissions,
  modules: ['grants', 'insight'],
};

beforeEach(() => {
  configure({ asyncUtilTimeout: 5000 });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('insight reports', () => {
  it('lists reports, with "Create report" only for a member who sets them up', async () => {
    stubApi({ 'GET /api/console/reports': reportList });
    openInsight('?view=reports', allPermissions);
    expect(await screen.findByRole('link', { name: 'Disability monitoring' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Create report' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Reports' })).toBeTruthy();

    cleanup();
    stubApi({ 'GET /api/console/reports': reportList });
    openInsight('?view=reports', ['insight.reports.read']);
    expect(await screen.findByRole('link', { name: 'Disability monitoring' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Create report' })).toBeNull();
  });

  it('runs a monitoring report once for a double click, with hidden cells in words', async () => {
    const sent = stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: monitoringDefinition },
      [`POST /api/console/reports/${REPORT}/monitoring-runs`]: {
        status: 200,
        body: monitoringReport,
      },
    });
    openInsight(`?view=report&id=${REPORT}`);
    const run = await screen.findByRole('button', { name: 'Run report' });
    fireEvent.click(run);
    fireEvent.click(run);

    const table = await screen.findByRole('table');
    expect(within(table).getAllByText('Hidden')).toHaveLength(2);
    expect(sent.filter(({ key }) => key.includes('monitoring-runs'))).toHaveLength(1);
  });

  it('says when a run has finished, for a screen reader', async () => {
    stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: monitoringDefinition },
      [`POST /api/console/reports/${REPORT}/monitoring-runs`]: {
        status: 200,
        body: { ...monitoringReport, result: { status: 'withheld' } },
      },
    });
    openInsight(`?view=report&id=${REPORT}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Run report' }));

    await waitFor(() => {
      expect(screen.getAllByRole('status').map((node) => node.textContent)).toContain(
        'Report run. The figures are not shown.',
      );
    });
  });

  it('shows the words of a refused run in an error summary', async () => {
    stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: monitoringDefinition },
      [`POST /api/console/reports/${REPORT}/monitoring-runs`]: problem(
        409,
        'Choose fewer breakdowns or a wider filter.',
      ),
    });
    openInsight(`?view=report&id=${REPORT}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Run report' }));

    const summary = await screen.findByRole('alert');
    expect(summary.textContent).toContain('Choose fewer breakdowns or a wider filter.');
  });

  it('hides "Run report" on a monitoring report from a member who cannot run it', async () => {
    stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: monitoringDefinition },
    });
    openInsight(`?view=report&id=${REPORT}`, ['insight.reports.read']);

    await screen.findByRole('heading', { level: 1, name: 'Disability monitoring' });
    expect(screen.queryByRole('button', { name: 'Run report' })).toBeNull();
  });
});

describe('making an equality monitoring report', () => {
  const ROUND = '66666666-6666-4666-8666-666666666666';
  const rounds = {
    status: 200,
    body: {
      rounds: [
        {
          id: ROUND,
          title: 'Spring 2027',
          programmeTitle: 'Community Spaces Fund',
          closesAt: '2027-04-12T11:00:00.000Z',
        },
      ],
    },
  };

  it('picks a question by its words and a round by its title, and sends one round filter', async () => {
    const sent = stubApi({
      'GET /api/console/monitoring-rounds': rounds,
      'POST /api/console/reports': { status: 201, body: monitoringDefinition },
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: monitoringDefinition },
      [`GET /api/console/reports/${REPORT}/schedule`]: { status: 200, body: { schedule: null } },
    });
    openInsight('?view=report-new');

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Age of applicants');
    await user.click(screen.getByLabelText('Equality monitoring report'));
    await user.selectOptions(await screen.findByLabelText('Question'), 'What is your age?');
    await user.selectOptions(
      await screen.findByLabelText('Round, or year of recruitment'),
      'Community Spaces Fund: Spring 2027',
    );
    await user.click(screen.getByRole('button', { name: 'Create report' }));

    await waitFor(() => {
      expect(sent.some(({ key }) => key === 'POST /api/console/reports')).toBe(true);
    });
    const body = sent.find(({ key }) => key === 'POST /api/console/reports')?.body as {
      source: string;
      groupBy: object;
      filters: Record<string, unknown>;
    };
    expect(body.source).toBe('f_agegroup');
    expect(body.groupBy).toEqual({});
    expect(Object.values(body.filters)).toEqual([{ field: 'round', operator: 'eq', value: ROUND }]);
  });

  it('asks for a question and a round before sending anything', async () => {
    const sent = stubApi({ 'GET /api/console/monitoring-rounds': rounds });
    openInsight('?view=report-new');

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Age of applicants');
    await user.click(screen.getByLabelText('Equality monitoring report'));
    await screen.findByLabelText('Round, or year of recruitment');
    await user.click(screen.getByRole('button', { name: 'Create report' }));

    const summary = await screen.findByRole('alert');
    expect(summary.textContent).toContain('Choose a question.');
    expect(summary.textContent).toContain('Choose a round, or a year of recruitment.');
    expect(sent.filter(({ key }) => key.startsWith('POST'))).toEqual([]);
  });
});

describe('insight publication runs', () => {
  it('records the submission after step-up, sending no member, name, tenant or time', async () => {
    let attempts = 0;
    const sent = stubApi({
      [`GET /api/console/publication-runs/${RUN}`]: { status: 200, body: preparedRun },
      [`POST /api/console/publication-runs/${RUN}/mark-submitted`]: () => {
        attempts += 1;
        return attempts === 1
          ? problem(403, 'Confirm it is you again, then try again.')
          : {
              status: 200,
              body: {
                ...preparedRun,
                state: 'submitted',
                submittedByMembershipId: ME,
                submittedByName: 'Ada Lovelace',
                submittedAt: now,
              },
            };
      },
      'POST /api/auth/step-up': { status: 200, body: refreshedSession },
    });
    openInsight(`?view=publication-run&id=${RUN}`);
    expect(await screen.findByRole('link', { name: 'Download file' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Mark as submitted' }));

    const dialog = await screen.findByRole('dialog', { name: 'Record that you submitted this?' });
    expect(dialog.textContent).toContain('The software has not sent anything');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Record that I submitted this' }),
    );

    const stepUp = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    await userEvent.type(within(stepUp).getByLabelText('Password'), 'correct horse battery');
    await userEvent.type(
      within(stepUp).getByLabelText('Code from your authenticator app'),
      '123456',
    );
    await userEvent.click(within(stepUp).getByRole('button', { name: 'Confirm it is you' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Mark as submitted' })).toBeNull();
    });
    expect(screen.getAllByText('Submitted by You on 1 April 2027').length).toBeGreaterThan(0);
    const marks = sent.filter(({ key }) => key.endsWith('mark-submitted'));
    expect(marks).toHaveLength(2);
    expect(marks.every(({ body }) => body === undefined)).toBe(true);
  });

  it('offers no way to submit or download a run that failed', async () => {
    stubApi({
      [`GET /api/console/publication-runs/${RUN}`]: {
        status: 200,
        body: { ...preparedRun, state: 'failed', outputFileId: null, errorCode: 'no_awards' },
      },
    });
    openInsight(`?view=publication-run&id=${RUN}`);

    expect(await screen.findByText('This run could not be prepared')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as submitted' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Download file' })).toBeNull();
  });

  it('shows nothing of publication runs without the publication permission', async () => {
    openInsight('?view=publication', ['insight.reports.read']);

    expect(await screen.findByText('You cannot open this page')).toBeTruthy();
  });

  it('refuses a missing date before sending anything', async () => {
    const sent = stubApi({});
    openInsight('?view=publication-new');
    await userEvent.click(await screen.findByRole('button', { name: 'Prepare a run' }));

    expect((await screen.findAllByText('Enter the start date.')).length).toBeGreaterThan(0);
    expect(sent).toHaveLength(0);
  });
});

describe('Reporting by name', () => {
  it('goes by its own name where it refuses somebody and over its pages (#1194)', async () => {
    const { unmount } = openInsight('', []);
    expect(await screen.findByText('You cannot open Reporting')).toBeTruthy();
    unmount();

    stubApi({ 'GET /api/console/data-contracts': { status: 500 } });
    openInsight('?view=contracts');
    expect(await screen.findByRole('navigation', { name: 'Reporting' })).toBeTruthy();
  });
});

describe('insight disclosure rule', () => {
  it('opens on the first screen a member can use when they cannot read reports', async () => {
    stubApi({
      'GET /api/console/disclosure-rule': {
        status: 200,
        body: { version: null, threshold: 10, minimumGroup: 20, updatedAt: null },
      },
    });
    openInsight('', ['insight.disclosure_rules.manage']);

    expect(await screen.findByRole('button', { name: 'Change threshold' })).toBeTruthy();
    expect(screen.queryByText('You cannot open this page')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Disclosure rule' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Reporting' })).toBeNull();
  });

  it('refuses a threshold below the platform floor before sending anything', async () => {
    const sent = stubApi({
      'GET /api/console/disclosure-rule': {
        status: 200,
        body: { version: null, threshold: 10, minimumGroup: 20, updatedAt: null },
      },
    });
    openInsight('?view=disclosure');
    await userEvent.click(await screen.findByRole('button', { name: 'Change threshold' }));
    const field = await screen.findByLabelText(/^Threshold/);
    await userEvent.clear(field);
    await userEvent.type(field, '5');
    await userEvent.click(screen.getByRole('button', { name: 'Save threshold' }));

    expect((await screen.findAllByText('Enter a threshold of 10 or more.')).length).toBeGreaterThan(
      0,
    );
    expect(sent.filter(({ key }) => key.startsWith('PUT'))).toHaveLength(0);
  });
});

describe('insight disclosure rule changes', () => {
  const rule = { version: 2, threshold: 10, minimumGroup: 20, updatedAt: now };

  it('moves focus into the form, then back and announces the save', async () => {
    stubApi({
      'GET /api/console/disclosure-rule': { status: 200, body: rule },
      'PUT /api/console/disclosure-rule': { status: 200, body: { ...rule, version: 3 } },
    });
    openInsight('?view=disclosure');
    await userEvent.click(await screen.findByRole('button', { name: 'Change threshold' }));
    expect(document.activeElement).toBe(await screen.findByLabelText(/^Threshold/));

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const button = await screen.findByRole('button', { name: 'Change threshold' });
    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });

    await userEvent.click(button);
    await userEvent.click(await screen.findByRole('button', { name: 'Save threshold' }));
    await waitFor(() => {
      expect(screen.getAllByRole('status').map((node) => node.textContent)).toContain(
        'Threshold saved. Version 3 now applies.',
      );
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change threshold' }));
  });

  it('saves once after step-up', async () => {
    let attempts = 0;
    const sent = stubApi({
      'GET /api/console/disclosure-rule': { status: 200, body: rule },
      'PUT /api/console/disclosure-rule': () => {
        attempts += 1;
        return attempts === 1
          ? problem(403, 'Confirm it is you again, then try again.')
          : { status: 200, body: { ...rule, version: 3 } };
      },
      'POST /api/auth/step-up': { status: 200, body: refreshedSession },
    });
    openInsight('?view=disclosure');
    await userEvent.click(await screen.findByRole('button', { name: 'Change threshold' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save threshold' }));

    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    await userEvent.type(within(dialog).getByLabelText('Password'), 'correct horse battery');
    await userEvent.type(
      within(dialog).getByLabelText('Code from your authenticator app'),
      '123456',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm it is you' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Save threshold' })).toBeNull();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.filter(({ key }) => key.startsWith('PUT'))).toHaveLength(2);
    expect(sent.filter(({ key }) => key.startsWith('POST /api/auth/step-up'))).toHaveLength(1);
  });
});

describe('a save when somebody else has saved since (ADR 0089)', () => {
  it('says so, keeps what was typed, and goes through when saved again', async () => {
    const rule = { version: 2, threshold: 10, minimumGroup: 20, updatedAt: now };
    const openedAt: (string | null)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        const json = (status: number, body: object) =>
          Promise.resolve(
            new Response(JSON.stringify(body), {
              status,
              headers: { 'content-type': 'application/json' },
            }),
          );
        if (init.method !== 'PUT') return json(200, rule);
        openedAt.push(new Headers(init.headers).get(openedAtHeader));
        return openedAt.length === 1
          ? json(staleProblem.status, { ...staleProblem, requestId: 'req_test' })
          : json(200, { ...rule, version: 4, threshold: 15 });
      }),
    );
    openInsight('?view=disclosure');
    await userEvent.click(await screen.findByRole('button', { name: 'Change threshold' }));
    const field = await screen.findByLabelText<HTMLInputElement>(/^Threshold/);
    await userEvent.clear(field);
    await userEvent.type(field, '15');
    const save = screen.getByRole('button', { name: 'Save threshold' });
    await userEvent.click(save);
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(field.value).toBe('15');

    await userEvent.click(save);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Save threshold' })).toBeNull();
    });
    expect(openedAt).toEqual([now, null]);
  });
});

describe('insight data contracts', () => {
  it('lists each module with its version', async () => {
    stubApi({ 'GET /api/console/data-contracts': { status: 200, body: contracts } });
    openInsight('?view=contracts');

    expect(await screen.findByRole('link', { name: 'Grants' })).toBeTruthy();
    expect(screen.getByText('Gives no data')).toBeTruthy();
  });

  it("lists a module's columns with their class in words", async () => {
    stubApi({ 'GET /api/console/data-contracts': { status: 200, body: contracts } });
    openInsight('?view=contract&module=grants');

    expect(await screen.findByText('Public')).toBeTruthy();
  });

  it('names a module as the menu does', async () => {
    stubApi({ 'GET /api/console/data-contracts': { status: 200, body: contracts } });
    openInsight('?view=contract&module=assure');

    expect(
      await screen.findByRole('heading', { name: 'Due Diligence data contract' }),
    ).toBeTruthy();
  });
});

describe('insight dashboards', () => {
  const DASHBOARD = '66666666-6666-4666-8666-666666666666';
  const OTHER = '77777777-7777-4777-8777-777777777777';
  const OLD = '88888888-8888-4888-8888-888888888888';
  const item = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  const warehouseDefinition = (id: string, name: string) => ({
    id,
    kind: 'warehouse',
    name,
    description: null,
    source: 'grants_application',
    measures: { [item(2)]: 'count' },
    groupBy: { [item(3)]: 'programme_title' },
    filters: {},
    version: 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  });

  const ran = (reportId: string) => ({
    status: 200,
    body: {
      run: {
        id: RUN,
        reportId,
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
        ['Arts', 12],
        ['Safety', 30],
      ],
      truncated: false,
      names: {},
    },
  });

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
        reportId: REPORT,
        reportName: 'Awards by programme',
        chart: 'bar',
        target: null,
        archived: false,
      },
      {
        reportId: OTHER,
        reportName: 'Applications by programme',
        chart: 'table',
        target: null,
        archived: false,
      },
      { reportId: OLD, reportName: 'Last year', chart: 'bar', target: null, archived: true },
    ],
  };

  it('runs each report as it opens, as a chart or a table, and says which no longer run', async () => {
    const sent = stubApi({
      [`GET /api/console/dashboards/${DASHBOARD}`]: { status: 200, body: dashboard },
      [`GET /api/console/reports/${REPORT}`]: {
        status: 200,
        body: warehouseDefinition(REPORT, 'Awards by programme'),
      },
      [`POST /api/console/reports/${REPORT}/runs`]: ran(REPORT),
      [`GET /api/console/reports/${OTHER}`]: {
        status: 200,
        body: warehouseDefinition(OTHER, 'Applications by programme'),
      },
      [`POST /api/console/reports/${OTHER}/runs`]: ran(OTHER),
    });
    openInsight(`?view=dashboard&id=${DASHBOARD}`);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Board pack figures' }),
    ).toBeTruthy();
    const chart = await screen.findByRole('list', {
      name: 'Awards by programme: How many by group',
    });
    expect(within(chart).getByText('30')).toBeTruthy();
    expect(
      await screen.findByRole('table', { name: 'Applications by programme: figures' }),
    ).toBeTruthy();
    expect(screen.getByText('This report is archived')).toBeTruthy();
    expect(screen.getByText('Everyone who reads reports')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Change dashboard' })).toBeTruthy();
    expect(sent.some(({ key }) => key.includes(OLD))).toBe(false);
  });

  it('offers no change to whoever made it once they have lost the role for it', async () => {
    stubApi({
      [`GET /api/console/dashboards/${DASHBOARD}`]: {
        status: 200,
        body: { ...dashboard, mine: true, tiles: [] },
      },
    });
    openInsight(`?view=dashboard&id=${DASHBOARD}`, ['insight.reports.read']);
    expect(await screen.findByText(/Adding some needs the role/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Change dashboard' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove dashboard' })).toBeNull();
  });

  it('makes a dashboard of warehouse reports in the order chosen', async () => {
    const created = { ...dashboard, tiles: [] };
    const sent = stubApi({
      'GET /api/console/reports': {
        status: 200,
        body: {
          reports: [
            ...reportList.body.reports,
            {
              ...warehouseDefinition(OTHER, 'Applications by programme'),
              charts: ['bar', 'table'],
            },
            {
              ...warehouseDefinition(OLD, 'Applications waiting'),
              charts: ['figure', 'table'],
            },
          ],
        },
      },
      'GET /api/console/dashboard-teams': { status: 200, body: { teams: [] } },
      'POST /api/console/dashboards': { status: 201, body: created },
      [`GET /api/console/dashboards/${DASHBOARD}`]: { status: 200, body: created },
    });
    openInsight('?view=dashboard-new');

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Board pack figures');
    const add = screen.getByLabelText('Add a report');
    // A monitoring report cannot be a tile.
    expect(within(add).queryByRole('option', { name: 'Disability monitoring' })).toBeNull();
    // Sharing with a team is offered only to a member in one.
    expect(screen.queryByLabelText('A team I am in')).toBeNull();
    await user.selectOptions(add, OTHER);
    await user.click(screen.getByRole('button', { name: 'Add report' }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Show Applications by programme as' }),
      'table',
    );
    // A report with no groups cannot be a chart, so it goes on as a headline figure, with a target.
    await user.selectOptions(add, OLD);
    await user.click(screen.getByRole('button', { name: 'Add report' }));
    const shownAs = screen.getByRole('combobox', { name: 'Show Applications waiting as' });
    expect(
      within(shownAs)
        .getAllByRole('option')
        .map(({ textContent }) => textContent),
    ).toEqual(['Headline figure', 'Table']);
    await user.click(screen.getByRole('button', { name: 'Set a target: Applications waiting' }));
    await user.selectOptions(screen.getByLabelText('The figure should'), 'lower');
    await user.type(screen.getByLabelText('Target'), '1,200');
    const within5 = screen.getByLabelText('Close to it, within (%)');
    await user.clear(within5);
    await user.type(within5, '5');
    await user.click(screen.getByLabelText('Everyone who reads reports'));
    await user.click(screen.getByRole('button', { name: 'Create dashboard' }));

    await waitFor(() => {
      expect(sent.some(({ key }) => key === 'POST /api/console/dashboards')).toBe(true);
    });
    expect(sent.find(({ key }) => key === 'POST /api/console/dashboards')?.body).toEqual({
      name: 'Board pack figures',
      description: null,
      sharedWith: 'everyone',
      teamId: null,
      tiles: [
        { reportId: OTHER, chart: 'table', target: null },
        { reportId: OLD, chart: 'figure', target: { value: 1200, better: 'lower', within: 5 } },
      ],
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Board pack figures' }),
    ).toBeTruthy();
  });
});

describe('ready-made dashboards', () => {
  const COPY = '66666666-6666-4666-8666-666666666666';
  const item = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const list = {
    status: 200,
    body: { dashboards: [{ tool: 'grants', description: 'What has come in.', tiles: 2 }] },
  };
  const opened = {
    status: 200,
    body: {
      tool: 'grants',
      description: 'What has come in.',
      tiles: [
        {
          chart: 'figure',
          report: {
            kind: 'warehouse',
            name: 'Waiting for a decision',
            description: 'Sent in and not decided.',
            source: 'grants_application',
            measures: { [item(1)]: 'count' },
            groupBy: {},
            filters: {},
          },
          figures: {
            columns: [{ itemId: item(1), role: 'measure' }],
            rows: [[51]],
            truncated: false,
            names: {},
          },
        },
        {
          chart: 'bar',
          report: {
            kind: 'warehouse',
            name: 'Paid each month',
            description: null,
            source: 'grants_payment',
            measures: { [item(1)]: 'count' },
            groupBy: { [item(2)]: 'basis' },
            filters: {},
          },
          figures: null,
        },
      ],
    },
  };

  it('are listed with a member’s own, and are where Reporting opens when nothing is shared', async () => {
    stubApi({
      'GET /api/console/dashboards': { status: 200, body: { dashboards: [] } },
      'GET /api/console/ready-made-dashboards': list,
    });
    openInsight('');
    const link = await screen.findByRole('link', { name: 'Grants' });
    expect(link.getAttribute('href')).toBe('/insight?view=ready-made&module=grants');
    expect(screen.getByText(/You have no dashboards of your own yet/)).toBeTruthy();
  });

  it('show their figures, say when some cannot be read, and are copied once for a double click', async () => {
    const sent = stubApi({
      'POST /api/console/ready-made-runs': opened,
      'POST /api/console/ready-made-copies': {
        status: 201,
        body: {
          id: COPY,
          name: 'Grants',
          description: null,
          sharedWith: 'owner',
          teamId: null,
          teamName: null,
          mine: true,
          updatedAt: now,
          tiles: [],
        },
      },
      [`GET /api/console/dashboards/${COPY}`]: problem(404, 'Not found'),
    });
    openInsight('?view=ready-made&module=grants');
    expect(await screen.findByText('51')).toBeTruthy();
    expect(screen.getByText('These figures are not available here')).toBeTruthy();
    expect(sent[0]?.body).toEqual({ tool: 'grants' });
    fireEvent.click(screen.getByRole('button', { name: 'Make your own copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Making your copy' }));
    await waitFor(() => {
      expect(window.location.search).toBe(`?view=dashboard&id=${COPY}`);
    });
    expect(sent.filter(({ key }) => key.includes('copies'))).toHaveLength(1);
  });

  it('offer no copy to a member who does not set up reports', async () => {
    stubApi({ 'POST /api/console/ready-made-runs': opened });
    openInsight('?view=ready-made&module=grants', ['insight.reports.read']);
    expect(await screen.findByText('51')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make your own copy' })).toBeNull();
  });
});

describe('filtering a report', () => {
  const filterId = '00000000-0000-4000-8000-000000000009';
  const report = {
    id: REPORT,
    kind: 'warehouse',
    name: 'Payments past their date',
    description: null,
    source: 'grants_payment',
    measures: { '00000000-0000-4000-8000-000000000001': 'count' },
    groupBy: {},
    filters: { [filterId]: { field: 'due_on', operator: 'lt', value: 'day:today' } },
    version: 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  it('keeps the filters it has, adds one of each kind and sends money in pence', async () => {
    const sent = stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: report },
      [`PUT /api/console/reports/${REPORT}`]: { status: 200, body: report },
      'GET /api/console/report-values?source=grants_payment&column=currency': {
        status: 200,
        body: { values: [{ value: 'GBP', label: null }], more: false },
      },
    });
    openInsight(`?view=report-edit&id=${REPORT}`);
    const user = userEvent.setup();
    const filters = within(await screen.findByRole('list', { name: 'Filters' }));
    const last = () => within(filters.getAllByRole('listitem').at(-1) ?? document.body);
    const first = last();
    expect(first.getByLabelText<HTMLSelectElement>('Column').value).toBe('due_on');
    expect(first.getByLabelText<HTMLSelectElement>('Test').value).toBe('lt');
    expect(first.getByLabelText<HTMLSelectElement>('When').value).toBe('day:today');

    await user.click(screen.getByRole('button', { name: 'Add a filter' }));
    await user.selectOptions(last().getByLabelText('Column'), 'amount_minor');
    // Not filled in yet, so nothing is sent.
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(
      (await screen.findAllByText('Filter 2, amount: enter a number.')).length,
    ).toBeGreaterThan(0);
    expect(sent.some(({ key }) => key.startsWith('PUT'))).toBe(false);
    await user.type(last().getByLabelText(/^Amount/), '1,250.50');

    await user.click(screen.getByRole('button', { name: 'Add a filter' }));
    await user.selectOptions(last().getByLabelText('Column'), 'currency');
    await user.selectOptions(await last().findByLabelText('What'), 'GBP');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(sent.some(({ key }) => key.startsWith('PUT'))).toBe(true);
    });
    const body = sent.find(({ key }) => key.startsWith('PUT'))?.body as { filters: object };
    expect(Object.keys(body.filters)).toContain(filterId);
    expect(Object.values(body.filters)).toEqual([
      { field: 'due_on', operator: 'lt', value: 'day:today' },
      { field: 'amount_minor', operator: 'gte', value: 125_050 },
      { field: 'currency', operator: 'eq', value: 'GBP' },
    ]);
  });

  it('groups by up to three columns, a date by its period, and drops one set to nothing', async () => {
    const groupId = '00000000-0000-4000-8000-000000000008';
    const grouped = { ...report, groupBy: { [groupId]: 'month.due_on' } };
    const sent = stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: grouped },
      [`PUT /api/console/reports/${REPORT}`]: { status: 200, body: grouped },
    });
    openInsight(`?view=report-edit&id=${REPORT}`);
    const user = userEvent.setup();
    const groups = within(await screen.findByRole('group', { name: 'Group by' }));
    const menu = (label: string) => groups.getByLabelText<HTMLSelectElement>(label);
    const offered = (label: string) => [...menu(label).options].map(({ value }) => value);
    expect(menu('First by').value).toBe('due_on');
    expect(menu('Due on, by').value).toBe('month');
    // Ids that name nothing, amounts and a column already chosen are not offered.
    expect(offered('Then by')).toContain('currency');
    for (const column of ['id', 'application_id', 'amount_minor', 'position', 'due_on'])
      expect(offered('Then by')).not.toContain(column);

    await user.selectOptions(menu('Due on, by'), 'financial_year');
    await user.selectOptions(menu('Then by'), 'currency');
    await user.selectOptions(menu('And then by'), 'basis');
    // Taking one out moves the next up into its place.
    await user.selectOptions(menu('Then by'), 'Nothing');
    expect(menu('Then by').value).toBe('basis');
    expect(menu('And then by').value).toBe('');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(sent.some(({ key }) => key.startsWith('PUT'))).toBe(true);
    });
    const body = sent.find(({ key }) => key.startsWith('PUT'))?.body as { groupBy: object };
    expect(Object.values(body.groupBy)).toEqual(['financial_year.due_on', 'basis']);
  });

  it('still offers a column that only an older report uses', async () => {
    stubApi({
      [`GET /api/console/reports/${REPORT}`]: {
        status: 200,
        body: {
          ...report,
          measures: { [filterId]: 'sum.position' },
          groupBy: { [filterId]: 'application_id' },
        },
      },
    });
    openInsight(`?view=report-edit&id=${REPORT}`);
    expect((await screen.findByLabelText<HTMLSelectElement>('First by')).value).toBe(
      'application_id',
    );
    expect(screen.getByLabelText<HTMLInputElement>('Sum of position').checked).toBe(true);
  });

  it('says on the report which rows it counts', async () => {
    stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: report },
      [`POST /api/console/reports/${REPORT}/runs`]: problem(409, 'Off'),
      [`GET /api/console/reports/${REPORT}/schedule`]: problem(409, 'Off'),
    });
    openInsight(`?view=report&id=${REPORT}`);
    expect(await screen.findByText('Due on is before today')).toBeTruthy();
  });
});

describe('emailing a report', () => {
  const warehouse = {
    ...monitoringDefinition,
    kind: 'warehouse',
    name: 'Awards by programme',
    source: 'grants_application',
    measures: { '00000000-0000-4000-8000-000000000002': 'count' },
    groupBy: { '00000000-0000-4000-8000-000000000003': 'programme_title' },
    version: 1,
  };
  const saved = {
    timezone: 'Europe/London',
    schedule: {
      id: RUN,
      reportId: REPORT,
      frequency: 'weekly',
      day: 3,
      hour: 8,
      recipients: 'me',
      teamId: null,
      teamName: null,
      paused: false,
      nextSendAt: '2027-04-07T07:00:00.000Z',
      lastSentAt: null,
      updatedAt: '2027-04-01T09:00:00.000Z',
    },
  };

  it('sets up a weekly email to the member, then says when it next goes', async () => {
    const sent = stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: warehouse },
      [`GET /api/console/reports/${REPORT}/schedule`]: {
        status: 200,
        body: { timezone: 'Europe/London', schedule: null },
      },
      'GET /api/console/dashboard-teams': { status: 200, body: { teams: [] } },
      [`PUT /api/console/reports/${REPORT}/schedule`]: { status: 200, body: saved },
    });
    openInsight(`?view=report&id=${REPORT}`);

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Email this report' }));
    await user.selectOptions(screen.getByLabelText('Day of the week'), '3');
    await user.selectOptions(screen.getByLabelText('Time'), '8');
    expect(screen.getByText('In London time.')).toBeTruthy();
    // With no team, the member can only send it to themselves.
    expect(screen.queryByLabelText('A team I am in')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Start emailing' }));

    expect(
      await screen.findByText(
        /Emailed to you every Wednesday at 8am, London time\. Next on 7 April 2027\./,
      ),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toEqual({
      frequency: 'weekly',
      day: 3,
      hour: 8,
      recipients: 'me',
      teamId: null,
      paused: false,
    });
  });

  it('is not offered for an equality monitoring report', async () => {
    stubApi({
      [`GET /api/console/reports/${REPORT}`]: { status: 200, body: monitoringDefinition },
    });
    openInsight(`?view=report&id=${REPORT}`);
    expect(await screen.findByRole('button', { name: 'Run report' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Email this report' })).toBeNull();
  });
});
