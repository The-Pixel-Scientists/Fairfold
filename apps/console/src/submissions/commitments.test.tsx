// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, screen, within } from '@testing-library/react';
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
  paidMinor = 0,
) => ({
  month: name,
  liabilityMinor,
  contingentMinor,
  payments,
  paidMinor,
});

const schedule = {
  currency: 'GBP',
  months: [month('2027-04', 600_000, 0, 1, 250_000), month('2027-05', 0, 400_000, 1)],
  later: { liabilityMinor: 100_000, contingentMinor: 0, payments: 1 },
  missingRates: [],
  thisMonth: '2027-04',
  carriedForward: {
    yearEnd: '2028-03-31',
    liabilityMinor: 100_000,
    contingentMinor: 0,
    payments: 1,
  },
};

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('the commitment schedule', () => {
  it('lists the payments not yet made by month, liabilities and contingent apart', async () => {
    stubApi({
      ...manager(),
      'GET /console/commitments': ok(schedule),
      'GET /console/programmes': ok({ programmes: [] }),
    });
    openConsole('/northfield/commitments');

    const table = await screen.findByRole('table', { name: 'Commitments by month' });
    expect(
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['April 2027£2,500£6,000£0£6,0001Show', 'May 2027£0£0£4,000£4,0001Show']);
    expect(screen.getByRole('group', { name: 'Payments not yet made' }).textContent).toContain(
      'Liabilities£7,000',
    );
    expect(screen.getByRole('link', { name: 'Commitments' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Payments not yet made' }).textContent).toContain(
      'Carried past 31 March 2028£1,000',
    );
  });

  it('opens a month into the grants and instalments behind it', async () => {
    stubApi({
      ...manager(),
      'GET /console/commitments': ok(schedule),
      'GET /console/programmes': ok({ programmes: [] }),
      'GET /console/commitments/month?month=2027-05&from=2027-04': ok({
        currency: 'GBP',
        month: '2027-05',
        instalments: [
          {
            id: id(1),
            submissionId: id(2),
            organisation: { id: id(3), name: 'Larkspur Community Hall' },
            programme: { id: id(4), name: 'Community Fund' },
            round: { id: id(5), name: 'Spring 2027' },
            dueOn: '2027-05-01',
            amountMinor: 400_000,
            basis: 'contingent',
            condition: 'Year one report accepted',
            state: 'scheduled',
            paidOn: null,
          },
        ],
      }),
    });
    openConsole('/northfield/commitments');

    fireEvent.click(
      await screen.findByRole('button', { name: 'Show the payments in May 2027: £4,000' }),
    );
    const table = await screen.findByRole('table', { name: 'Instalments in May 2027' });
    expect(within(table).getByRole('link', { name: 'Larkspur Community Hall' })).toBeTruthy();
    expect(table.textContent).toContain('Year one report accepted');
    expect(table.textContent).toContain('Scheduled');
  });

  it('says how payments come to count when nothing is committed yet', async () => {
    stubApi({
      ...manager(),
      'GET /console/commitments': ok({
        currency: 'GBP',
        months: [month('2027-04', 0, 0, 0), month('2027-05', 0, 0, 0)],
        later: { liabilityMinor: 0, contingentMinor: 0, payments: 0 },
        missingRates: [],
        thisMonth: '2027-04',
        carriedForward: {
          yearEnd: '2028-03-31',
          liabilityMinor: 0,
          contingentMinor: 0,
          payments: 0,
        },
      }),
      'GET /console/programmes': ok({ programmes: [] }),
    });
    openConsole('/northfield/commitments');

    expect(await screen.findByRole('heading', { name: 'Nothing is committed yet' })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
