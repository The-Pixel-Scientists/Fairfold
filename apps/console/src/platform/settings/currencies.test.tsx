// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stale, stubApi } from '../../testing/api.ts';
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

  it('gives somebody who only records rates the rates, and nothing else to change (#1189)', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [SESSION]: ok(consoleSession({ roles: ['payments_preparer'] })),
      [`GET ${RATES}`]: ok({
        base: 'GBP',
        current: [{ currency: 'EUR', rate: null }],
        history: [],
      }),
    });
    openConsole('/northfield/settings/currencies');
    await heading('Currencies');

    expect(await screen.findByRole('button', { name: 'Record rate' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Currencies you award in' })).toBeNull();
    expect(sent.map(({ key }) => key)).not.toContain(`GET ${CURRENCIES}`);
    const settings = screen.getByRole('navigation', { name: 'Settings' });
    expect(
      within(settings)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Currencies']);

    const link = within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
      name: 'Settings',
    });
    await user.click(link);
    await heading('Currencies');
  });

  it('offers the other settings pages to nobody who only records rates', async () => {
    stubApi({ [SESSION]: ok(consoleSession({ roles: ['payments_preparer'] })) });
    openConsole('/northfield/settings/wording');
    expect(await screen.findByText('You cannot change these settings')).toBeTruthy();
  });

  it('keeps a currency a colleague has added since the page was opened', async () => {
    const user = userEvent.setup();
    const at = (time: string, awardCurrencies: string[]) =>
      ok({
        base: 'GBP',
        awardCurrencies,
        baseFixed: false,
        updatedAt: `2027-01-04T${time}:00.000Z`,
      });
    let reads = 0;
    let saves = 0;
    const sent = await openCurrencies({
      [`GET ${CURRENCIES}`]: () =>
        reads++ === 0 ? at('09:00', ['GBP']) : at('09:05', ['GBP', 'USD']),
      [`PUT ${CURRENCIES}`]: (body) =>
        saves++ === 0
          ? stale
          : at('09:06', (body as { awardCurrencies: string[] }).awardCurrencies),
      [`GET ${RATES}`]: ok({ base: 'GBP', current: [], history: [] }),
    });

    await user.selectOptions(await screen.findByLabelText('Add a currency'), 'EUR');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: 'Save currencies' }));

    expect(await screen.findByText('Currencies saved.')).toBeTruthy();
    expect(
      (
        sent.filter(({ key }) => key === `PUT ${CURRENCIES}`).at(-1)?.body as {
          awardCurrencies: string[];
        }
      ).awardCurrencies.toSorted(),
    ).toEqual(['EUR', 'GBP', 'USD']);
    expect(screen.getByRole('button', { name: 'Remove USD' })).toBeTruthy();
  });
});
