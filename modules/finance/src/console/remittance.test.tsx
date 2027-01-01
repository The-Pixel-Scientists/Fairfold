// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, PAYEE, run, RUN, session, stubFetch } from './harness.test.tsx';
import { advicesOf, remittanceCsv } from './RemittancePage.tsx';

const reader = session([]);
const OTHER = id(2);

const item = (n: number, change: object = {}) => ({
  requestId: id(n),
  payeePartyId: PAYEE,
  payeeName: 'Riverside Trust',
  accountLast4: '5678',
  amountMinor: 250_000,
  dueOn: '2027-02-26',
  reference: `FF00000000${String(n).padStart(2, '0')}`,
  newAccount: false,
  sameDetailsElsewhere: false,
  cameBack: null,
  payeeNameNow: null,
  changeWaiting: false,
  earlierFile: null,
  paysAgain: null,
  offerWithdrawn: false,
  sanctions: null,
  source: { module: 'grants', kind: 'award_payment', id: id(100 + n) },
  ...change,
});

const items = [
  item(11, { dueOn: '2027-03-01', amountMinor: 100_000 }),
  item(12, {
    payeePartyId: OTHER,
    payeeName: 'Abbey Fields, "The Hall"',
    accountLast4: '4321',
    amountMinor: 75_050,
  }),
  item(10),
];

const paidRun = run({
  status: 'paid',
  paidOn: '2027-02-27',
  itemCount: 3,
  totalMinor: 425_050,
  releaseProblem: null,
  items,
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('remittance advice', () => {
  it('groups a run by payee in name order, soonest due first, with totals', () => {
    const advices = advicesOf(items);
    expect(advices.map((advice) => advice.payeeName)).toEqual([
      'Abbey Fields, "The Hall"',
      'Riverside Trust',
    ]);
    expect(advices[1]?.items.map((each) => each.reference)).toEqual([
      'FF0000000010',
      'FF0000000011',
    ]);
    expect(advices[1]?.totalMinor).toBe(350_000);
    expect(advices[1]?.accounts).toEqual(['Ending 5678']);
  });

  it('downloads one row for each payment, quoted where it must be', () => {
    const csv = remittanceCsv({ paidOn: '2027-02-27', currency: 'GBP' }, advicesOf(items));
    expect(csv.replace(/^\uFEFF/u, '').split('\r\n')).toEqual([
      'Payee,Paid on,Account,Reference,For,Due,Amount,Currency,Came back on',
      '"Abbey Fields, ""The Hall""",2027-02-27,Ending 4321,FF0000000012,Grant award,2027-02-26,750.50,GBP,',
      'Riverside Trust,2027-02-27,Ending 5678,FF0000000010,Grant award,2027-02-26,2500.00,GBP,',
      'Riverside Trust,2027-02-27,Ending 5678,FF0000000011,Grant award,2027-03-01,1000.00,GBP,',
      '',
    ]);
  });

  it('leaves a payment the bank sent back out of what a payee was paid', async () => {
    const cameBack = { on: '2027-03-02', reason: 'account_closed', note: '', againId: null };
    const withReturn = [item(10), item(11, { amountMinor: 100_000, cameBack })];
    const [advice] = advicesOf(withReturn);
    expect(advice?.totalMinor).toBe(250_000);
    expect(advice?.cameBackMinor).toBe(100_000);
    const csv = remittanceCsv({ paidOn: '2027-02-27', currency: 'GBP' }, advicesOf(withReturn));
    expect(csv.split('\r\n')[2]).toBe(
      'Riverside Trust,2027-02-27,Ending 5678,FF0000000011,Grant award,2027-02-26,1000.00,GBP,2027-03-02',
    );

    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: { ...paidRun, items: withReturn } } });
    open(`/payments/runs/${RUN}/remittance`, reader);
    const sheet = await screen.findByRole('region', { name: 'Riverside Trust' });
    expect(within(sheet).getByText('Total paid: £2,500')).toBeTruthy();
    // It does not say we paid two: one never reached them.
    expect(
      within(sheet).getByText(
        'We sent 2 payments on 27 February 2027 to your account ending 5678, and 1 came back to us from the bank. Each payment shows on your bank statement with the reference below.',
      ),
    ).toBeTruthy();
    expect(within(sheet).getByText('Came back to us on 2 March 2027')).toBeTruthy();
    expect(
      within(sheet).getByText('£1,000 came back to us from the bank, so it is not in the total.'),
    ).toBeTruthy();
  });

  it('writes a name a spreadsheet would run as a formula as text, in the currency paid', () => {
    const [first] = items;
    if (first === undefined) throw new Error('No item to test with.');
    const csv = remittanceCsv(
      { paidOn: '2027-02-27', currency: 'JPY' },
      advicesOf([{ ...first, payeeName: '=HYPERLINK("https://example.org")', amountMinor: 5000 }]),
    );
    const [, row] = csv.split('\r\n');
    expect(row?.startsWith(`"'=HYPERLINK(""https://example.org"")",`)).toBe(true);
    expect(row?.endsWith(',5000,JPY,')).toBe(true);
  });

  it('shows an advice for each payee of a paid run, and one payee on its own', async () => {
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: paidRun } });
    open(`/payments/runs/${RUN}/remittance`, reader);
    const riverside = await screen.findByRole('region', { name: 'Riverside Trust' });
    expect(
      within(riverside).getByText('Remittance advice from Northfield Foundation'),
    ).toBeTruthy();
    expect(
      within(riverside).getByText(
        /We paid 2 payments on 27 February 2027 to your account ending 5678/,
      ),
    ).toBeTruthy();
    expect(within(riverside).getByText('FF0000000011')).toBeTruthy();
    expect(within(riverside).getByText('Total paid: £3,500')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Abbey Fields, "The Hall"' })).toBeTruthy();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Show' }), OTHER);
    expect(screen.queryByRole('region', { name: 'Riverside Trust' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Abbey Fields, "The Hall"' })).toBeTruthy();
  });

  it('names no account once the bank details it paid have been deleted', async () => {
    const [advice] = advicesOf([item(10, { accountLast4: null })]);
    expect(advice?.accounts).toEqual([]);
    stubFetch({
      [`GET /runs/${RUN}`]: {
        status: 200,
        body: { ...paidRun, items: [item(10, { accountLast4: null })] },
      },
    });
    open(`/payments/runs/${RUN}/remittance`, reader);
    const sheet = await screen.findByRole('region', { name: 'Riverside Trust' });
    expect(
      within(sheet).getByText(
        'We paid 1 payment on 27 February 2027. Each payment shows on your bank statement with the reference below.',
      ),
    ).toBeTruthy();
  });

  it('prints a payee’s sheet without the words that are for staff', async () => {
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: paidRun } });
    open(`/payments/runs/${RUN}/remittance`, reader);
    const onPaper = (element: HTMLElement) => element.closest('.print\\:hidden') === null;
    expect(onPaper(await screen.findByRole('heading', { name: 'Riverside Trust' }))).toBe(true);
    expect(onPaper(screen.getByRole('heading', { name: 'Remittance advice' }))).toBe(false);
  });

  it('waits for the run to be paid', async () => {
    stubFetch({
      [`GET /runs/${RUN}`]: {
        status: 200,
        body: run({ status: 'released', releaseProblem: null }),
      },
    });
    open(`/payments/runs/${RUN}/remittance`, reader);
    expect(await screen.findByText('Not paid yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Print or save as PDF' })).toBeNull();
  });
});
