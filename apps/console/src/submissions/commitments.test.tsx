// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { manager, ok } from './fixtures.ts';

setUpConsoleTests();

const month = (
  name: string,
  liabilityMinor: number,
  contingentMinor: number,
  payments: number,
) => ({
  month: name,
  liabilityMinor,
  contingentMinor,
  payments,
});

describe('the commitment schedule', () => {
  it('lists the payments not yet made by month, liabilities and contingent apart', async () => {
    stubApi({
      ...manager(),
      'GET /console/commitments': ok({
        currency: 'GBP',
        months: [month('2027-04', 600_000, 0, 1), month('2027-05', 0, 400_000, 1)],
        later: { liabilityMinor: 100_000, contingentMinor: 0, payments: 1 },
        missingRates: [],
      }),
    });
    openConsole('/northfield/commitments');

    const table = await screen.findByRole('table', { name: 'Commitments by month' });
    expect(
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['April 2027£6,000£0£6,0001', 'May 2027£0£4,000£4,0001']);
    expect(screen.getByRole('group', { name: 'Payments not yet made' }).textContent).toContain(
      'Liabilities£7,000',
    );
    expect(screen.getByRole('link', { name: 'Commitments' })).toBeTruthy();
  });

  it('says how payments come to count when nothing is committed yet', async () => {
    stubApi({
      ...manager(),
      'GET /console/commitments': ok({
        currency: 'GBP',
        months: [month('2027-04', 0, 0, 0), month('2027-05', 0, 0, 0)],
        later: { liabilityMinor: 0, contingentMinor: 0, payments: 0 },
        missingRates: [],
      }),
    });
    openConsole('/northfield/commitments');

    expect(await screen.findByRole('heading', { name: 'Nothing is committed yet' })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
