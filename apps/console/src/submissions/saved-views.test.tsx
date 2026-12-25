// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { heading, ids, listReads, ok, summary } from './fixtures.ts';

setUpConsoleTests();

const ME = consoleSession().activeMembership?.id ?? '';
const SOMEBODY = '00000000-0000-4000-8000-000000009001';
const MINE = '00000000-0000-4000-8000-000000009101';
const THEIRS = '00000000-0000-4000-8000-000000009102';
const LABEL = '00000000-0000-4000-8000-000000009103';

const view = (id: string, name: string, membershipId: string, filter: object) => ({
  id,
  name,
  filter,
  sort: { by: 'submittedAt', direction: 'desc' },
  columns: [{ kind: 'column', id: 'organisation' }],
  createdBy: { membershipId, name: 'Ada Reed' },
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
});

// A label filter, saved through the API, is one the list cannot show.
const mine = view(MINE, 'Withdrawn ones', ME, { status: 'withdrawn', labelId: LABEL });
const theirs = view(THEIRS, 'Late ones', SOMEBODY, { late: true });

const list = 'GET /console/saved-views';
const change = `PUT /console/saved-views/${MINE}`;
const remove = `DELETE /console/saved-views/${THEIRS}`;

async function open(permissions: readonly string[], more: Parameters<typeof stubApi>[0] = {}) {
  const sent = stubApi({
    ...listReads([summary(1)]),
    'GET /auth/session': ok({ ...consoleSession(), permissions: [...permissions] }),
    [list]: ok({ views: [mine, theirs] }),
    ...more,
  });
  openConsole('/northfield/submissions');
  await heading('Submissions');
  await screen.findByRole('option', { name: 'Withdrawn ones' });
  return sent;
}

const choose = (name: string) =>
  userEvent.selectOptions(screen.getByRole('combobox', { name: 'View' }), name);

describe('changing and deleting a saved view', () => {
  it('lets whoever saved a view rename it, and leaves its filters alone', async () => {
    const user = userEvent.setup();
    const sent = await open(['grants.applications.read'], {
      [change]: (body) => ok({ ...mine, ...(body as object) }),
    });
    expect(screen.queryByRole('button', { name: 'Change this view' })).toBeNull();

    await choose('Withdrawn ones');
    await user.click(await screen.findByRole('button', { name: 'Change this view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change view' });
    const name = within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Name' });
    expect(name.value).toBe('Withdrawn ones');
    await user.clear(name);
    await user.type(name, 'Withdrawn this year');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('View changed.')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Withdrawn this year' })).toBeTruthy();
    expect(sent.find(({ key }) => key === change)?.body).toEqual({
      name: 'Withdrawn this year',
      filter: mine.filter,
      sort: mine.sort,
      columns: mine.columns,
    });
  });

  it('gives the view the filters the list shows now, and keeps one the list cannot show', async () => {
    const user = userEvent.setup();
    const sent = await open(['grants.applications.read'], {
      [change]: (body) => ok({ ...mine, ...(body as object) }),
    });
    await choose('Withdrawn ones');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Round' }),
      screen.getByRole('option', { name: /Autumn 2026/ }),
    );
    await user.click(await screen.findByRole('button', { name: 'Change this view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change view' });
    await user.click(
      within(dialog).getByRole('checkbox', {
        name: 'Use the filters and the order the list shows now',
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await screen.findByText('View changed.');
    expect(sent.find(({ key }) => key === change)?.body).toMatchObject({
      name: 'Withdrawn ones',
      filter: { status: 'withdrawn', roundId: ids.round, labelId: LABEL },
    });
  });

  it("lets someone who manages programmes delete another member's view, not change it", async () => {
    const user = userEvent.setup();
    const sent = await open(['grants.applications.read', 'grants.programmes.manage'], {
      [remove]: { status: 204 },
    });
    await choose('Late ones');
    await user.click(await screen.findByRole('button', { name: 'Delete this view' }));
    expect(screen.queryByRole('button', { name: 'Change this view' })).toBeNull();
    const dialog = await screen.findByRole('dialog', { name: 'Delete view' });
    expect(dialog.textContent).toContain('"Late ones" goes for everyone at your organisation.');
    await user.click(within(dialog).getByRole('button', { name: 'Delete view' }));

    expect(await screen.findByText('View deleted.')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('option', { name: 'Late ones' })).toBeNull();
    });
    expect(sent.map(({ key }) => key)).toContain(remove);
  });

  it("offers neither on another member's view to someone who only reads applications", async () => {
    await open(['grants.applications.read']);
    await choose('Late ones');
    await waitFor(() => {
      expect(window.location.search).toContain('late=true');
    });
    expect(screen.queryByRole('button', { name: 'Change this view' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete this view' })).toBeNull();
  });
});
