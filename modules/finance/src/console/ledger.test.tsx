// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { bankReferenceOf } from '../contracts/index.ts';
import { id, open, PAYEE, refusedOnce, request, session, stubFetch } from './harness.test.tsx';
import { rowKeys, totalWords } from './LedgerExportPage.tsx';
import { spans } from './LedgerPage.tsx';

const reader = session([]);

const ledger = (payments: unknown[], change: object = {}) => ({
  currency: 'GBP',
  from: '2026-01-01',
  to: '2026-12-14',
  totals: { payments: payments.length, paidMinor: 250_000 * payments.length },
  months: [
    { month: '2026-11', payments: 1, paidMinor: 250_000 },
    { month: '2026-12', payments: payments.length - 1, paidMinor: 250_000 * (payments.length - 1) },
  ],
  payments,
  truncated: false,
  ...change,
});

const paid = (n: number, paidOn: string, change: object = {}) =>
  request(n, { status: 'paid', paidOn, runId: null, ...change });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the payments ledger', () => {
  it('offers spans of time from today', () => {
    const offered = spans('2026-12-14');
    expect(offered.lastYear).toEqual({ label: '2025', from: '2025-01-01', to: '2025-12-31' });
    expect(offered.thisYear?.from).toBe('2026-01-01');
  });

  it('lists every payment made, newest first, with the totals and a month to pick', async () => {
    const sent = stubFetch({
      'GET /ledger': {
        status: 200,
        body: ledger([
          paid(10, '2026-12-02'),
          paid(11, '2026-11-20', { payeeName: 'Mill Lane Arts', payeePartyId: id(2) }),
        ]),
      },
      'GET /ledger?from=2026-11-01&to=2026-11-30': {
        status: 200,
        body: ledger([paid(11, '2026-11-20')], { from: '2026-11-01', to: '2026-11-30' }),
      },
    });
    open('/payments/ledger', reader);

    const table = await screen.findByRole('table', { name: 'Payments made, newest first' });
    expect(
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual([
      '2 December 2026Riverside TrustGrant award26 February 2027£2,500Not matched',
      '20 November 2026Mill Lane ArtsGrant award26 February 2027£2,500Not matched',
    ]);
    expect(screen.getByRole('group', { name: 'Paid in this span' }).textContent).toContain(
      'Paid£5,000',
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Show the payments made in November 2026: £2,500' }),
    );
    expect(await screen.findByText('1 November 2026 to 30 November 2026')).toBeTruthy();
    expect(sent.at(-1)?.key).toBe('GET /ledger?from=2026-11-01&to=2026-11-30');
  });

  it('shows a payee as plain text to somebody who may not open payees (#1193)', async () => {
    stubFetch({
      [`GET /ledger?payee=${id(1)}`]: { status: 200, body: ledger([paid(10, '2026-12-02')]) },
    });
    open(`/payments/ledger?payee=${id(1)}`, {
      ...reader,
      permissions: ['finance.payments.read'],
    });
    const table = await screen.findByRole('table', { name: 'Payments made, newest first' });
    expect(within(table).getByText('Riverside Trust')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Riverside Trust' })).toBeNull();
  });

  it('heads it with what stayed paid, beside what went out and what came back (#960)', async () => {
    stubFetch({
      'GET /ledger': {
        status: 200,
        body: ledger([paid(10, '2026-12-02'), paid(11, '2026-11-20')], {
          totals: { payments: 2, paidMinor: 500_000, returned: 1, returnedMinor: 250_000 },
        }),
      },
    });
    open('/payments/ledger', reader);
    const figures = await screen.findByRole('group', { name: 'Paid in this span' });
    expect(figures.textContent).toContain('Paid£2,500');
    expect(
      within(figures).getByText('£5,000 went out and £2,500 came back from the bank (1 payment)'),
    ).toBeTruthy();
  });

  it('shows each payment in its own currency, and the total in the funder’s base currency', async () => {
    stubFetch({
      'GET /ledger': {
        status: 200,
        body: ledger(
          [
            paid(10, '2026-12-02', {
              amountMinor: 1_000_000,
              currency: 'EUR',
              base: { amountMinor: 851_250, currency: 'GBP', rate: '0.85125' },
            }),
          ],
          { totals: { payments: 1, paidMinor: 851_250 } },
        ),
      },
    });
    open('/payments/ledger', reader);

    const table = await screen.findByRole('table', { name: 'Payments made, newest first' });
    expect(within(table).getAllByRole('row')[1]?.textContent).toContain('€10,000');
    expect(screen.getByRole('group', { name: 'Paid in this span' }).textContent).toContain(
      'Paid£8,512.50',
    );
  });

  it('downloads the list with Fairfold’s id under the heading the ledger export gives it', async () => {
    stubFetch({
      'GET /ledger': {
        status: 200,
        body: ledger([
          paid(10, '2026-12-02', {
            cameBack: { on: '2026-12-05', reason: 'account_closed', note: '', againId: null },
            accountsNumber: 'FF-ABCDEFGHJK',
          }),
        ]),
      },
      'POST /api/console/list-downloads': { status: 200, body: { id: id(95) } },
    });
    const saved: Blob[] = [];
    // jsdom has neither, and the page's own code needs the rest of URL as it is.
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => {
        saved.push(blob);
        return 'blob:ledger';
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    open('/payments/ledger', session(['platform.lists.download']));
    await userEvent.click(await screen.findByRole('button', { name: /^Download CSV/ }));
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    const [heading, row] = ((await saved[0]?.text()) ?? '').replace(/^\uFEFF/u, '').split('\r\n');
    expect(heading).toBe(
      'Paid on,Payee,For,Due,Amount,Currency,Came back on,Left the bank on,Bank reference,Number in your accounts,Payment id',
    );
    expect(row).toBe(
      `2026-12-02,Riverside Trust,Grant award,2027-02-26,2500.00,GBP,2026-12-05,,${bankReferenceOf(id(10))},FF-ABCDEFGHJK,${id(10)}`,
    );
  });

  it('tells two repayments received on one day apart in the table of an export', () => {
    const repaid = (payeeName: string, amountMinor: number) => ({
      kind: 'repayment' as const,
      dueOn: '2026-12-02',
      paidOn: '2026-12-02',
      amountMinor,
      currency: 'GBP' as const,
      payeeId: id(1),
      payeeName,
      payeeReference: null,
      grantId: id(2),
      grantReference: null,
      instalmentId: null,
      paymentId: null,
      paymentReference: null,
      paymentReferenceUpdatedAt: null,
      basis: null,
      status: 'received' as const,
    });
    const first = repaid('Riverside Trust', -5_000);
    const second = repaid('Mill Lane Arts', -7_500);
    const keys = rowKeys([first, second]);
    expect(keys.get(first)).toBe('repayment-2026-12-02');
    expect(keys.get(second)).toBe('repayment-2026-12-02-1');
  });

  it('totals an export in each currency it holds', () => {
    expect(
      totalWords(
        [
          { amountMinor: 425_000, currency: 'GBP' },
          { amountMinor: 100_000, currency: 'EUR' },
          { amountMinor: 50_000, currency: 'GBP' },
        ],
        'GBP',
      ),
    ).toBe('£4,750 and €1,000');
    expect(totalWords([], 'GBP')).toBe('£0');
    expect(totalWords([], 'EUR')).toBe('€0');
  });

  it('shows a payee what they have been paid, with a way to the whole ledger', async () => {
    stubFetch({
      [`GET /payees/${PAYEE}/bank-details`]: {
        status: 200,
        body: { payeePartyId: PAYEE, payeeName: 'Riverside Trust', versions: [] },
      },
      [`GET /ledger?from=2000-01-01&payee=${PAYEE}`]: {
        status: 200,
        body: ledger([paid(10, '2026-12-02'), paid(12, '2026-11-02')]),
      },
    });
    open(`/payments/payees/${PAYEE}`, reader);

    const panel = await screen.findByRole('region', { name: 'Payments made' });
    expect(await within(panel).findByText('£5,000')).toBeTruthy();
    expect(within(panel).getByText('2 December 2026', { selector: 'dd' })).toBeTruthy();
    expect(
      within(panel)
        .getByRole('link', { name: 'Every payment to Riverside Trust' })
        .getAttribute('href'),
    ).toBe(`/payments/ledger?from=2000-01-01&payee=${PAYEE}`);
  });

  it('says when somebody else has changed a reference, keeps what was typed, and saves it again', async () => {
    const openedAt: (string | null)[] = [];
    const at = '2026-12-01T10:00:00.000Z';
    stubFetch({
      [`GET /payees/${PAYEE}/bank-details`]: {
        status: 200,
        body: { payeePartyId: PAYEE, payeeName: 'Riverside Trust', versions: [] },
      },
      [`GET /ledger?from=2000-01-01&payee=${PAYEE}`]: { status: 200, body: ledger([]) },
      [`GET /payees/${PAYEE}/reference`]: {
        status: 200,
        body: { reference: 'SUP-1', updatedAt: at },
      },
      [`PUT /payees/${PAYEE}/reference`]: refusedOnce(openedAt, {
        reference: 'SUP-2',
        updatedAt: '2026-12-03T10:00:00.000Z',
      }),
    });
    open(`/payments/payees/${PAYEE}`, session(['finance.payment_runs.prepare']));
    const panel = await screen.findByRole('region', { name: 'Finance system reference' });
    await userEvent.click(await within(panel).findByRole('button', { name: /^Change/ }));
    const field = within(panel).getByLabelText<HTMLInputElement>(/^Reference for/);
    await userEvent.clear(field);
    await userEvent.type(field, 'SUP-2');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    expect(await within(panel).findByText(staleProblem.detail)).toBeTruthy();
    expect(field.value).toBe('SUP-2');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    expect(await within(panel).findByText('SUP-2')).toBeTruthy();
    expect(openedAt).toEqual([at, null]);
  });

  it("leaves a payment the payee's bank sent back out of what they were paid (#285)", async () => {
    stubFetch({
      [`GET /payees/${PAYEE}/bank-details`]: {
        status: 200,
        body: { payeePartyId: PAYEE, payeeName: 'Riverside Trust', versions: [] },
      },
      [`GET /ledger?from=2000-01-01&payee=${PAYEE}`]: {
        status: 200,
        body: ledger(
          [
            paid(10, '2026-12-02', {
              status: 'returned',
              cameBack: {
                on: '2026-12-05',
                reason: 'account_closed',
                note: '',
                againId: id(11),
              },
            }),
            paid(12, '2026-11-02'),
          ],
          { totals: { payments: 2, paidMinor: 500_000, returned: 1, returnedMinor: 250_000 } },
        ),
      },
    });
    open(`/payments/payees/${PAYEE}`, reader);

    const panel = await screen.findByRole('region', { name: 'Payments made' });
    expect(await within(panel).findByText('£2,500', { selector: 'dd' })).toBeTruthy();
    expect(
      within(panel).getByText('Not counting £2,500 that came back from the bank'),
    ).toBeTruthy();
    const row = within(panel).getByRole('row', { name: /2 December 2026/ });
    expect(within(row).getByText('Came back')).toBeTruthy();
    expect(row.textContent).toContain('5 December 2026');
  });
});
