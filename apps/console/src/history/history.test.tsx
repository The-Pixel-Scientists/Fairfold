// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { heading, ids, ok, programme, round, SESSION } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const IMPORT = '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d';
const MEMBER = '4f5a6b7c-8d9e-4f0a-9b1c-3d4e5f6a7b8c';
const SETUP = 'GET /console/import-setup?kind=applications';
const admin = (matchings: unknown[] = []) => ({
  [SESSION]: ok(consoleSession({ roles: ['tenant_admin'] })),
  [SETUP]: ok({ sources: [], matchings, fields: [] }),
});

const mapping = {
  kind: 'applications',
  columns: {
    reference: 'Application ID',
    round: null,
    organisation: null,
    organisationName: 'Organisation',
    contactEmail: null,
    submittedOn: 'Received',
    outcome: 'Status',
    awarded: 'Amount awarded',
    decidedOn: null,
    answers: ['Project summary'],
  },
  roundId: ids.round,
  outcomes: [
    { value: 'Approved', outcome: 'accepted' },
    { value: 'Rejected', outcome: 'declined' },
  ],
  dates: 'day_first',
};

const counts = { unchecked: 0, ready: 0, decisions: 0, problem: 0, loaded: 0, known: 0 };

const summary = (change: Partial<typeof counts> = { unchecked: 2 }) => ({
  id: IMPORT,
  title: 'Applications 2015 to 2020',
  kind: 'applications',
  programme: { id: ids.programme, title: programme.title },
  mapping,
  rows: 2,
  counts: { ...counts, ...change },
  createdAt: '2026-12-15T10:00:00.000Z',
  createdBy: { membershipId: MEMBER, name: 'Priya Shah' },
  updatedAt: '2026-12-15T10:00:00.000Z',
});

const file = () =>
  new File(
    [
      'Application ID,Organisation,Received,Status,Amount awarded,Project summary\n' +
        'OLD-1,Ashby Trust,03/04/2019,Approved,"£12,500",A new roof\n' +
        // A blank line, as a spreadsheet leaves between two blocks of rows.
        '\n' +
        'OLD-2,Nobody,2019-04-05,Rejected,,\n',
    ],
    'applications.csv',
    { type: 'text/csv' },
  );

describe('grants history', () => {
  it('reads a file, matches its columns and starts the import', async () => {
    const sent = stubApi({
      ...admin(),
      // The page's own read names the programmes and rounds: no programme permission needed.
      'GET /console/history-imports': ok({
        imports: [],
        programmes: [
          {
            id: ids.programme,
            title: programme.title,
            rounds: [{ id: ids.round, title: round.title }],
          },
        ],
      }),
      'POST /console/history-imports': { status: 201, body: summary() },
      [`GET /console/history-imports/${IMPORT}`]: ok(summary()),
      [`POST /console/history-imports/${IMPORT}/check`]: ok({
        import: summary({ unchecked: 0, ready: 1, problem: 1, loaded: 0 }),
        rows: [],
      }),
      [`GET /console/history-imports/${IMPORT}/rows?state=problem`]: ok({
        import: summary({ unchecked: 0, ready: 1, problem: 1, loaded: 0 }),
        rows: [
          {
            row: 2,
            line: 4,
            reference: 'OLD-2',
            state: 'problem',
            problems: [{ field: 'organisation', code: 'unknown' }],
            application: null,
          },
        ],
        next: null,
      }),
    });
    openConsole('/northfield/history');
    await heading('Grants history');
    await screen.findByText('No history loaded yet');

    await userEvent.click(screen.getByRole('button', { name: 'Load a file' }));
    await userEvent.type(screen.getByLabelText('Name of the import'), 'Applications 2015 to 2020');
    await userEvent.selectOptions(screen.getByLabelText('Programme'), ids.programme);
    await userEvent.upload(screen.getByLabelText('CSV file', { exact: false }), file());

    await screen.findByText(/2 rows and 6 columns/);
    expect(screen.getByLabelText<HTMLSelectElement>('Reference in your earlier system').value).toBe(
      'Application ID',
    );
    expect(screen.getByLabelText<HTMLSelectElement>('Approved').value).toBe('accepted');
    await userEvent.selectOptions(screen.getByLabelText('Load every row into'), ids.round);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Project summary' }));
    await userEvent.click(screen.getByRole('button', { name: 'Start and check the file' }));

    await heading('Applications 2015 to 2020');
    expect(sent.find(({ key }) => key === 'POST /console/history-imports')?.body).toEqual({
      title: 'Applications 2015 to 2020',
      programmeId: ids.programme,
      mapping,
      rowCount: 2,
    });
    // The file chosen at the start is checked straight away, its mapped columns alone.
    await screen.findByText('Every row is checked.', { exact: false });
    expect(sent.find(({ key }) => key.endsWith('/check'))?.body).toEqual({
      headings: [
        'Application ID',
        'Organisation',
        'Received',
        'Status',
        'Amount awarded',
        'Project summary',
      ],
      rows: [
        {
          row: 1,
          line: 2,
          cells: ['OLD-1', 'Ashby Trust', '03/04/2019', 'Approved', '£12,500', 'A new roof'],
        },
        { row: 2, line: 4, cells: ['OLD-2', 'Nobody', '2019-04-05', 'Rejected', '', ''] },
      ],
    });
    const rows = await screen.findByRole('table', { name: 'Rows of the file' });
    expect(
      within(rows).getByText(
        'No organisation in the CRM has this identifier or name. Add it to the CRM first.',
      ),
    ).toBeTruthy();
    // OLD-2 is the second row of history, sent as row 2, which the spreadsheet shows as row 4:
    // under the headings, the first row and a blank line. It is sent with that row, to be kept.
    expect(within(rows).getByRole('cell', { name: '4' })).toBeTruthy();
  });

  it("leaves out the last import's round when it is another programme's", async () => {
    const another = 'c6d5e4f3-a2b1-4c0d-9e8f-7a6b5c4d3e2f';
    stubApi({
      ...admin(),
      'GET /console/history-imports': ok({
        imports: [{ ...summary(), mapping: { ...mapping, roundId: another } }],
        programmes: [
          {
            id: ids.programme,
            title: programme.title,
            rounds: [{ id: ids.round, title: round.title }],
          },
        ],
      }),
      'POST /console/history-imports': problem(503, 'The service is busy.'),
    });
    openConsole('/northfield/history');
    await heading('Grants history');
    await userEvent.click(await screen.findByRole('button', { name: 'Load a file' }));
    await userEvent.type(screen.getByLabelText('Name of the import'), 'More applications');
    await userEvent.selectOptions(screen.getByLabelText('Programme'), ids.programme);
    await userEvent.upload(screen.getByLabelText('CSV file', { exact: false }), file());

    const into = await screen.findByLabelText<HTMLSelectElement>('Load every row into');
    expect(into.value).toBe('');
    await userEvent.click(screen.getByRole('button', { name: 'Start and check the file' }));
    expect(screen.queryByText('The service is busy.')).toBeNull();
  });

  it('matches the columns from the saved matching that fits, and saves it again', async () => {
    const saved = {
      id: ids.round,
      name: 'Old applications',
      source: null,
      kind: 'applications',
      columns: [
        { field: 'reference', heading: 'Application ID' },
        { field: 'submittedOn', heading: 'Received' },
        { field: 'outcome', heading: 'Status' },
        { field: 'organisationName', heading: 'Organisation' },
      ],
      choices: [{ field: 'outcome', value: 'Approved', means: 'declined' }],
      dates: 'month_first',
      savedAt: '2026-12-01T10:00:00.000Z',
      savedBy: null,
    };
    const sent = stubApi({
      ...admin([saved]),
      'GET /console/history-imports': ok({
        imports: [],
        programmes: [
          {
            id: ids.programme,
            title: programme.title,
            rounds: [{ id: ids.round, title: round.title }],
          },
        ],
      }),
      'PUT /console/import-matchings': ok(saved),
      'POST /console/history-imports': problem(503, 'The service is busy.'),
    });
    openConsole('/northfield/history?kind=applications');
    // Another page can open it at the start of a file.
    await userEvent.type(await screen.findByLabelText('Name of the import'), 'Applications');
    await userEvent.selectOptions(screen.getByLabelText('Programme'), ids.programme);
    await userEvent.upload(screen.getByLabelText('CSV file', { exact: false }), file());

    const matching = await screen.findByRole<HTMLSelectElement>('combobox', {
      name: 'Match the columns from',
    });
    expect(matching.value).toBe(saved.id);
    expect(screen.getByLabelText<HTMLSelectElement>('Approved').value).toBe('declined');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /month first/ }).checked).toBe(true);

    await userEvent.selectOptions(screen.getByLabelText('Approved'), 'accepted');
    await userEvent.selectOptions(screen.getByLabelText('Load every row into'), ids.round);
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Save this matching for the next file' }),
    );
    expect(
      screen.getByRole<HTMLInputElement>('textbox', { name: 'Name of the matching' }).value,
    ).toBe('Old applications');
    await userEvent.click(screen.getByRole('button', { name: 'Start and check the file' }));

    await screen.findByText('The service is busy.');
    expect(sent.find(({ key }) => key === 'PUT /console/import-matchings')?.body).toEqual({
      name: 'Old applications',
      kind: 'applications',
      sourceId: null,
      columns: saved.columns.toSorted(
        (a, b) =>
          ['reference', 'organisationName', 'submittedOn', 'outcome'].indexOf(a.field) -
          ['reference', 'organisationName', 'submittedOn', 'outcome'].indexOf(b.field),
      ),
      choices: [
        { field: 'outcome', value: 'Rejected', means: 'declined' },
        { field: 'outcome', value: 'Approved', means: 'accepted' },
      ],
      dates: 'month_first',
    });
  });

  it('says what a later file adds to applications loaded before', async () => {
    const now = summary({ ready: 1, decisions: 1, known: 1 });
    stubApi({
      ...admin(),
      // An administrator who may also open an application.
      [SESSION]: ok(consoleSession({ roles: ['tenant_admin', 'programme_manager'] })),
      [`GET /console/history-imports/${IMPORT}`]: ok(now),
      [`GET /console/history-imports/${IMPORT}/rows?state=problem`]: ok({
        import: now,
        rows: [
          {
            row: 1,
            // Kept before a row's place in its spreadsheet was: shown as the row after the headings.
            line: null,
            reference: 'OLD-1',
            state: 'ready',
            problems: [],
            application: { id: ids.round, name: 'Ashby Trust' },
          },
          {
            // The file the first test chose is still in hand and holds two rows, so this
            // one is not in it: blank rows are above it in the file it came from.
            row: 3,
            line: 9,
            reference: 'OLD-2',
            state: 'known',
            problems: [],
            application: { id: ids.programme, name: 'Mill Lane Trust' },
          },
        ],
        next: null,
      }),
    });
    openConsole(`/northfield/history/${IMPORT}`);
    await heading('Applications 2015 to 2020');
    expect(screen.getByText('1 adds a decision to an application already here')).toBeTruthy();
    const rows = await screen.findByRole('table', { name: 'Rows of the file' });
    expect(within(rows).getByText(/Loading the row adds the decision/)).toBeTruthy();
    expect(within(rows).getByText('Already in Fairfold')).toBeTruthy();
    expect(within(rows).getByRole('link', { name: 'Mill Lane Trust' })).toBeTruthy();
    // A row the file in hand does not hold is on the row kept for it.
    expect(within(rows).getByRole('cell', { name: '2' })).toBeTruthy();
    expect(within(rows).getByRole('cell', { name: '9' })).toBeTruthy();
  });

  it('says so when there are more imports than the list holds', async () => {
    stubApi({
      ...admin(),
      'GET /console/history-imports': ok({
        imports: [summary({ loaded: 2 })],
        programmes: [],
        truncated: true,
      }),
    });
    openConsole('/northfield/history');
    await heading('Grants history');
    await screen.findByText('The list of imports is cut short');
    await screen.findByText(/Only the 500 newest imports are listed/);
  });

  it('tells a member who may not load history so', async () => {
    stubApi({ [SESSION]: ok(consoleSession()) });
    openConsole('/northfield/history');
    await screen.findByText('You cannot load grants history');
  });

  it('keeps its heading when the imports cannot be read', async () => {
    stubApi({
      ...admin(),
      'GET /console/history-imports': problem(503, 'The service is busy.'),
    });
    openConsole('/northfield/history');
    await heading('Grants history');
    await screen.findByText('The service is busy.');
    expect(screen.queryByRole('button', { name: 'Load a file' })).toBeNull();
  });
});
