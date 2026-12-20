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
const admin = () => ({ [SESSION]: ok(consoleSession({ roles: ['tenant_admin'] })) });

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

const summary = (counts = { unchecked: 2, ready: 0, problem: 0, loaded: 0 }) => ({
  id: IMPORT,
  title: 'Applications 2015 to 2020',
  kind: 'applications',
  programme: { id: ids.programme, title: programme.title },
  mapping,
  rows: 2,
  counts,
  createdAt: '2026-12-15T10:00:00.000Z',
  createdBy: { membershipId: MEMBER, name: 'Priya Shah' },
  updatedAt: '2026-12-15T10:00:00.000Z',
});

const file = () =>
  new File(
    [
      'Application ID,Organisation,Received,Status,Amount awarded,Project summary\n' +
        'OLD-1,Ashby Trust,03/04/2019,Approved,"£12,500",A new roof\n' +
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
          cells: ['OLD-1', 'Ashby Trust', '03/04/2019', 'Approved', '£12,500', 'A new roof'],
        },
        { row: 2, cells: ['OLD-2', 'Nobody', '2019-04-05', 'Rejected', '', ''] },
      ],
    });
    const rows = await screen.findByRole('table', { name: 'Rows of the file' });
    expect(
      within(rows).getByText(
        'No organisation in the CRM has this identifier or name. Add it to the CRM first.',
      ),
    ).toBeTruthy();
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
