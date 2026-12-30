// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, session, stubFetch, type Handler } from './harness.test.tsx';

const clerk = session(['finance.payment_runs.prepare']);
const reader = session([]);

const reference = (n: number) => `FF${String(n).padStart(10, '0')}`;

const payment = (n: number, payeeName: string, amountMinor: number, change: object = {}) => ({
  requestId: id(n),
  reference: reference(n),
  payeePartyId: id(n + 100),
  payeeName,
  amountMinor,
  currency: 'GBP',
  source: { module: 'grants', kind: 'award_payment', id: id(n + 200) },
  runId: id(n + 300),
  paidOn: '2026-03-04',
  cameBackOn: null,
  lineId: null,
  ...change,
});

const bank = (change: object = {}) => ({
  currency: 'GBP',
  currencies: ['GBP'],
  from: '2026-01-01',
  to: '2026-03-31',
  payments: [],
  lines: [],
  truncated: false,
  ...change,
});

const matched = {
  id: id(700),
  leftOn: '2026-03-02',
  amountMinor: 90_000,
  currency: 'GBP',
  matchedBy: 'Priya Shah',
  matchedAt: '2026-03-03T09:00:00.000Z',
  payments: [
    {
      requestId: id(9),
      reference: reference(9),
      payeeName: 'Mill Lane Arts',
      amountMinor: 90_000,
      currency: 'GBP',
      paidOn: '2026-03-02',
    },
  ],
};

const FILE = `Date,Description,Paid out,Paid in,Balance
02/03/2026,MILL LANE ARTS,900.00,,1.00
04/03/2026,RIVERSIDE TRUST ${reference(1)},2500.00,,1.00
04/03/2026,HILLTOP YOUTH CLUB,510.00,,1.00
05/03/2026,A GIFT,,40.00,1.00
05/03/2026,OFFICE RENT,1200.00,,1.00
06/03/2026,${reference(1)},2500.00,,1.00`;

const WINDOW = 'GET /bank?from=2026-01-01&to=2026-05-05';

/** Two payments on the file, one not, and one matched before. */
const found = bank({
  payments: [
    payment(1, 'Riverside Trust', 250_000),
    payment(2, 'Hilltop Youth Club', 50_000),
    payment(3, 'Harbour Food Bank', 70_000, { paidOn: '2026-03-05' }),
    payment(9, 'Mill Lane Arts', 90_000, { paidOn: '2026-03-02', lineId: id(700) }),
  ],
  lines: [matched],
});

async function chooseFile(csv: string | Uint8Array<ArrayBuffer> = FILE) {
  await userEvent.upload(
    await screen.findByLabelText('CSV file'),
    new File([csv], 'march.csv', { type: 'text/csv' }),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Find the payments' }));
}

const rowOf = (line: number) => {
  const cell = screen.getByRole('rowheader', { name: String(line) });
  const row = cell.closest('tr');
  if (row === null) throw new Error(`Line ${String(line)} is not in a row.`);
  return within(row);
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('matching payments to the bank', () => {
  it('finds the payments, asks about a difference, and sends only the lines matched', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const sent = stubFetch({
      'GET /bank': { status: 200, body: bank() },
      [WINDOW]: { status: 200, body: found },
      'POST /bank/matches': { status: 200, body: { lines: 2, payments: 2 } },
    });
    open('/payments/bank', clerk);
    await chooseFile();

    expect(await screen.findByText('1 line to match, £2,500 together')).toBeTruthy();
    expect(screen.getByText(/1 line may be a payment made twice/)).toBeTruthy();
    // A payee named beside nearly its amount is offered, and is not chosen (#799).
    expect(
      rowOf(4).getByText(
        `It names Hilltop Youth Club, and is £10 more than we asked for in ${reference(2)}. If it is for that, choose the payment.`,
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Line 4, paid for')).toHaveProperty('value', '');
    // The rent was not found, so it is not listed at first.
    expect(rowOf(2).getByText('Matched already')).toBeTruthy();
    expect(rowOf(3).getByText('It shows our reference.')).toBeTruthy();
    expect(rowOf(7).getByText('May have been paid twice')).toBeTruthy();
    expect(screen.queryByText('OFFICE RENT')).toBeNull();
    const missing = screen.getByRole('table', {
      name: 'Payments recorded as paid that are not matched to a line',
    });
    expect(missing.textContent).toContain('Harbour Food Bank');
    expect(missing.textContent).toContain('Hilltop Youth Club');
    expect(missing.textContent).not.toContain('Riverside Trust');

    await userEvent.selectOptions(screen.getByLabelText('Show'), 'All money going out');
    await userEvent.selectOptions(
      screen.getByLabelText('Line 4, paid for'),
      `Hilltop Youth Club, £500, paid on 4 March 2026, ${reference(2)}`,
    );
    expect(rowOf(4).getByText('£10 more than we asked for')).toBeTruthy();
    expect(missing.textContent).not.toContain('Hilltop Youth Club');
    await userEvent.click(screen.getByRole('button', { name: 'Match 2 lines' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The amount on line 4 is not what it is matched to.',
    );
    await userEvent.click(rowOf(4).getByLabelText('I have checked the difference'));
    await userEvent.click(screen.getByRole('button', { name: 'Match 2 lines' }));

    expect(await screen.findByText('2 bank lines matched to 2 payments')).toBeTruthy();
    // The difference somebody accepted is said again once it is matched (#797).
    expect(
      screen.getByText('They come to £3,010, £10 more than the £3,000 asked for.'),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === 'POST /bank/matches')?.body).toEqual({
      currency: 'GBP',
      lines: [
        {
          leftOn: '2026-03-04',
          amountMinor: 250_000,
          requestIds: [id(1)],
          differs: false,
          farApart: false,
        },
        {
          leftOn: '2026-03-04',
          amountMinor: 51_000,
          requestIds: [id(2)],
          differs: true,
          farApart: false,
        },
      ],
    });
    // Nothing else on the statement was sent, in any request.
    expect(JSON.stringify(sent)).not.toMatch(/RENT|RIVERSIDE|120000/);
  });

  it('asks somebody to look at a line dated far from its payment (#799)', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const sent = stubFetch({
      'GET /bank': { status: 200, body: bank() },
      'GET /bank?from=2025-10-03&to=2026-01-31': {
        status: 200,
        body: bank({ payments: [payment(1, 'Riverside Trust', 250_000)] }),
      },
      'POST /bank/matches': { status: 200, body: { lines: 1, payments: 1 } },
    });
    open('/payments/bank', clerk);
    await chooseFile(`Date,Description,Paid out\n02/12/2025,RIVERSIDE ${reference(1)},2500.00`);
    expect(await screen.findByText('92 days before we recorded it as paid')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Match 1 line' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The day on line 2 is not what it is matched to.',
    );
    await userEvent.click(rowOf(2).getByLabelText('I have checked the days'));
    await userEvent.click(screen.getByRole('button', { name: 'Match 1 line' }));
    await screen.findByText('1 bank line matched to 1 payment');
    expect(sent.find(({ key }) => key === 'POST /bank/matches')?.body).toMatchObject({
      lines: [{ differs: false, farApart: true }],
    });
  });

  it('names every line that somebody still has to look at', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    stubFetch({
      'GET /bank': { status: 200, body: bank() },
      'GET /bank?from=2025-10-03&to=2026-01-31': {
        status: 200,
        body: bank({
          payments: [
            payment(1, 'Riverside Trust', 250_000),
            payment(2, 'Hilltop Youth Club', 50_000),
          ],
        }),
      },
    });
    open('/payments/bank', clerk);
    await chooseFile(
      `Date,Description,Paid out\n02/12/2025,RIVERSIDE ${reference(1)},2500.00\n02/12/2025,HILLTOP ${reference(2)},510.00`,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Match 2 lines' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The amount or day on lines 2 and 3 is not what they are matched to.',
    );
  });

  it('lists a match of these days that the file has no line for (#741)', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    stubFetch({
      'GET /bank': { status: 200, body: bank() },
      'GET /bank?from=2026-01-01&to=2026-05-01': {
        status: 200,
        body: { ...found, lines: [matched, { ...matched, id: id(701) }] },
      },
    });
    open('/payments/bank', clerk);
    await chooseFile('Date,Description,Paid out\n02/03/2026,MILL LANE ARTS,900.00');
    expect(await screen.findByText('Matched already')).toBeTruthy();
    const strays = screen.getByRole('table', { name: 'Matches with no line in this file' });
    expect(within(strays).getAllByRole('rowheader')).toHaveLength(1);
  });

  it('names a payment with only the amount in common, and does not choose it', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    stubFetch({
      'GET /bank': { status: 200, body: bank() },
      [WINDOW]: {
        status: 200,
        body: bank({ payments: [payment(4, 'Acme Foodbank', 120_000)] }),
      },
    });
    open('/payments/bank', clerk);
    await chooseFile();
    expect(await screen.findByText('Nothing to match yet')).toBeTruthy();
    expect(rowOf(6).getByText('Same amount only')).toBeTruthy();
    expect(rowOf(6).getByText(/It may be for Acme Foodbank/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Match/ })).toBeNull();
    await userEvent.selectOptions(
      screen.getByLabelText('Line 6, paid for'),
      `Acme Foodbank, £1,200, paid on 4 March 2026, ${reference(4)}`,
    );
    expect(screen.getByRole('button', { name: 'Match 1 line' })).toBeTruthy();
  });

  it('undoes a match made before, however long ago, and lets the line be matched again', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const sent = stubFetch({
      'GET /bank': { status: 200, body: bank() },
      [WINDOW]: { status: 200, body: found },
      [`POST /bank/lines/${id(700)}/undo`]: { status: 200, body: { lines: 1, payments: 1 } },
    });
    open('/payments/bank', clerk);
    await chooseFile();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo the match on line 2' }));
    expect(
      await screen.findByText('The match on line 2 is undone. It can be matched again.'),
    ).toBeTruthy();
    await userEvent.selectOptions(
      screen.getByLabelText('Line 2, paid for'),
      `Mill Lane Arts, £900, paid on 2 March 2026, ${reference(9)}`,
    );
    expect(screen.getByRole('button', { name: 'Match 2 lines' })).toBeTruthy();
    // Going back reads the list of matches again.
    await userEvent.click(screen.getByRole('button', { name: 'Choose the file again' }));
    await waitFor(() => {
      expect(sent.filter(({ key }) => key === 'GET /bank')).toHaveLength(2);
    });
  });

  it('says what a line with no name on it is like, and undoes nothing from there (#796)', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    stubFetch({
      'GET /bank': { status: 200, body: bank() },
      'GET /bank?from=2026-01-01&to=2026-05-01': { status: 200, body: found },
    });
    open('/payments/bank', clerk);
    await chooseFile('Date,Description,Paid out\n02/03/2026,BACS REF 99,900.00');
    expect(
      await screen.findByText(
        'A line of this day and amount was matched to Mill Lane Arts on 3 March 2026.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Matched already')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Undo the match/ })).toBeNull();
    expect(screen.getByLabelText('Line 2, paid for')).toHaveProperty('value', '');
  });

  it('refuses one payment for two lines', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const sent = stubFetch({
      'GET /bank': { status: 200, body: bank() },
      [WINDOW]: { status: 200, body: found },
    });
    open('/payments/bank', clerk);
    await chooseFile();
    await userEvent.selectOptions(
      await screen.findByLabelText('Line 7, paid for'),
      `Riverside Trust, £2,500, paid on 4 March 2026, ${reference(1)}`,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Match 2 lines' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      `Lines 3 and 7 are both matched to Riverside Trust, ${reference(1)}.`,
    );
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
  });

  it('asks for the columns it cannot guess, and says when no money went out', async () => {
    const sent = stubFetch({ 'GET /bank': { status: 200, body: bank() } });
    open('/payments/bank', clerk);
    await userEvent.click(await screen.findByRole('button', { name: 'Find the payments' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Choose the bank’s file.');
    await chooseFile('When,What,How much\n04/03/2026,X,-1.00');
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Choose the column that says the day.',
      );
    });
    // One that is not a bank's says so, and not only that it has no day (#799).
    await chooseFile('Name,Email\nAda,ada@example.org');
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'This does not look like a bank’s export.',
      );
    });
    await chooseFile('Date,Description,Amount\n04/03/2026,X,1.00');
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('No money went out in this file.');
    });
    expect(sent).toHaveLength(1);
  });

  it('reads a file saved in Windows-1252, pound signs and accents and all', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    stubFetch({
      'GET /bank': { status: 200, body: bank() },
      'GET /bank?from=2026-01-03&to=2026-05-03': {
        status: 200,
        body: bank({ payments: [payment(4, 'Café Ålesund', 123_456)] }),
      },
    });
    open('/payments/bank', clerk);
    // As a bank writes it: £ is the one byte A3, É is C9 and Å is C5.
    const text = `"Date","Description","Paid out (£)","Paid in (£)"\r\n"04 Mar 2026","CAFÉ ÅLESUND","£1,234.56",""\r\n`;
    const bytes = Uint8Array.from(text, (letter) => letter.charCodeAt(0));
    expect(bytes).toContain(0xa3);
    await chooseFile(bytes);
    expect(await screen.findByText('1 line to match, £1,234.56 together')).toBeTruthy();
    expect(rowOf(2).getByText('CAFÉ ÅLESUND')).toBeTruthy();
    expect(rowOf(2).getByText('Same payee and amount.')).toBeTruthy();
  });

  it('lists what was matched, and undoes one', async () => {
    let undone = false;
    const recent: Handler = () => ({
      status: 200,
      body: undone ? bank({ payments: found.payments }) : found,
    });
    stubFetch({
      'GET /bank': recent,
      [`POST /bank/lines/${id(700)}/undo`]: () => {
        undone = true;
        return { status: 200, body: { lines: 1, payments: 1 } };
      },
    });
    open('/payments/bank', clerk);
    expect(
      await screen.findByText(
        '3 of the 4 payments recorded as paid in the last 90 days are not matched to the bank.',
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', {
        name: `Undo the match for Mill Lane Arts, ${reference(9)}, £900`,
      }),
    );
    expect(await screen.findByText('The match for £900 on 2 March 2026 is undone.')).toBeTruthy();
    expect(await screen.findByText('Nothing matched yet')).toBeTruthy();
  });

  it('does not call a list that was cut short every payment', async () => {
    stubFetch({ 'GET /bank': { status: 200, body: { ...found, truncated: true } } });
    open('/payments/bank', clerk);
    expect(
      await screen.findByText(
        'More than 5,000 payments or matched lines fall in the last 90 days, so the oldest are left out here. 3 of the latest 4 payments recorded as paid are not matched to the bank.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/of the 4 payments recorded as paid in the last 90 days/)).toBeNull();
  });

  it('says the latest are matched, not all, where the list was cut short', async () => {
    const all = found.payments.map((one: object) => ({ ...one, lineId: id(700) }));
    stubFetch({ 'GET /bank': { status: 200, body: { ...found, payments: all, truncated: true } } });
    open('/payments/bank', clerk);
    expect(
      await screen.findByText(
        'More than 5,000 payments or matched lines fall in the last 90 days, so the oldest are left out here. The latest 4 payments recorded as paid are matched to the bank.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/^All 4 payments/)).toBeNull();
  });

  it('lists the payments not matched, both amounts of one that differs, and older matches', async () => {
    const [paid] = matched.payments;
    const old = {
      ...matched,
      leftOn: '2025-02-03',
      amountMinor: 91_000,
      payments: [{ ...paid, paidOn: '2025-02-03' }],
    };
    const sent = stubFetch({
      'GET /bank': { status: 200, body: found },
      'GET /bank?from=2025-01-01&to=2025-03-31': {
        status: 200,
        body: bank({ from: '2025-01-01', to: '2025-03-31', lines: [old] }),
      },
    });
    open('/payments/bank', clerk);
    await userEvent.click(await screen.findByText('Show the 3 payments not matched'));
    const left = screen.getByRole('table', {
      name: 'Payments recorded as paid that are not matched to the bank',
    });
    expect(left.textContent).toContain('Harbour Food Bank');

    await userEvent.click(screen.getByText('Find an older match'));
    for (const [name, day] of [
      ['First day', ['1', '1', '2025']],
      ['Last day', ['31', '3', '2025']],
    ] as const) {
      const boxes = within(screen.getByRole('group', { name }));
      for (const [index, label] of ['Day', 'Month', 'Year'].entries()) {
        await userEvent.type(boxes.getByLabelText(label), day[index] ?? '');
      }
    }
    await userEvent.click(screen.getByRole('button', { name: 'Show these matches' }));
    expect(await screen.findByText('£10 more than the £900 asked for')).toBeTruthy();
    expect(
      screen.getByRole('heading', {
        name: 'Money that left from 1 January 2025 to 31 March 2025',
      }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Undo the match for Mill Lane Arts/ })).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith('GET /bank?from'))).toHaveLength(1);
  });

  it('shows the matches to somebody who only reads payments, with no way to change them', async () => {
    stubFetch({ 'GET /bank': { status: 200, body: found } });
    open('/payments/bank', reader);
    expect(await screen.findByText('Priya Shah')).toBeTruthy();
    expect(screen.queryByLabelText('CSV file')).toBeNull();
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull();
  });
});
