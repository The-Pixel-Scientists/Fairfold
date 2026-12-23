// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';

setUpConsoleTests();
Element.prototype.scrollIntoView = () => undefined;

const SEARCH = 'POST /console/search';
const id = '3f6c1a52-8d0e-4b7a-9c21-5e4d3b2a1f00';
const session = (options = {}) => ({
  'GET /auth/session': { status: 200, body: consoleSession(options) },
});
const award = '5b8e3c74-0f2a-4d9c-be43-7a6f5d4c3b22';
const staff = {
  audience: 'staff',
  groups: [
    {
      module: 'party',
      results: [
        { kind: 'party.organisation', id, label: 'Northfield Community Trust' },
        { kind: 'party.person', id, label: 'Ada Garden' },
      ],
      more: false,
    },
    {
      module: 'grants',
      results: [
        { kind: 'grants.application', id, label: 'Community garden, Spring', detail: 'Intake' },
        { kind: 'grants.award', id: award, label: 'Community garden, Autumn', detail: 'Live' },
      ],
      more: false,
    },
  ],
};
const box = () => screen.findByRole('combobox', { name: 'Search' });

describe('the search box', () => {
  it('is there for a member who may search and absent for anyone else', async () => {
    stubApi(session({ roles: [] }));
    openConsole('/northfield/');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('sends the term in the body, groups what comes back by kind and says where each stands', async () => {
    const sent = stubApi({ ...session(), [SEARCH]: { status: 200, body: staff } });
    openConsole('/northfield/');
    await userEvent.type(await box(), '  garden  ');

    const submissions = await screen.findByRole('group', { name: 'Submissions' });
    expect(within(submissions).getByRole('option').textContent).toBe(
      'Community garden, SpringIntake',
    );
    expect(
      within(screen.getByRole('group', { name: 'Grants' })).getByRole('option').textContent,
    ).toBe('Community garden, AutumnLive');
    // The CRM is off here, so nothing opens an organisation or a person.
    expect(screen.queryByText('Northfield Community Trust')).toBeNull();
    expect(screen.getAllByRole('option').at(-1)?.textContent).toBe('See all results');
    await waitFor(() => {
      expect(screen.getAllByRole('status').map((node) => node.textContent)).toContain('2 results');
    });
    expect(sent.filter(({ key }) => key === SEARCH)).toEqual([
      { key: SEARCH, body: { term: 'garden' } },
    ]);
  });

  it('shows the first three of a kind, so that the other kinds stay in sight', async () => {
    const results = Array.from({ length: 6 }, (_, n) => ({
      kind: 'grants.application',
      id: `00000000-0000-4000-8000-00000000000${String(n)}`,
      label: `Garden ${String(n + 1)}`,
      detail: 'Intake',
    }));
    const grants = { module: 'grants', results, more: false };
    stubApi({
      ...session(),
      [SEARCH]: { status: 200, body: { audience: 'staff', groups: [grants] } },
    });
    openConsole('/northfield/');
    await userEvent.type(await box(), 'garden');
    expect(
      within(await screen.findByRole('group', { name: 'Submissions' })).getAllByRole('option'),
    ).toHaveLength(3);
    await waitFor(() => {
      expect(screen.getAllByRole('status').map((node) => node.textContent)).toContain('6 results');
    });
  });

  it('opens organisations and people for a member who may read their records', async () => {
    stubApi({
      ...session({ modules: ['grants', 'crm'] }),
      [SEARCH]: {
        status: 200,
        body: { ...staff, groups: staff.groups.map((group) => ({ ...group, more: true })) },
      },
    });
    openConsole('/northfield/');
    await userEvent.type(await box(), 'garden');

    await screen.findByRole('group', { name: 'Organisations' });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Northfield Community Trust',
      'Ada Garden',
      'Community garden, SpringIntake',
      'Community garden, AutumnLive',
      'See all results',
    ]);
    expect(screen.getByRole('group', { name: 'People' }).textContent).toContain('Ada Garden');
    await waitFor(() => {
      expect(screen.getAllByRole('status').map((node) => node.textContent)).toContain(
        'More than 4 results',
      );
    });
  });

  it('opens the highlighted result by its id and keeps the term out of every store', async () => {
    stubApi({ ...session(), [SEARCH]: { status: 200, body: staff } });
    openConsole('/northfield/');
    await userEvent.type(await box(), 'garden');
    await screen.findAllByRole('option');
    await userEvent.keyboard('{ArrowDown}{Enter}');

    await waitFor(() => {
      expect(window.location.pathname).toBe(`/northfield/submissions/${id}`);
    });
    expect(window.location.search).toBe('');
    expect(JSON.stringify(window.history.state)).not.toContain('garden');
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain('garden');
    expect(((await box()) as HTMLInputElement).value).toBe('');
  });

  it('lists everything on a page of its own on Enter, with the term nowhere but in memory', async () => {
    const sent = stubApi({ ...session(), [SEARCH]: { status: 200, body: staff } });
    openConsole('/northfield/');
    await userEvent.type(await box(), 'garden{Enter}');

    await screen.findByRole('heading', { level: 1, name: 'Search' });
    expect(window.location.pathname).toBe('/northfield/search');
    expect(window.location.search + window.location.hash).toBe('');
    expect(JSON.stringify(window.history.state)).not.toContain('garden');
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(document.title).not.toContain('garden');

    const grants = await screen.findByRole('region', { name: 'Grants' });
    const link = within(grants).getByRole('link', { name: 'Community garden, Autumn' });
    expect(link.getAttribute('href')).toBe(`/northfield/grants/${award}`);
    expect(within(grants).getByText('Live')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Search for' })).toHaveProperty('value', 'garden');
    expect(sent.filter(({ key }) => key === SEARCH).at(-1)?.body).toEqual({
      term: 'garden',
      limit: 50,
    });
  });

  it('opens the same page from the last thing in the list', async () => {
    stubApi({ ...session(), [SEARCH]: { status: 200, body: staff } });
    openConsole('/northfield/');
    await userEvent.type(await box(), 'garden');
    await userEvent.click(await screen.findByRole('option', { name: 'See all results' }));
    await screen.findByRole('region', { name: 'Submissions' });
    expect(window.location.pathname).toBe('/northfield/search');
  });

  it('asks for two characters without sending anything', async () => {
    const sent = stubApi(session());
    openConsole('/northfield/');
    await userEvent.type(await box(), 'g');
    await screen.findByText('Enter at least 2 characters');
    await userEvent.keyboard('{Enter}');
    expect(window.location.pathname).toBe('/northfield/');
    expect(sent.filter(({ key }) => key === SEARCH)).toEqual([]);
  });

  it('says how long to wait after a 429, and that a failed search did not run', async () => {
    stubApi({
      ...session(),
      [SEARCH]: { ...problem(429, 'Slow down.'), headers: { 'retry-after': '7' } },
    });
    openConsole('/northfield/');
    await userEvent.type(await box(), 'garden');
    await screen.findByText('Too many searches. Try again in 7 seconds');
  });

  it('says the search did not run for any other failure, without the term', async () => {
    stubApi({ ...session(), [SEARCH]: problem(500, 'Broken.') });
    openConsole('/northfield/');
    await userEvent.type(await box(), 'garden');
    const message = await screen.findByText('The search did not run. Try again');
    expect(message.textContent).not.toContain('garden');
  });

  it('says there were no results', async () => {
    stubApi({ ...session(), [SEARCH]: { status: 200, body: { audience: 'staff', groups: [] } } });
    openConsole('/northfield/');
    await userEvent.type(await box(), 'garden');
    await screen.findByText('No results for that search');
  });

  it('takes focus on the shortcut, and not while a dialog is open', async () => {
    stubApi(session());
    openConsole('/northfield/');
    const input = await box();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(input);

    (input as HTMLInputElement).blur();
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(document.activeElement).not.toBe(input);
    dialog.remove();
  });
});
