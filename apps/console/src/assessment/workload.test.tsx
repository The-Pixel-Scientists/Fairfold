// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { heading, ids, manager, ok, people, reviewer } from './fixtures.ts';

setUpConsoleTests();

const PATH = '/northfield/review-workload';
const WORKLOAD = 'GET /console/reviewer-workload';

const round = (change: object = {}) => ({
  roundId: ids.round,
  roundTitle: 'Spring 2027',
  programmeTitle: 'Community Fund',
  assigned: 4,
  submitted: 2,
  overdue: 2,
  dueOn: '2026-12-01',
  ...change,
});

const workload = {
  today: '2026-12-15',
  reviewers: [
    {
      reviewer: people.priya,
      assigned: 4,
      submitted: 2,
      open: 2,
      overdue: 2,
      conflicted: 0,
      oldestOverdueDays: 14,
      rounds: [round()],
      compared: 2,
      difference: -18,
    },
    {
      reviewer: people.tom,
      assigned: 3,
      submitted: 3,
      open: 0,
      overdue: 0,
      conflicted: 1,
      oldestOverdueDays: null,
      rounds: [round({ assigned: 3, submitted: 3, overdue: 0, dueOn: null })],
      compared: 3,
      difference: 4,
    },
    {
      reviewer: people.hannah,
      assigned: 1,
      submitted: 0,
      open: 1,
      overdue: 0,
      conflicted: 0,
      oldestOverdueDays: null,
      rounds: [round({ assigned: 1, submitted: 0, overdue: 0 })],
      compared: 0,
      difference: null,
    },
  ],
};

describe('reviewer workload', () => {
  it('counts open and overdue reviews, names who to chase first and how each scores against others', async () => {
    stubApi({ ...manager(), [WORKLOAD]: ok(workload) });
    openConsole(PATH);

    expect(await heading('Reviewer workload')).toBeTruthy();
    const figures = await screen.findByRole('group', { name: 'Reviews across rounds' });
    expect(within(figures).getByText('Past their stage’s review date.')).toBeTruthy();
    expect(screen.getByText(/Next: Priya Shah has 2 overdue in/)).toBeTruthy();
    const table = screen.getByRole('table', {
      name: 'Reviewers, those with overdue reviews first',
    });
    expect(within(table).getByText('2 overdue')).toBeTruthy();
    expect(within(table).getByText('Oldest 14 days late')).toBeTruthy();
    expect(within(table).getByText('Scores lower by 18%')).toBeTruthy();
    expect(within(table).getByText('In line with others')).toBeTruthy();
    expect(within(table).getByText('Nothing to compare yet')).toBeTruthy();
  });

  it('says when scores hidden from the reader are left out of the comparison', async () => {
    stubApi({ ...manager(), [WORKLOAD]: ok({ ...workload, leftOut: 2 }) });
    openConsole(PATH);

    const title = await screen.findByText('Some scores are left out of the comparison');
    expect(title.parentElement?.textContent).toContain('2 applications are hidden from you');
  });

  it('is not there for a reviewer', async () => {
    stubApi(reviewer());
    openConsole(PATH);

    expect(await screen.findByRole('heading', { level: 1, name: /not found/i })).toBeTruthy();
  });
});
