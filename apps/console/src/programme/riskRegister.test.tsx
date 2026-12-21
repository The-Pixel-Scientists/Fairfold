// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risk register's grid of live risks: a cell with risks in it opens the
// register filtered to them, and the same filter sits in the filter bar (#317).

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok } from './fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const row = (n: number, title: string, likelihood: number, impact: number, status = 'open') => ({
  id: uuid(n),
  category: 'financial',
  title,
  owner: null,
  likelihood,
  impact,
  rating: likelihood * impact,
  status,
  reviewOn: null,
  reviewedAt: '2026-12-01T09:00:00.000Z',
  previousRating: null,
  submission: {
    id: uuid(100 + n),
    organisation: { id: uuid(200 + n), name: `Group ${String(n)}` },
    programme: { id: uuid(300), title: 'Neighbourhood Fund' },
    round: { id: uuid(301), title: 'Spring 2026' },
    awarded: true,
  },
});

const register = {
  risks: [
    row(1, 'Match funding not confirmed', 3, 5),
    row(2, 'Roof repairs may delay the move', 3, 4),
    row(3, 'Hall booking falls through', 3, 5, 'managed'),
    row(4, 'Old worry, now closed', 3, 5, 'closed'),
    row(5, 'Volunteer leaves', 1, 3),
  ],
  totals: { open: 3, managed: 1, closed: 1, serious: 2, overdue: 0 },
};

const reads = () => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants'] })),
  'GET /console/risks?status=all': ok(register),
});

describe('the risk register grid', () => {
  it('opens the live risks in a cell, marks the cell, and offers the same filter', async () => {
    stubApi(reads());
    openConsole('/northfield/risks');

    const grid = await screen.findByRole('table', { name: 'Live risks by likelihood and impact' });
    const severe = within(grid).getByRole('link', {
      name: '2 risks with possible likelihood and severe impact',
    });
    expect(within(grid).queryAllByRole('link')).toHaveLength(3);

    await userEvent.click(severe);
    const risks = await screen.findByRole('table', {
      name: 'Risks across every application and grant',
    });
    const titles = within(risks)
      .getAllByRole('row')
      .slice(1)
      .map((tr) => tr.textContent);
    expect(titles).toHaveLength(2);
    expect(titles.join(' ')).toContain('Match funding not confirmed');
    expect(titles.join(' ')).toContain('Hall booking falls through');
    expect(titles.join(' ')).not.toContain('Old worry');

    const place = screen.getByRole<HTMLSelectElement>('combobox', {
      name: 'Likelihood and impact',
    });
    expect(place.value).toBe('3-5');
    expect(
      within(place)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Anywhere on the grid',
      'Possible, severe (2)',
      'Possible, major (1)',
      'Rare, significant (1)',
    ]);
    expect(
      within(grid)
        .getByRole('link', {
          name: '2 risks with possible likelihood and severe impact, shown below',
        })
        .getAttribute('aria-current'),
    ).toBe('true');

    await userEvent.selectOptions(place, '1-3');
    expect(
      within(screen.getByRole('table', { name: 'Risks across every application and grant' }))
        .getAllByRole('row')
        .slice(1),
    ).toHaveLength(1);
  });
});
