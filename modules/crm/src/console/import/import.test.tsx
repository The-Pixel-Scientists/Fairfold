// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetNames } from '../labels.tsx';
import {
  id,
  open,
  organisationRecord,
  problem,
  refreshedSession,
  session,
  STEP_UP_NEEDED,
  stubFetch,
} from '../harness.test.tsx';

const JOB = id(30);
const runner = session(['crm.imports.run']);

const job = {
  id: JOB,
  target: 'organisation',
  state: 'ready',
  failure: null,
  source: 'Old grants database',
  own: [{ field: 'own.region', label: 'Region served' }],
  rows: { total: 7, adds: 2, changes: 1, same: 1, duplicates: 2, withErrors: 1 },
  result: null,
  createdAt: '2026-11-19T10:00:00.000Z',
  completedAt: null,
};

const plain = {
  errors: [],
  partyId: null,
  duplicates: [],
  changes: [],
  changedFields: [],
  notes: [],
  outcome: null,
};

const duplicate = {
  ...plain,
  status: 'duplicate',
  duplicates: [{ partyId: id(5), signals: ['name'] }],
};

const rows = {
  rows: [
    { ...plain, row: 2, status: 'add', values: { name: 'Mill Lane Trust', town: 'QUIET-CELL' } },
    {
      ...plain,
      row: 3,
      status: 'change',
      values: { town: 'Eastfield' },
      partyId: id(6),
      changes: [
        { field: 'town', before: 'Northfield', after: 'Eastfield' },
        { field: 'own.region', before: '', after: 'North' },
      ],
      changedFields: ['town', 'own.region'],
      notes: ['identifier_kept'],
    },
    {
      ...plain,
      row: 14,
      status: 'error',
      values: { identifier: 'SECRET-CELL' },
      errors: [{ field: 'identifier', code: 'not_valid' }],
    },
    { ...duplicate, row: 15, values: { name: 'Riverside Club' } },
    { ...duplicate, row: 16, values: { name: 'Riverside Clubs' } },
  ],
  nextCursor: null,
};

const result = {
  created: 3,
  changed: 1,
  linked: 0,
  same: 1,
  movedOn: 0,
  leftOut: 0,
  skippedDuplicates: 1,
  skippedErrors: 1,
};

const names = {
  [`GET /console/crm/organisations/${id(5)}`]: {
    status: 200,
    body: organisationRecord('Riverside Club'),
  },
  [`GET /console/crm/organisations/${id(6)}`]: {
    status: 200,
    body: organisationRecord('Hill Farm Trust'),
  },
};

const jobKey = `GET /console/crm/imports/${JOB}`;

beforeEach(() => {
  forgetNames();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('import', () => {
  it('shows what each row would do and why, and no more of a cell than it needs', async () => {
    stubFetch({
      [jobKey]: { status: 200, body: job },
      [`${jobKey}/rows`]: { status: 200, body: rows },
      ...names,
    });
    open(`/crm/imports/${JOB}`, runner);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Import organisations' }),
    ).toBeTruthy();
    expect(
      await screen.findByText(
        'Row 14, identifier: Correct this value in the file so it is in the expected format.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Checked. Nothing has been saved yet')).toBeTruthy();
    expect(screen.getByText('Mill Lane Trust')).toBeTruthy();
    expect(document.body.textContent).not.toContain('SECRET-CELL');
    expect(document.body.textContent).not.toContain('QUIET-CELL');

    const changed = screen.getByRole('row', { name: /Hill Farm Trust|^3/ });
    expect(changed.textContent).toContain('Town or cityEastfield (now Northfield)');
    expect(changed.textContent).toContain('Region servedNorth (blank now)');
    expect(changed.textContent).toContain('a different number for the same register');
    expect(screen.getByText(/1 row will be left out/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Add 2 organisations and update 1 organisation' }),
    ).toBeTruthy();
  });

  it('reads only the rows of one kind when asked', async () => {
    const sent = stubFetch({
      [jobKey]: { status: 200, body: job },
      [`${jobKey}/rows`]: { status: 200, body: rows },
      [`${jobKey}/rows?status=change`]: {
        status: 200,
        body: { rows: [rows.rows[1]], nextCursor: null },
      },
      ...names,
    });
    const user = userEvent.setup();
    open(`/crm/imports/${JOB}`, runner);
    const shown = await screen.findByRole('combobox', { name: 'Rows to show' });
    expect(within(shown).queryByRole('option', { name: /^Refused \(1\)/ })).toBeTruthy();
    await user.selectOptions(shown, 'Changes (1)');
    await waitFor(() => {
      expect(sent.some(({ key }) => key === `${jobKey}/rows?status=change`)).toBe(true);
    });
    expect(await screen.findByText('1 shown')).toBeTruthy();
  });

  it('takes a choice for all duplicates and for one, behind step-up with one key', async () => {
    let confirms = 0;
    const sent = stubFetch({
      [jobKey]: () => ({
        status: 200,
        body: confirms < 2 ? job : { ...job, state: 'completed', result },
      }),
      [`${jobKey}/rows`]: { status: 200, body: rows },
      ...names,
      [`POST /console/crm/imports/${JOB}/confirmation`]: () => {
        confirms += 1;
        return confirms === 1 ? problem(403, STEP_UP_NEEDED) : { status: 200, body: result };
      },
      'POST /auth/step-up': { status: 200, body: refreshedSession(['crm.imports.run']) },
    });
    const user = userEvent.setup();
    open(`/crm/imports/${JOB}`, runner);

    await user.click(await screen.findByRole('radio', { name: 'Add them as new records' }));
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'What to do with row 16' }),
      'Update the record it looks like',
    );
    await user.click(
      screen.getByRole('button', { name: 'Add 3 organisations and update 2 organisations' }),
    );

    const stepUp = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    await user.type(within(stepUp).getByLabelText('Password'), 'correct horse battery');
    await user.type(within(stepUp).getByLabelText('Code from your authenticator app'), '123456');
    await user.click(within(stepUp).getByRole('button', { name: 'Confirm it is you' }));

    const title = 'Added 3 organisations and updated 1 organisation';
    expect(await screen.findByRole('group', { name: title })).toBe(document.activeElement);
    expect(screen.getByRole('link', { name: 'Open records' })).toBeTruthy();
    const posts = sent.filter(({ key }) => key.endsWith('/confirmation'));
    expect(posts).toHaveLength(2);
    expect(posts[0]?.body).toEqual({ duplicates: 'create', rows: [{ row: 16, choice: 'use' }] });
    expect(posts[0]?.headers['Idempotency-Key']).toBe(posts[1]?.headers['Idempotency-Key']);
  });

  it('marks a value changed by hand, and leaves its row out when asked (#1184)', async () => {
    const [added, change, ...rest] = rows.rows as [unknown, { changes: object[] }, ...unknown[]];
    const [town, region] = change.changes;
    const corrected = {
      ...change,
      changes: [{ ...town, changedHereAt: '2026-11-18T10:00:00.000Z' }, region],
    };
    const sent = stubFetch({
      [jobKey]: { status: 200, body: job },
      [`${jobKey}/rows`]: {
        status: 200,
        body: { rows: [added, corrected, ...rest], nextCursor: null },
      },
      ...names,
      [`POST /console/crm/imports/${JOB}/confirmation`]: { status: 200, body: result },
    });
    const user = userEvent.setup();
    open(`/crm/imports/${JOB}`, runner);
    expect(
      await screen.findByText(/now Northfield, changed by hand on 18 November 2026/),
    ).toBeTruthy();
    expect(screen.getAllByText(/changed by hand/)).toHaveLength(1);

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'What to do with row 3' }),
      'Leave it out',
    );
    await user.click(screen.getByRole('button', { name: 'Add 2 organisations' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key.endsWith('/confirmation'))?.body).toEqual({
        duplicates: 'skip',
        rows: [{ row: 3, choice: 'skip' }],
      });
    });
  });

  it('has nothing to save when every row matches its record', async () => {
    stubFetch({
      [jobKey]: {
        status: 200,
        body: {
          ...job,
          rows: { total: 1, adds: 0, changes: 0, same: 1, duplicates: 0, withErrors: 0 },
        },
      },
      [`${jobKey}/rows`]: { status: 200, body: { rows: [], nextCursor: null } },
    });
    open(`/crm/imports/${JOB}`, runner);
    expect(await screen.findByText(/Nothing in the file would change a record/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Add|Update)/ })).toBeNull();
  });

  it('says why a file could not be used and what to do', async () => {
    stubFetch({
      [jobKey]: { status: 200, body: { ...job, state: 'failed', failure: 'too_large' } },
    });
    open(`/crm/imports/${JOB}`, runner);
    expect(
      await screen.findByText(
        'The file is larger than 5 MB. Split it into smaller files and upload each one.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Add|Update)/ })).toBeNull();
  });

  it('reports progress in words while the file is checked', async () => {
    stubFetch({ [jobKey]: { status: 200, body: { ...job, state: 'checking' } } });
    open(`/crm/imports/${JOB}`, runner);
    const status = await screen.findByText('Checking the file');
    expect(status.getAttribute('role')).toBe('status');
  });

  it('shows the result of a finished import when it is opened again', async () => {
    stubFetch({
      [jobKey]: {
        status: 200,
        body: { ...job, state: 'completed', result: { ...result, movedOn: 1 } },
      },
      [`${jobKey}/rows`]: {
        status: 200,
        body: { rows: [{ ...rows.rows[1], changes: [], outcome: 'changed' }], nextCursor: null },
      },
      ...names,
    });
    open(`/crm/imports/${JOB}`, runner);
    expect(
      await screen.findByText('Added 3 organisations and updated 1 organisation'),
    ).toBeTruthy();
    expect(screen.getByText(/1 row left alone, since someone changed the record/)).toBeTruthy();
    expect(await screen.findByText('Town or city, Region served')).toBeTruthy();
  });

  it('shows the not-found page to a member who may not import, without a request', async () => {
    const sent = stubFetch({});
    open(`/crm/imports/${JOB}`, session([]));
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
    await waitFor(() => {
      expect(sent).toHaveLength(0);
    });
  });
});
