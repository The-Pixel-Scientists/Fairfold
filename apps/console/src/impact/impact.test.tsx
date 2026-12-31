// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const FRAMEWORK = uuid(1);
const OUTCOME = uuid(2);
const WALKS = uuid(3);
const SPEND = uuid(4);
const stamp = '2026-11-01T09:00:00.000Z';

const framework = {
  id: FRAMEWORK,
  name: 'Wellbeing',
  description: 'What our grants change for older people.',
  outcomes: { [OUTCOME]: { name: 'Less isolation', description: '' } },
  indicators: {
    [WALKS]: {
      outcomeId: OUTCOME,
      name: 'Walks led',
      unit: 'count',
      unitLabel: '',
      currency: null,
      direction: 'increase',
      aggregation: 'sum',
    },
    [SPEND]: {
      outcomeId: OUTCOME,
      name: 'Cost per walk',
      unit: 'money',
      unitLabel: '',
      currency: 'GBP',
      direction: 'decrease',
      aggregation: 'average',
    },
  },
  version: 2,
  archivedAt: null,
  createdAt: stamp,
  updatedAt: stamp,
};

const target = {
  id: uuid(10),
  frameworkId: FRAMEWORK,
  indicatorId: WALKS,
  programmeId: null,
  periodStart: '2026-04-01',
  periodEnd: '2027-03-31',
  baseline: null,
  target: 120,
  createdAt: stamp,
  updatedAt: stamp,
};

const result = {
  id: uuid(20),
  frameworkId: FRAMEWORK,
  indicatorId: WALKS,
  programmeId: null,
  applicationId: null,
  reportId: null,
  report: null,
  projectId: null,
  formId: null,
  form: null,
  caseServiceId: null,
  caseService: null,
  periodStart: '2026-04-01',
  periodEnd: '2026-06-30',
  value: 30,
  source: 'manual',
  recordedAt: stamp,
  updatedAt: stamp,
  evidenceCount: 1,
};

const note = {
  id: uuid(30),
  frameworkId: FRAMEWORK,
  outcomeId: OUTCOME,
  text: 'Walks in the rain drew fewer people.',
  createdAt: stamp,
};

const api = {
  list: 'GET /console/outcome-frameworks',
  read: `GET /console/outcome-frameworks/${FRAMEWORK}`,
  summary: `GET /console/outcome-frameworks/${FRAMEWORK}/summary`,
  targets: `GET /console/outcome-frameworks/${FRAMEWORK}/targets`,
  notes: `GET /console/outcome-frameworks/${FRAMEWORK}/learning-notes`,
  programmes: 'GET /console/outcome-programmes',
  results: `GET /console/indicator-results?frameworkId=${FRAMEWORK}`,
  reported: `GET /console/reported-figures?frameworkId=${FRAMEWORK}&state=open`,
  createFramework: 'POST /console/outcome-frameworks',
  createTarget: 'POST /console/indicator-targets',
  createResult: 'POST /console/indicator-results',
  removeNote: `DELETE /console/learning-notes/${note.id}`,
};

const summary = {
  frameworkId: FRAMEWORK,
  version: 2,
  indicators: [
    {
      indicatorId: WALKS,
      value: 30,
      resultCount: 1,
      latestPeriodEnd: '2026-06-30',
      target: 120,
      towardsTarget: 30,
      baseline: null,
    },
    {
      indicatorId: SPEND,
      value: null,
      resultCount: 0,
      latestPeriodEnd: null,
      target: null,
      towardsTarget: null,
      baseline: null,
    },
  ],
};

const session = (roles: Parameters<typeof consoleSession>[0] = {}) => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants', 'impact'], ...roles })),
});

const pageReads = () => ({
  [api.read]: ok(framework),
  [api.summary]: ok(summary),
  [api.targets]: ok({ targets: [target] }),
  [api.notes]: ok({ notes: [note] }),
  [api.programmes]: ok({ programmes: [] }),
  [api.results]: ok({ results: [result], nextCursor: null }),
  [api.reported]: ok({ figures: [] }),
});

const PROGRAMME = uuid(40);
const APPLICATION = uuid(41);
const REPORT = uuid(45);
const programmes = { programmes: [{ id: PROGRAMME, title: 'Digital Inclusion' }] };
const forProgramme = {
  summary: `${api.summary}?programmeId=${PROGRAMME}`,
  results: `${api.results}&programmeId=${PROGRAMME}`,
  submissions: `GET /console/submissions?programmeId=${PROGRAMME}&status=submitted`,
};
const submission = {
  id: APPLICATION,
  programme: { id: PROGRAMME, title: 'Digital Inclusion' },
  round: { id: uuid(42), title: 'Spring 2026' },
  stage: { id: uuid(43), name: 'Awarded' },
  organisation: { id: uuid(44), name: 'Brantmoor Laptops' },
  status: 'submitted',
  submittedAt: stamp,
  late: false,
  eligibility: null,
};

const page = `/northfield/impact/${FRAMEWORK}`;

/** Catches what the page asks the browser to save, with each file's text. */
function catchSaves() {
  const saved: Blob[] = [];
  URL.createObjectURL = vi.fn((blob: Blob) => {
    saved.push(blob);
    return `blob:test/${String(saved.length)}`;
  });
  URL.revokeObjectURL = vi.fn();
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  const text = (blob: Blob) =>
    new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(typeof reader.result === 'string' ? reader.result : '');
      };
      reader.readAsText(blob);
    });
  return { saved, click, text };
}
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the frameworks list', () => {
  it('lists each framework with its status and a way to make one', async () => {
    stubApi({
      ...session(),
      [api.list]: ok({
        frameworks: [
          {
            id: FRAMEWORK,
            name: 'Wellbeing',
            description: '',
            outcomeCount: 1,
            indicatorCount: 2,
            version: 2,
            archivedAt: null,
            updatedAt: stamp,
          },
          {
            id: uuid(5),
            name: 'Older work',
            description: '',
            outcomeCount: 2,
            indicatorCount: 0,
            version: 1,
            archivedAt: stamp,
            updatedAt: stamp,
          },
        ],
      }),
    });
    openConsole('/northfield/impact');

    expect(await heading('Impact')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Outcomes frameworks' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]?.textContent).toContain('Wellbeing');
    expect(rows[0]?.textContent).toContain('Active');
    expect(rows[1]?.textContent).toContain('Older work');
    expect(rows[1]?.textContent).toContain('Archived');
    expect(screen.getByRole('link', { name: 'New framework' }).getAttribute('href')).toBe(
      '/northfield/impact/new',
    );
  });

  it('leads with progress on the active framework changed last, and figures waiting (#243)', async () => {
    stubApi({
      ...session(),
      ...pageReads(),
      [api.list]: ok({
        frameworks: [
          {
            id: FRAMEWORK,
            name: 'Wellbeing',
            description: '',
            outcomeCount: 1,
            indicatorCount: 2,
            version: 2,
            archivedAt: null,
            updatedAt: stamp,
          },
        ],
      }),
    });
    openConsole('/northfield/impact');

    expect(await screen.findByRole('table', { name: 'Progress by indicator' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Wellbeing' })[0]?.getAttribute('href')).toBe(page);
    expect(screen.getByRole('heading', { level: 2, name: 'All frameworks' })).toBeTruthy();
  });

  it('says what to do next when there are none, and hides the controls from a reader', async () => {
    stubApi({ ...session({ roles: ['analyst'] }), [api.list]: ok({ frameworks: [] }) });
    openConsole('/northfield/impact');

    expect(await screen.findByText('No outcomes frameworks yet')).toBeTruthy();
    expect(screen.getByText(/Ask someone who can set up outcomes/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /framework/i })).toBeNull();
  });

  it('says so, with a way to try again, when the list does not load', async () => {
    stubApi({ ...session(), [api.list]: problem(500, 'The server could not read frameworks.') });
    openConsole('/northfield/impact');

    expect(await screen.findByText('The server could not read frameworks.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('a framework', () => {
  it('shows progress, targets, results and learning notes', async () => {
    stubApi({ ...session(), ...pageReads() });
    openConsole(page);

    expect(await heading('Wellbeing')).toBeTruthy();
    const progress = await screen.findByRole('table', { name: 'Progress by indicator' });
    const walks = within(progress).getByRole('row', { name: /Walks led/ }).textContent;
    expect(walks).toContain('120');
    expect(walks).toContain('25% of the way');
    expect(within(progress).getByRole('row', { name: /Cost per walk/ }).textContent).toContain(
      'No target set',
    );
    expect(await screen.findByRole('table', { name: 'Targets by indicator' })).toBeTruthy();
    expect(await screen.findByRole('table', { name: 'Results by indicator' })).toBeTruthy();
    expect(screen.getByText('Walks in the rain drew fewer people.')).toBeTruthy();
  });

  it('sets a target and reads the page again', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [api.createTarget]: { status: 201, body: { ...target, id: uuid(11) } },
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Set a target' }));
    const dialog = await screen.findByRole('dialog', { name: 'Set a target' });
    await user.click(within(dialog).getByRole('button', { name: 'Set target' }));
    expect(await within(dialog).findAllByText('Choose an indicator.')).not.toHaveLength(0);

    await user.selectOptions(within(dialog).getByLabelText('Indicator'), WALKS);
    await user.type(within(dialog).getByLabelText('Period starts'), '2026-04-01');
    await user.type(within(dialog).getByLabelText('Period ends'), '2027-03-31');
    await user.type(within(dialog).getByLabelText('Target'), '120');
    await user.click(within(dialog).getByRole('button', { name: 'Set target' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.createTarget)?.body).toEqual({
      frameworkId: FRAMEWORK,
      indicatorId: WALKS,
      programmeId: null,
      periodStart: '2026-04-01',
      periodEnd: '2027-03-31',
      baseline: null,
      target: 120,
    });
  });

  it('downloads the results it shows as one file the server makes (#296)', async () => {
    const user = userEvent.setup();
    const { saved, click, text } = catchSaves();
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [`GET /console/indicator-results-export?frameworkId=${FRAMEWORK}`]: ok({
        filename: 'wellbeing-results.csv',
        csv: 'Outcome,Indicator\r\nLess isolation,Walks led\r\n',
        count: 1,
        truncated: false,
      }),
      [`GET /console/indicator-results-export?frameworkId=${FRAMEWORK}&indicatorId=${WALKS}`]: ok({
        filename: 'wellbeing-results.csv',
        csv: 'Outcome,Indicator\r\n',
        count: 20000,
        truncated: true,
      }),
      [`${api.results}&indicatorId=${WALKS}`]: ok({ results: [result], nextCursor: null }),
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Download results' }));
    expect(await screen.findByText('Downloaded 1 result.')).toBeTruthy();
    expect(saved).toHaveLength(1);
    expect(await text(saved[0] ?? new Blob())).toContain('Less isolation,Walks led');
    expect(click).toHaveBeenCalledTimes(1);

    await user.selectOptions(screen.getByLabelText('Show results for'), WALKS);
    await user.click(await screen.findByRole('button', { name: 'Download results' }));
    expect(
      await screen.findByText('Downloaded the latest 20,000 results, the most one file holds.'),
    ).toBeTruthy();
    expect(sent.filter(({ key }) => key.includes('indicator-results-export'))).toHaveLength(2);
    click.mockRestore();
  });

  it('records a result for money in pounds as pence', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [api.createResult]: {
        status: 201,
        body: { ...result, id: uuid(21), note: '', evidence: [] },
      },
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Record a result' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a result' });
    await user.selectOptions(within(dialog).getByLabelText('Indicator'), SPEND);
    await user.type(within(dialog).getByLabelText('Period starts'), '2026-04-01');
    await user.type(within(dialog).getByLabelText('Period ends'), '2026-06-30');
    await user.type(within(dialog).getByLabelText('Result (£)'), '12.50');
    await user.click(within(dialog).getByRole('button', { name: 'Record result' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.createResult)?.body).toMatchObject({
      indicatorId: SPEND,
      value: 1250,
      evidence: [],
    });
  });

  it('shows what the server refused beside the field and in the summary', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      ...pageReads(),
      [api.createResult]: problem(409, 'Refused.', [
        { field: 'body.value', message: "This figure doesn't fit the indicator's unit." },
      ]),
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Record a result' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a result' });
    await user.selectOptions(within(dialog).getByLabelText('Indicator'), WALKS);
    await user.type(within(dialog).getByLabelText('Period starts'), '2026-07-01');
    await user.type(within(dialog).getByLabelText('Period ends'), '2026-09-30');
    await user.type(within(dialog).getByLabelText('Result'), '5');
    await user.click(within(dialog).getByRole('button', { name: 'Record result' }));

    const summary = await within(dialog).findByRole('alert');
    expect(within(summary).getByText("This figure doesn't fit the indicator's unit.")).toBeTruthy();
    expect(document.activeElement).toBe(summary);
    expect(
      within(dialog).getAllByText("This figure doesn't fit the indicator's unit."),
    ).toHaveLength(2);
  });

  it('asks before removing a learning note, then removes it', async () => {
    const user = userEvent.setup();
    let removed = false;
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [api.notes]: () => ok({ notes: removed ? [] : [note] }),
      [api.removeNote]: () => {
        removed = true;
        return { status: 204 };
      },
    });
    openConsole(page);

    await user.click(
      await screen.findByRole('button', { name: /Remove note from 1 November 2026/ }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Remove this learning note?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove note' }));

    expect(await screen.findByText('No learning notes yet')).toBeTruthy();
    expect(sent.some(({ key }) => key === api.removeNote)).toBe(true);
  });

  it("accepts a grantee's figure, and asks the grantee about another", async () => {
    const user = userEvent.setup();
    const reported = (id: number, change: object = {}) => ({
      id: uuid(id),
      frameworkId: FRAMEWORK,
      indicatorId: WALKS,
      applicationId: uuid(60),
      programmeId: uuid(61),
      reportId: null,
      report: null,
      periodStart: '2026-04-01',
      periodEnd: '2026-09-30',
      value: 18,
      note: 'Counted at each walk.',
      state: 'submitted',
      question: '',
      resultId: null as string | null,
      evidence: [],
      reportedAt: stamp,
      updatedAt: stamp,
      grant: 'Harbour Walkers, Spring 2026',
      overlaps: [] as object[],
      ...change,
    });
    const countsOf = (all: readonly { state: string }[]) => ({
      submitted: all.filter(({ state }) => state === 'submitted').length,
      queried: all.filter(({ state }) => state === 'queried').length,
      accepted: all.filter(({ state }) => state === 'accepted').length,
    });
    let figures = [
      reported(50),
      reported(51, {
        periodStart: '2026-10-01',
        periodEnd: '2027-03-31',
        overlaps: [
          { periodStart: '2026-12-01', periodEnd: '2026-12-31', value: 42, accepted: true },
        ],
      }),
    ];
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      // Opens on the figures waiting on someone, with counts over them all (#291).
      [api.reported]: () =>
        ok({
          figures: figures.filter(({ state }) => state !== 'accepted'),
          counts: countsOf(figures),
          nextCursor: null,
        }),
      [`GET /console/reported-figures?frameworkId=${FRAMEWORK}`]: () =>
        ok({ figures: figures.slice(0, 1), counts: countsOf(figures), nextCursor: 'next' }),
      [`GET /console/reported-figures?frameworkId=${FRAMEWORK}&cursor=next`]: () =>
        ok({ figures: figures.slice(1), counts: countsOf(figures), nextCursor: null }),
      [`POST /console/reported-figures/${uuid(50)}/accept`]: () => {
        figures = figures.map((item) =>
          item.id === uuid(50) ? { ...item, state: 'accepted', resultId: uuid(70) } : item,
        );
        return ok(figures[0]);
      },
      [`POST /console/reported-figures/${uuid(51)}/query`]: (body) => {
        figures = figures.map((item) =>
          item.id === uuid(51) ? { ...item, ...(body as object), state: 'queried' } : item,
        );
        return ok(figures[1]);
      },
    });
    openConsole(page);

    const section = await screen.findByRole('region', { name: 'Figures from grantees' });
    expect(await within(section).findAllByText('Harbour Walkers, Spring 2026')).toHaveLength(2);
    // Dates the grant has another figure for are said beside Accept (#1163).
    expect(within(section).getAllByText('Some of these dates are reported already')).toHaveLength(
      1,
    );
    expect(
      within(section).getByText('42 for 1 December 2026 to 31 December 2026, accepted'),
    ).toBeTruthy();
    await user.click(
      within(section).getByRole('button', { name: /^Accept Walks led, 1 April 2026/ }),
    );
    // Accepted, it leaves the figures waiting on someone.
    expect(
      await within(section).findByText(
        '1 figure shown. Of every figure, 1 waiting for you, 0 asked the grantee and 1 accepted.',
      ),
    ).toBeTruthy();
    expect(within(section).getAllByText('Harbour Walkers, Spring 2026')).toHaveLength(1);
    expect(sent.filter(({ key }) => key === api.summary).length).toBeGreaterThan(1);

    await user.click(within(section).getByRole('button', { name: /^Ask the grantee about/ }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Ask the grantee about this figure',
    });
    await user.type(within(dialog).getByLabelText('Your question'), 'Which walks were these?');
    await user.click(within(dialog).getByRole('button', { name: 'Send question' }));
    expect(await within(section).findByText('You asked: Which walks were these?')).toBeTruthy();
    expect(
      sent.find(({ key }) => key === `POST /console/reported-figures/${uuid(51)}/query`)?.body,
    ).toEqual({ question: 'Which walks were these?' });

    // Every figure, a page at a time.
    await user.selectOptions(within(section).getByRole('combobox', { name: 'Show' }), 'all');
    expect(
      await within(section).findByText(
        'The latest 1 of 2 figures shown. Of every figure, 0 waiting for you, 1 asked the grantee and 1 accepted.',
      ),
    ).toBeTruthy();
    await user.click(within(section).getByRole('button', { name: 'Show more figures' }));
    expect(await within(section).findAllByText('Harbour Walkers, Spring 2026')).toHaveLength(2);
    expect(within(section).queryByRole('button', { name: 'Show more figures' })).toBeNull();
  });

  it('gives a reader no controls to change anything', async () => {
    stubApi({ ...session({ roles: ['analyst'] }), ...pageReads() });
    openConsole(page);

    expect(await heading('Wellbeing')).toBeTruthy();
    await screen.findByRole('table', { name: 'Results by indicator' });
    for (const name of [/Edit framework/, /Archive framework/, /Set a target/, /Record a result/]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
      expect(screen.queryByRole('link', { name })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('takes no changes once archived', async () => {
    stubApi({
      ...session(),
      ...pageReads(),
      [api.read]: ok({ ...framework, archivedAt: stamp }),
    });
    openConsole(page);

    expect(await screen.findByText('This framework is archived')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Set a target' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record a result' })).toBeNull();
  });
});

describe('making a framework', () => {
  it('says what to fix next to the box and in the summary, and moves focus to the summary', async () => {
    const user = userEvent.setup();
    stubApi({ ...session() });
    openConsole('/northfield/impact/new');

    await user.click(await screen.findByRole('button', { name: 'Create framework' }));

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText('Enter a name for the framework.')).toBeTruthy();
    expect(within(summary).getByText('Enter a name for the outcome.')).toBeTruthy();
    expect(document.activeElement).toBe(summary);
    expect(screen.getAllByText('Enter a name for the framework.')).toHaveLength(2);
  });

  it('sends the outcomes and indicators by their ids and opens the framework', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.createFramework]: { status: 201, body: framework },
      ...pageReads(),
    });
    openConsole('/northfield/impact/new');

    await user.type(await screen.findByLabelText('Name'), 'Wellbeing');
    await user.type(screen.getByLabelText('Outcome 1 name'), 'Less isolation');
    await user.click(screen.getByRole('button', { name: 'Add an indicator to outcome 1' }));
    await user.type(await screen.findByLabelText('Indicator 1.1 name'), 'Walks led');
    await user.click(screen.getByRole('button', { name: 'Create framework' }));

    expect(await heading('Wellbeing')).toBeTruthy();
    const body = sent.find(({ key }) => key === api.createFramework)?.body as {
      name: string;
      outcomes: Record<string, { name: string }>;
      indicators: Record<string, { outcomeId: string; name: string; unit: string }>;
    };
    const [outcomeId] = Object.keys(body.outcomes);
    expect(body.name).toBe('Wellbeing');
    expect(Object.values(body.indicators)).toEqual([
      {
        outcomeId,
        name: 'Walks led',
        unit: 'count',
        unitLabel: '',
        direction: 'increase',
        aggregation: 'sum',
      },
    ]);
  });

  it("takes the funder's own word for what a count counts, and not for people", async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.createFramework]: { status: 201, body: framework },
      ...pageReads(),
    });
    openConsole('/northfield/impact/new');

    await user.type(await screen.findByLabelText('Name'), 'Wellbeing');
    await user.type(screen.getByLabelText('Outcome 1 name'), 'Less isolation');
    await user.click(screen.getByRole('button', { name: 'Add an indicator to outcome 1' }));
    await user.type(await screen.findByLabelText('Indicator 1.1 name'), 'Walks led');
    await user.type(screen.getByLabelText(/^Indicator 1\.1 unit name/), 'walks');
    await user.click(screen.getByRole('button', { name: 'Add an indicator to outcome 1' }));
    await user.type(await screen.findByLabelText('Indicator 1.2 name'), 'Walkers');
    await user.type(screen.getByLabelText(/^Indicator 1\.2 unit name/), 'walkers');
    await user.selectOptions(screen.getByLabelText('Indicator 1.2 unit'), 'people');
    expect(screen.queryByLabelText(/^Indicator 1\.2 unit name/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create framework' }));

    expect(await heading('Wellbeing')).toBeTruthy();
    const body = sent.find(({ key }) => key === api.createFramework)?.body as {
      indicators: Record<string, { name: string; unit: string; unitLabel: string }>;
    };
    expect(
      Object.values(body.indicators).map(({ name, unit, unitLabel }) => [name, unit, unitLabel]),
    ).toEqual([
      ['Walks led', 'count', 'walks'],
      ['Walkers', 'people', ''],
    ]);
  });
});

describe('a framework at a funder with programmes', () => {
  const reads = () => ({
    ...session(),
    ...pageReads(),
    [api.programmes]: ok(programmes),
    [forProgramme.summary]: ok({
      ...summary,
      indicators: summary.indicators.map((entry) => ({ ...entry, value: null, target: null })),
    }),
    [forProgramme.results]: ok({ results: [], nextCursor: null }),
    [forProgramme.submissions]: ok({ submissions: [submission], total: 1, nextCursor: null }),
  });

  it('names the programme a target and a result are for', async () => {
    stubApi({
      ...reads(),
      [api.read]: ok({
        ...framework,
        indicators: {
          ...framework.indicators,
          [WALKS]: { ...framework.indicators[WALKS], unitLabel: 'walks' },
        },
      }),
      [api.targets]: ok({ targets: [{ ...target, programmeId: PROGRAMME }] }),
      [api.results]: ok({
        results: [{ ...result, programmeId: PROGRAMME }],
        nextCursor: null,
      }),
    });
    openConsole(page);

    const targets = await screen.findByRole('table', { name: 'Targets by indicator' });
    const row = within(targets).getByRole('row', { name: /Walks led/ }).textContent;
    expect(row).toContain('Digital Inclusion');
    expect(row).toContain('120 walks');
    const results = await screen.findByRole('table', { name: 'Results by indicator' });
    await waitFor(() => {
      expect(within(results).getByRole('row', { name: /Walks led/ }).textContent).toContain(
        'Digital Inclusion',
      );
    });
  });

  it('shows progress and results for one programme when it is chosen', async () => {
    const user = userEvent.setup();
    const sent = stubApi(reads());
    openConsole(page);

    await user.selectOptions(
      await screen.findByLabelText('Show progress and results for'),
      PROGRAMME,
    );

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Progress for Digital Inclusion' }),
    ).toBeTruthy();
    expect(await screen.findByText('No results yet')).toBeTruthy();
    expect(sent.some(({ key }) => key === forProgramme.summary)).toBe(true);
    expect(sent.some(({ key }) => key === forProgramme.results)).toBe(true);
  });

  it("sets a target for one programme, and records a figure from a grantee's report", async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...reads(),
      [`GET /console/outcome-reports?applicationId=${APPLICATION}`]: ok({
        reports: [{ id: REPORT, title: 'Year 1 report', dueOn: '2026-07-31' }],
      }),
      [api.createTarget]: { status: 201, body: { ...target, id: uuid(11) } },
      [api.createResult]: {
        status: 201,
        body: { ...result, id: uuid(21), note: '', evidence: [] },
      },
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Set a target' }));
    const targetDialog = await screen.findByRole('dialog', { name: 'Set a target' });
    await user.selectOptions(within(targetDialog).getByLabelText('Indicator'), WALKS);
    await user.selectOptions(within(targetDialog).getByLabelText('Applies to'), PROGRAMME);
    await user.type(within(targetDialog).getByLabelText('Period starts'), '2026-04-01');
    await user.type(within(targetDialog).getByLabelText('Period ends'), '2027-03-31');
    await user.type(within(targetDialog).getByLabelText('Target'), '120');
    await user.click(within(targetDialog).getByRole('button', { name: 'Set target' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.createTarget)?.body).toMatchObject({
      indicatorId: WALKS,
      programmeId: PROGRAMME,
    });

    await user.click(await screen.findByRole('button', { name: 'Record a result' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a result' });
    await user.selectOptions(within(dialog).getByLabelText('Indicator'), WALKS);
    await user.type(within(dialog).getByLabelText('Period starts'), '2026-04-01');
    await user.type(within(dialog).getByLabelText('Period ends'), '2026-06-30');
    await user.type(within(dialog).getByLabelText('Result'), '30');
    await user.selectOptions(
      within(dialog).getByLabelText('Where the figure came from'),
      "A grantee's report",
    );
    await user.click(within(dialog).getByRole('button', { name: 'Record result' }));
    expect(
      await within(dialog).findAllByText('Choose the programme the grant was made under.'),
    ).not.toHaveLength(0);

    await user.selectOptions(within(dialog).getByLabelText('Programme'), PROGRAMME);
    const grant = await within(dialog).findByRole('option', {
      name: 'Brantmoor Laptops, Spring 2026',
    });
    await user.selectOptions(within(dialog).getByLabelText('Application the report is for'), grant);
    const report = await within(dialog).findByRole('option', { name: /^Year 1 report/ });
    await user.selectOptions(within(dialog).getByLabelText(/^Progress report it was in/), report);
    await user.click(within(dialog).getByRole('button', { name: 'Record result' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.createResult)?.body).toMatchObject({
      indicatorId: WALKS,
      programmeId: PROGRAMME,
      applicationId: APPLICATION,
      reportId: REPORT,
      value: 30,
    });
  });

  it('links a reported result to its application, for a member who may read applications', async () => {
    const reported = {
      ...result,
      programmeId: PROGRAMME,
      applicationId: APPLICATION,
      reportId: REPORT,
      report: 'Year 1 report',
      source: 'monitoring_report',
    };
    stubApi({ ...reads(), [api.results]: ok({ results: [reported], nextCursor: null }) });
    openConsole(page);

    const results = await screen.findByRole('table', { name: 'Results by indicator' });
    const link = await within(results).findByRole('link', { name: /^Year 1 report/ });
    expect(link.getAttribute('href')).toBe(`/northfield/submissions/${APPLICATION}`);
  });

  it('names the programme under the indicator, and shows evidence only once a result has a file', async () => {
    const plain = { ...result, programmeId: PROGRAMME, evidenceCount: 0 };
    stubApi({ ...reads(), [api.results]: ok({ results: [plain], nextCursor: null }) });
    openConsole(page);

    const results = await screen.findByRole('table', { name: 'Results by indicator' });
    const [, row] = await within(results).findAllByRole('row');
    expect(within(row as HTMLElement).getByRole('rowheader').textContent).toMatch(
      /Digital Inclusion$/,
    );
    expect(within(results).queryByRole('columnheader', { name: 'Evidence' })).toBeNull();
    expect(within(results).queryByRole('columnheader', { name: 'Programme' })).toBeNull();
  });

  it('offers a reader of outcomes alone no link and no way to record', async () => {
    const reported = { ...result, applicationId: APPLICATION, source: 'monitoring_report' };
    stubApi({
      ...reads(),
      ...session({ roles: ['analyst'] }),
      [api.results]: ok({ results: [reported], nextCursor: null }),
    });
    openConsole(page);

    const results = await screen.findByRole('table', { name: 'Results by indicator' });
    expect(await within(results).findByText("A grantee's report")).toBeTruthy();
    expect(within(results).queryByRole('link')).toBeNull();
  });
});

describe('results across the portfolio', () => {
  const rollupApi = {
    rollup: `GET /console/outcome-frameworks/${FRAMEWORK}/roll-up`,
    grants: (indicatorId: string, query = '') =>
      `GET /console/outcome-frameworks/${FRAMEWORK}/indicator-grants?indicatorId=${indicatorId}${query}`,
  };
  const rollup = {
    frameworkId: FRAMEWORK,
    version: 2,
    programmes: [
      { id: PROGRAMME, title: 'Digital Inclusion' },
      { id: null, title: null },
    ],
    grantCount: 3,
    indicators: [
      {
        indicatorId: WALKS,
        value: 90,
        resultCount: 4,
        target: 120,
        towardsTarget: 90,
        baseline: null,
        grantCount: 3,
        byProgramme: [
          {
            programmeId: PROGRAMME,
            value: 80,
            resultCount: 3,
            target: 100,
            towardsTarget: 80,
            baseline: null,
            grantCount: 3,
          },
          {
            programmeId: null,
            value: 10,
            resultCount: 1,
            target: 20,
            towardsTarget: 10,
            baseline: null,
            grantCount: 0,
          },
        ],
        byPeriod: [
          { periodEnd: '2026-06-30', value: 30, resultCount: 2, target: 40 },
          { periodEnd: '2026-09-30', value: 60, resultCount: 2, target: 80 },
        ],
      },
      {
        indicatorId: SPEND,
        value: null,
        resultCount: 0,
        target: null,
        towardsTarget: null,
        baseline: null,
        grantCount: 0,
        byProgramme: [],
        byPeriod: [],
      },
    ],
  };
  const grants = {
    indicatorId: WALKS,
    grants: [
      {
        applicationId: APPLICATION,
        label: 'Brantmoor Laptops, Spring 2026',
        programmeId: PROGRAMME,
        value: 50,
        resultCount: 2,
        latestPeriodEnd: '2026-09-30',
      },
    ],
    more: 0,
    projects: [],
    moreProjects: 0,
    own: { value: 10, resultCount: 1 },
  };
  const rollupPage = `${page}/roll-up`;

  it('downloads the roll-up as a line per indicator, then per programme (#296)', async () => {
    const user = userEvent.setup();
    const { saved, click, text } = catchSaves();
    stubApi({
      ...session({ roles: ['analyst'] }),
      [api.read]: ok(framework),
      [api.programmes]: ok(programmes),
      [rollupApi.rollup]: ok(rollup),
      [rollupApi.grants(WALKS)]: ok(grants),
    });
    openConsole(rollupPage);

    await user.click(await screen.findByRole('button', { name: 'Download roll-up' }));
    expect(saved).toHaveLength(1);
    const lines = (await text(saved[0] ?? new Blob())).replace(/^\uFEFF/, '').split('\r\n');
    expect(lines.slice(0, 5)).toEqual([
      'Outcome,Indicator,Unit,Programme,Combined figure,Target,Counts towards the target,Baseline,Progress (%),Grants reporting,Results',
      'Less isolation,Walks led,count,All programmes,90,120,90,,75,3,4',
      'Less isolation,Walks led,count,Digital Inclusion,80,100,80,,80,3,3',
      'Less isolation,Walks led,count,The funder’s own,10,20,10,,50,0,1',
      'Less isolation,Cost per walk,GBP,All programmes,,,,,,0,0',
    ]);
    click.mockRestore();
  });

  it('gives the headline figures and the next indicator to look at, outcome by outcome', async () => {
    stubApi({
      ...session({ roles: ['analyst'] }),
      [api.read]: ok(framework),
      [api.programmes]: ok(programmes),
      [rollupApi.rollup]: ok(rollup),
      [rollupApi.grants(WALKS)]: ok(grants),
    });
    openConsole(rollupPage);

    expect(await heading('Results across the portfolio')).toBeTruthy();
    const figures = screen.getByRole('group', { name: 'The portfolio in figures' });
    expect(figures.textContent).toContain('Indicators with results1 of 2');
    expect(figures.textContent).toContain('Grants reporting3');
    expect(screen.getByText('Cost per walk has no results yet.')).toBeTruthy();

    const outcome = screen.getByRole('table', { name: 'Indicators of Less isolation' });
    const walks = within(outcome).getByRole('row', { name: /Walks led/ });
    expect(walks.textContent).toContain('90');
    expect(walks.textContent).toContain('75%');

    // The first indicator is shown over time, with the grants behind it.
    expect(await screen.findByRole('heading', { name: 'Walks led over time' })).toBeTruthy();
    const periods = screen.getByRole('table', { name: 'Walks led by period' });
    expect(within(periods).getAllByRole('row')).toHaveLength(3);
    const programmesTable = screen.getByRole('table', { name: 'Walks led by programme' });
    expect(within(programmesTable).getByRole('row', { name: /The funder’s own/ })).toBeTruthy();
    const behind = await screen.findByRole('table', { name: 'Grants behind Walks led' });
    expect(within(behind).getByRole('row', { name: /Brantmoor Laptops/ }).textContent).toContain(
      '50',
    );
    expect(screen.getByText(/which name no grant or project, come to 10/)).toBeTruthy();
  });

  it('shows one programme, and another indicator over time when asked', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.read]: ok(framework),
      [api.programmes]: ok(programmes),
      [rollupApi.rollup]: ok(rollup),
      [`${rollupApi.rollup}?programmeId=${PROGRAMME}`]: ok({
        ...rollup,
        programmes: [{ id: PROGRAMME, title: 'Digital Inclusion' }],
      }),
      [rollupApi.grants(WALKS)]: ok(grants),
      [rollupApi.grants(WALKS, `&programmeId=${PROGRAMME}`)]: ok(grants),
      [rollupApi.grants(SPEND, `&programmeId=${PROGRAMME}`)]: ok({
        indicatorId: SPEND,
        grants: [],
        more: 0,
        projects: [],
        moreProjects: 0,
        own: { value: null, resultCount: 0 },
      }),
    });
    openConsole(rollupPage);

    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Show results for' }),
      PROGRAMME,
    );
    await waitFor(() => {
      expect(sent.some(({ key }) => key === `${rollupApi.rollup}?programmeId=${PROGRAMME}`)).toBe(
        true,
      );
    });
    expect(await screen.findByText(/for Digital Inclusion\./)).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Walks led by programme' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show over time Cost per walk' }));
    expect(await screen.findByRole('heading', { name: 'Cost per walk over time' })).toBeTruthy();
    expect(screen.getByText('No results or targets yet for this indicator.')).toBeTruthy();
    expect(await screen.findByText('No grant has reported a result for it yet.')).toBeTruthy();
  });

  it('is a step away from the framework page', async () => {
    stubApi({ ...session({ roles: ['analyst'] }), ...pageReads() });
    openConsole(page);
    expect(
      (await screen.findByRole('link', { name: 'Results across the portfolio' })).getAttribute(
        'href',
      ),
    ).toBe(`/northfield/impact/${FRAMEWORK}/roll-up`);
  });
});
