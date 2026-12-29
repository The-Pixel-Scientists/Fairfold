// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, problem, session, stubFetch, stubUploads } from '../harness.test.tsx';

const runner = session(['crm.imports.run']);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const csvFile = (text: string, name = 'people.csv') => new File([text], name, { type: 'text/csv' });

const SOURCE = id(41);
const source = { id: SOURCE, name: 'Old grants database', used: true };

const matching = {
  id: id(42),
  name: 'Old accounts export',
  source: { id: SOURCE, name: source.name },
  kind: 'organisations',
  columns: [
    { field: 'reference', heading: 'Account ref' },
    { field: 'name', heading: 'Account' },
    { field: 'legal_form', heading: 'Kind' },
  ],
  choices: [{ field: 'legal_form', value: 'CIO', means: 'charitable_incorporated_organisation' }],
  dates: 'day_first',
  savedAt: '2026-11-19T10:00:00.000Z',
  savedBy: 'Ada Testfield',
};

const importer = session(['crm.imports.run', 'platform.imports.use']);
const setupKey = 'GET /console/import-setup?kind=organisations';
const uploaded = {
  id: id(43),
  name: 'accounts.csv',
  type: 'text/csv',
  bytes: 100,
  uploadedAt: '2026-11-19T10:00:00.000Z',
};

const started = {
  id: id(30),
  target: 'organisation',
  state: 'queued',
  failure: null,
  source: source.name,
  own: [],
  rows: { total: 0, adds: 0, changes: 0, same: 0, duplicates: 0, withErrors: 0 },
  result: null,
  createdAt: '2026-11-19T10:00:00.000Z',
  completedAt: null,
};

/** What the page needs to start, with whatever setup the test gives. */
const answers = (setup: unknown) => ({
  [setupKey]: { status: 200, body: setup },
  'POST /console/crm/imports': { status: 202, body: started },
  [`GET /console/crm/imports/${started.id}`]: { status: 200, body: started },
});

describe('starting an import', () => {
  it('asks for the file first, and names what is missing', async () => {
    stubFetch({});
    const user = userEvent.setup();
    open('/crm/import', runner);

    await user.click(await screen.findByRole('button', { name: 'Upload and check the file' }));

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText('Choose the CSV file to import.')).toBeTruthy();
  });

  it('guesses each column from the first row, and asks for a required one it could not find', async () => {
    stubFetch({});
    const user = userEvent.setup();
    open('/crm/import', runner);

    await user.click(await screen.findByRole('radio', { name: 'People' }));
    await user.upload(
      screen.getByLabelText('CSV file'),
      csvFile('First name,Telephone\r\nAmara,0100\r\n'),
    );

    const given = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'First name' });
    expect(given.value).toBe('1');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Last name' }).value).toBe('');
    expect(
      screen.getByRole<HTMLSelectElement>('combobox', { name: 'Phone number (optional)' }).value,
    ).toBe('2');
    expect(within(given).getByRole('option', { name: 'Column 2: Telephone' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Upload and check the file' }));
    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText('Choose the column that holds the last name.')).toBeTruthy();
    // A file may hold people with no email address, so its column is not asked for.
    expect(within(summary).queryByText(/email address/)).toBeNull();
  });

  it('says what is wrong with a file that has semicolons between its columns, before any upload', async () => {
    const uploads = stubUploads({ status: 201, body: uploaded });
    stubFetch({});
    const user = userEvent.setup();
    open('/crm/import', runner);

    await user.click(await screen.findByRole('radio', { name: 'People' }));
    await user.upload(
      screen.getByLabelText('CSV file'),
      csvFile('First name;Surname;Email\r\nAda;Mill;ada@example.test\r\n'),
    );
    expect(
      await screen.findByText(/This file uses semicolons between columns, where commas are needed/),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Upload and check the file' }));

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText(/This file uses semicolons between columns/)).toBeTruthy();
    expect(uploads).toHaveLength(0);
  });

  it('names the row of a quotation mark the service would refuse the file for', async () => {
    stubFetch({});
    const user = userEvent.setup();
    open('/crm/import', runner);

    await user.upload(
      await screen.findByLabelText('CSV file'),
      csvFile('Name,Town\r\nImp 5" Pipe Club,Brantmoor\r\n', 'organisations.csv'),
    );
    expect(
      await screen.findByText(/Row 2 has a quotation mark in the middle of a value/),
    ).toBeTruthy();
  });

  it('refuses one column for two fields', async () => {
    stubFetch({});
    const user = userEvent.setup();
    open('/crm/import', runner);

    await user.click(await screen.findByRole('radio', { name: 'People' }));
    await user.upload(screen.getByLabelText('CSV file'), csvFile('First name,Surname,Email\r\n'));
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Last name' }),
      'Column 1: First name',
    );
    await user.click(screen.getByRole('button', { name: 'Upload and check the file' }));

    const summary = await screen.findByRole('alert');
    expect(
      within(summary).getByText(/Column 1 is chosen for the first name and the last name/),
    ).toBeTruthy();
  });

  it('fills the columns from the saved matching that fits, and sends its system and meanings', async () => {
    const uploads = stubUploads({ status: 201, body: uploaded });
    const sent = stubFetch(answers({ sources: [source], matchings: [matching], fields: [] }));
    const user = userEvent.setup();
    open('/crm/import', importer);

    await screen.findByRole('option', { name: 'Old grants database' });
    await user.upload(
      screen.getByLabelText('CSV file'),
      csvFile('Account,Kind,Account ref\r\nMill Trust,CIO,A-1\r\nLane Club,Club,A-2\r\n'),
    );

    const saved = await screen.findByRole<HTMLSelectElement>('combobox', {
      name: 'Match the columns from',
    });
    expect(saved.value).toBe(matching.id);
    expect(
      screen.getByRole<HTMLSelectElement>('combobox', {
        name: 'Which system did the file come from?',
      }).value,
    ).toBe(SOURCE);
    expect(
      screen.getByRole<HTMLSelectElement>('combobox', { name: /^Reference in that system/ }).value,
    ).toBe('3');

    const words = screen.getByRole('group', {
      name: 'What does the file mean by each legal form?',
    });
    expect(within(words).getByRole<HTMLSelectElement>('combobox', { name: 'CIO' }).value).toBe(
      'charitable_incorporated_organisation',
    );
    await user.selectOptions(
      within(words).getByRole('combobox', { name: 'Club' }),
      'Unincorporated group or club',
    );
    // A row that names a record may leave the rest out, so no address is asked for.
    await user.click(screen.getByRole('button', { name: 'Upload and check the file' }));

    await screen.findByRole('heading', { level: 1, name: 'Import organisations' });
    expect(uploads.map(({ url }) => url)).toEqual(['/api/console/crm/import-files']);
    expect(sent.find(({ key }) => key === 'POST /console/crm/imports')?.body).toEqual({
      fileId: uploaded.id,
      target: 'organisation',
      headerRow: true,
      mapping: [
        { column: 1, field: 'name' },
        { column: 2, field: 'legal_form' },
        { column: 3, field: 'reference' },
      ],
      sourceId: SOURCE,
      choices: [
        { field: 'legal_form', value: 'CIO', means: 'charitable_incorporated_organisation' },
        { field: 'legal_form', value: 'Club', means: 'unincorporated_group' },
      ],
      dates: 'day_first',
    });
  });

  it('names a new system and saves the matching before it uploads', async () => {
    stubUploads({ status: 201, body: uploaded });
    const sent = stubFetch({
      ...answers({ sources: [], matchings: [], fields: [] }),
      'POST /console/import-sources': { status: 201, body: { ...source, used: false } },
      'PUT /console/import-matchings': { status: 200, body: matching },
    });
    const user = userEvent.setup();
    open('/crm/import', importer);

    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Which system did the file come from?' }),
      'Name another system',
    );
    await user.type(screen.getByRole('textbox', { name: 'Name of the system' }), source.name);
    await user.upload(
      screen.getByLabelText('CSV file'),
      csvFile('Id,Name,Address,Town,Postcode\r\nA-1,Mill Trust,1 Mill Lane,Northfield,NF1 3QR\r\n'),
    );
    // The file has no legal form, so it is said once for every row.
    const form = await screen.findAllByRole('combobox', { name: /^Legal form/ });
    await user.selectOptions(form[1] as HTMLElement, 'Registered charity');
    await user.click(
      screen.getByRole('checkbox', { name: 'Save this matching for the next file' }),
    );
    await user.type(screen.getByRole('textbox', { name: 'Name of the matching' }), 'Accounts');
    await user.click(screen.getByRole('button', { name: 'Upload and check the file' }));

    await screen.findByRole('heading', { level: 1, name: 'Import organisations' });
    const choices = [{ field: 'legal_form', value: '', means: 'registered_charity' }];
    expect(sent.find(({ key }) => key === 'PUT /console/import-matchings')?.body).toEqual({
      name: 'Accounts',
      kind: 'organisations',
      sourceId: SOURCE,
      columns: [
        { field: 'name', heading: 'Name' },
        { field: 'address_line1', heading: 'Address' },
        { field: 'town', heading: 'Town' },
        { field: 'postcode', heading: 'Postcode' },
        { field: 'reference', heading: 'Id' },
      ],
      choices,
      dates: 'day_first',
    });
    expect(sent.find(({ key }) => key === 'POST /console/crm/imports')?.body).toMatchObject({
      sourceId: SOURCE,
      choices,
    });
    expect(sent.map(({ key }) => key).filter((key) => !key.startsWith('GET'))).toEqual([
      'POST /console/import-sources',
      'PUT /console/import-matchings',
      'POST /console/crm/imports',
    ]);
  });

  it('says when the systems and matchings could not be read, and reads them again', async () => {
    let reads = 0;
    stubFetch({
      [setupKey]: () => {
        reads += 1;
        return reads === 1
          ? problem(503, 'The service is busy.')
          : { status: 200, body: { sources: [source], matchings: [], fields: [] } };
      },
    });
    const user = userEvent.setup();
    open('/crm/import', importer);
    expect(await screen.findByText('The service is busy.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('option', { name: source.name })).toBeTruthy();
    expect(screen.queryByText('The service is busy.')).toBeNull();
  });

  it('offers no system or saved matching to a member who may not use them', async () => {
    const sent = stubFetch({});
    const user = userEvent.setup();
    open('/crm/import', runner);
    await user.upload(await screen.findByLabelText('CSV file'), csvFile('Id,Name\r\nA-1,Mill\r\n'));
    await screen.findByRole('combobox', { name: 'Name' });
    expect(screen.queryByRole('combobox', { name: /Which system/ })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Save this matching/ })).toBeNull();
    expect(screen.queryByRole('combobox', { name: /^Reference/ })).toBeNull();
    expect(sent).toHaveLength(0);
  });
});
