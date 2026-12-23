// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { administrator, heading, ok, SESSION } from '../settings/testing.ts';

setUpConsoleTests();

const LIST = 'GET /console/imports';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const source = { id: id(1), name: 'Old grants database', used: true };
const spare = { id: id(2), name: 'Events tool', used: false };

const matching = {
  id: id(3),
  name: 'Accounts export',
  source: { id: source.id, name: source.name },
  kind: 'organisations',
  columns: [
    { field: 'name', heading: 'Account' },
    { field: 'reference', heading: 'Account ref' },
  ],
  choices: [],
  dates: 'day_first',
  savedAt: '2026-11-19T10:00:00.000Z',
  savedBy: 'Ada Testfield',
};

const past = {
  id: id(4),
  kind: 'organisations',
  title: null,
  source: source.name,
  stage: 'done',
  startedAt: '2026-11-19T10:00:00.000Z',
  startedBy: 'Ada Testfield',
  rows: 1200,
  added: 1100,
  changed: 60,
  refused: 40,
};

const list = {
  kinds: ['organisations', 'people'],
  imports: [
    past,
    { ...past, id: id(5), kind: 'payments', title: 'Payments to 2020', source: null },
  ],
  nextCursor: 'next-page',
  sources: [spare, source],
  matchings: [matching],
};

async function openImports(handlers: Parameters<typeof stubApi>[0]) {
  const sent = stubApi({ [SESSION]: ok(administrator()), ...handlers });
  openConsole('/northfield/imports');
  await heading('Bring data in');
  return sent;
}

describe('the page that brings data in', () => {
  it('starts each kind of file, and lists what every import did', async () => {
    const user = userEvent.setup();
    await openImports({
      [LIST]: ok(list),
      [`${LIST}?cursor=next-page`]: ok({
        ...list,
        imports: [{ ...past, id: id(6), title: 'The first of all' }],
        nextCursor: null,
      }),
    });
    const start = await screen.findByRole('link', { name: 'People' });
    expect(start.getAttribute('href')).toBe('/northfield/crm/import?kind=people');

    const done = screen.getByRole('row', { name: /^Organisations.*by Ada Testfield/ });
    expect(within(done).getByRole('link').getAttribute('href')).toBe(
      `/northfield/crm/imports/${past.id}`,
    );
    expect(done.textContent).toContain('1,200');
    // An import of a kind this member may not bring in is listed, with nothing to open.
    const payments = screen.getByRole('row', { name: /^Payments to 2020/ });
    expect(within(payments).queryByRole('link')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show more imports' }));
    expect(await screen.findByRole('link', { name: 'The first of all' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show more imports' })).toBeNull();
  });

  it('names, renames and removes a system, and keeps one that is in use', async () => {
    const user = userEvent.setup();
    const sent = await openImports({
      [LIST]: ok(list),
      'POST /console/import-sources': {
        status: 201,
        body: { id: id(7), name: 'Accounts package', used: false },
      },
      [`PUT /console/import-sources/${source.id}`]: ok({ ...source, name: 'Grants 2010' }),
      [`DELETE /console/import-sources/${spare.id}`]: { status: 204 },
    });
    await screen.findByRole('button', { name: 'Remove Events tool' });
    expect(screen.queryByRole('button', { name: 'Remove Old grants database' })).toBeNull();

    await user.type(
      screen.getByRole('textbox', { name: 'Name of the system' }),
      'Accounts package',
    );
    await user.click(screen.getByRole('button', { name: 'Add system' }));
    expect(await screen.findByText('Accounts package added.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Rename Old grants database' }));
    const name = screen.getByRole('textbox', { name: 'New name for Old grants database' });
    expect(document.activeElement).toBe(name);
    await user.clear(name);
    await user.type(name, 'Grants 2010');
    await user.click(screen.getByRole('button', { name: 'Save the name' }));
    expect(await screen.findByText('Renamed to Grants 2010.')).toBeTruthy();
    // The matching that names it says so too.
    const saved = screen.getByRole('row', { name: /^Accounts export/ });
    expect(saved.textContent).toContain('Grants 2010');

    await user.click(screen.getByRole('button', { name: 'Remove Events tool' }));
    expect(await screen.findByText('Events tool removed.')).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith('POST'))[0]?.body).toEqual({
      name: 'Accounts package',
    });
  });

  it('removes a saved matching, or says why it could not', async () => {
    const user = userEvent.setup();
    let tries = 0;
    await openImports({
      [LIST]: ok(list),
      [`DELETE /console/import-matchings/${matching.id}`]: () => {
        tries += 1;
        return tries === 1 ? problem(404, 'Not found.') : { status: 204 };
      },
    });
    const remove = await screen.findByRole('button', { name: 'Remove Accounts export' });
    expect(screen.getByText('Account, Account ref')).toBeTruthy();
    await user.click(remove);
    expect((await screen.findByRole('alert')).textContent).toBe('Not found.');
    await user.click(remove);
    expect(await screen.findByText('Accounts export removed.')).toBeTruthy();
    expect(screen.getByText('No matching is saved yet.')).toBeTruthy();
  });

  it('says what to ask for when no kind of file is open to the member', async () => {
    await openImports({
      [LIST]: ok({ kinds: [], imports: [], nextCursor: null, sources: [], matchings: [] }),
    });
    expect(await screen.findByText(/Your roles do not let you bring in any kind/)).toBeTruthy();
    expect(screen.getByText('Nothing has been brought in yet.')).toBeTruthy();
  });

  it('asks for nothing for a member who may not use it', async () => {
    const sent = stubApi({ [SESSION]: ok(consoleSession({ roles: ['analyst'] })) });
    openConsole('/northfield/imports');
    expect(await screen.findByText('You cannot bring data in')).toBeTruthy();
    expect(sent.some(({ key }) => key === LIST)).toBe(false);
  });
});
