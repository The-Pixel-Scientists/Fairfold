// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { SESSION, ok } from '../programme/fixtures.ts';
import type * as homeModule from './home.ts';
import { HOME_TASKS, tasksShownFirst } from './home.ts';
import type { Home, Task, TaskTone } from './home.ts';

const task = (n: number, tone: TaskTone): Task => ({
  key: `task_${String(n)}`,
  tone,
  count: n,
  one: 'thing to do',
  other: `things to do, kind ${String(n)}`,
  detail: 'Somebody is waiting.',
  to: `/tasks?kind=${String(n)}`,
  action: `Open kind ${String(n)}`,
});

/** So many tasks, the first `late` of them late, as the home orders them. */
const tasksOf = (count: number, late = 2): Task[] =>
  Array.from({ length: count }, (_, index) => task(index + 2, index < late ? 'danger' : 'warning'));

const waiting = vi.hoisted(() => ({ tasks: [] as unknown[] }));

vi.mock('./home.ts', async (original) => ({
  ...(await original<typeof homeModule>()),
  loadHome: (): Promise<Home> =>
    Promise.resolve({
      tasks: waiting.tasks as Task[],
      unread: [],
      mayWait: false,
      grants: null,
      currency: 'GBP',
      years: null,
      mine: null,
      figures: [],
      dashboards: null,
      reports: null,
    }),
}));

setUpConsoleTests();

beforeEach(() => {
  window.sessionStorage.clear();
});

describe('a long list of what is waiting', () => {
  it('shows a short list whole, and never hides only a row or two', () => {
    expect(tasksShownFirst(tasksOf(3))).toBe(3);
    expect(tasksShownFirst(tasksOf(HOME_TASKS + 2))).toBe(HOME_TASKS + 2);
    expect(tasksShownFirst(tasksOf(HOME_TASKS + 3))).toBe(HOME_TASKS);
    expect(tasksShownFirst(tasksOf(37))).toBe(HOME_TASKS);
  });

  it('always shows everything that is late or over a limit', () => {
    expect(tasksShownFirst(tasksOf(30, 12))).toBe(12);
    // Twelve late and one more: the one more shows too.
    expect(tasksShownFirst(tasksOf(13, 12))).toBe(13);
  });

  it('starts with the most urgent, says how many there are, and shows the rest on request', async () => {
    waiting.tasks = tasksOf(20);
    stubApi({ [SESSION]: ok(consoleSession()) });
    openConsole('/northfield/');

    const section = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    expect(section.getAllByRole('listitem')).toHaveLength(HOME_TASKS);
    expect(section.getByText('The 8 most urgent of 20.')).toBeTruthy();
    const all = section.getByRole('button', { name: 'Show all 20' });
    expect(all.getAttribute('aria-expanded')).toBe('false');

    await userEvent.click(all);
    const rows = section.getAllByRole('listitem');
    expect(rows).toHaveLength(20);
    // The order did not change: the rows that were there are still first.
    expect(rows[0]?.textContent).toContain('2 things to do, kind 2');
    expect(rows[HOME_TASKS]?.textContent).toContain('10 things to do, kind 10');
    expect(section.getByText('All 20, most urgent first.')).toBeTruthy();
    // Focus goes to the first row that appeared, which is above the button.
    await waitFor(() => {
      expect(document.activeElement).toBe(section.getByRole('link', { name: /^Open kind 10: / }));
    });

    const fewer = section.getByRole('button', { name: 'Show the 8 most urgent only' });
    expect(fewer.getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(fewer);
    expect(section.getAllByRole('listitem')).toHaveLength(HOME_TASKS);
  });

  it('is still whole when the member comes back to the page', async () => {
    waiting.tasks = tasksOf(20);
    stubApi({ [SESSION]: ok(consoleSession()) });
    window.sessionStorage.setItem('home.tasks.all', 'yes');
    openConsole('/northfield/');

    const section = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    expect(section.getAllByRole('listitem')).toHaveLength(20);
  });

  it('has no button when the list is short', async () => {
    waiting.tasks = tasksOf(4);
    stubApi({ [SESSION]: ok(consoleSession()) });
    openConsole('/northfield/');

    const section = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    expect(section.getAllByRole('listitem')).toHaveLength(4);
    expect(section.queryByRole('button')).toBeNull();
  });
});
