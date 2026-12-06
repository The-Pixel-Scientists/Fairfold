// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { open, session, stubFetch } from '../harness.test.tsx';

const runner = session(['crm.imports.run']);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const csvFile = (text: string, name = 'people.csv') => new File([text], name, { type: 'text/csv' });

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
      csvFile('First name,Surname,Telephone\r\nAmara,Testfield,0100\r\n'),
    );

    const given = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'First name' });
    expect(given.value).toBe('1');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Last name' }).value).toBe('2');
    expect(
      screen.getByRole<HTMLSelectElement>('combobox', { name: 'Phone number (optional)' }).value,
    ).toBe('3');
    expect(within(given).getByRole('option', { name: 'Column 2: Surname' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Upload and check the file' }));
    const summary = await screen.findByRole('alert');
    expect(
      within(summary).getByText('Choose the column that holds the email address.'),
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
});
