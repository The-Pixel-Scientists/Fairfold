// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../../testing/api.ts';
import type { Reply } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, administrator, heading, ok } from './testing.ts';

setUpConsoleTests();

const CURRENCIES = '/console/settings/currencies';
const RATES = '/console/exchange-rates';

async function openCurrencies(handlers: Record<string, Reply | ((body: unknown) => Reply)>) {
  const session = administrator();
  const sent = stubApi({
    [SESSION]: ok({ ...session, permissions: [...session.permissions, 'platform.rates.manage'] }),
    [`GET ${CURRENCIES}`]: ok({ base: 'GBP', awardCurrencies: ['GBP'], baseFixed: false }),
    ...handlers,
  });
  openConsole('/northfield/settings/currencies');
  await heading('Currencies');
  return sent;
}

describe('the currencies page', () => {
  it('asks for the rate of a currency as soon as it is added (#1161)', async () => {
    const user = userEvent.setup();
    let awards: string[] = [];
    await openCurrencies({
      [`PUT ${CURRENCIES}`]: (body) => {
        awards = (body as { awardCurrencies: string[] }).awardCurrencies;
        return ok({ base: 'GBP', awardCurrencies: awards, baseFixed: false });
      },
      [`GET ${RATES}`]: () =>
        ok({
          base: 'GBP',
          current: awards
            .filter((code) => code !== 'GBP')
            .map((currency) => ({ currency, rate: null })),
          history: [],
        }),
    });
    expect(await screen.findByText(/You award only in GBP/)).toBeTruthy();

    await user.selectOptions(await screen.findByLabelText('Add a currency'), 'EUR');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: 'Save currencies' }));

    expect(await screen.findByText('No rate yet: payments in it cannot be sent')).toBeTruthy();
    expect(screen.queryByText(/You award only in GBP/)).toBeNull();
    expect(screen.getByText('Currencies saved.')).toBeTruthy();
  });

  it('says beside each field what is wrong with a rate (#1161)', async () => {
    const user = userEvent.setup();
    await openCurrencies({
      [`GET ${RATES}`]: ok({
        base: 'GBP',
        current: [{ currency: 'EUR', rate: null }],
        history: [],
      }),
    });
    const rates = within(await screen.findByRole('region', { name: 'Exchange rates' }));
    await user.click(await rates.findByRole('button', { name: 'Record rate' }));

    expect(await rates.findByText(/Enter the rate as a number above 0/)).toBeTruthy();
    expect(rates.getByText('Enter a valid date.')).toBeTruthy();
    expect(rates.getByLabelText('GBP for one EUR').getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByText(/Fix the fields listed/)).toBeNull();
  });
});
