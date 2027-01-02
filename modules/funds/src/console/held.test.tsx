// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A fund held for a donor: what is left and how much of it is capital, what
// was charged and what its investments did, and the charges it is under.

import { staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fundsMessages } from '../contracts/index.ts';
import type { EntryRow, Fund, Left } from '../contracts/index.ts';
import {
  balance,
  balances,
  chargeRules,
  COAST,
  entries,
  entry,
  fund,
  fundCharge,
  fundCharges,
  FUND_CHARGE,
  GENERAL,
  heldRecord,
  id,
  left,
  manager,
  ok,
  open,
  refused,
  refusedOnce,
  rule,
  RULE,
  session,
  settings,
  stubFetch,
} from './harness.test.tsx';
import type { Handler } from './harness.test.tsx';
import { mayBeLeftOut } from './LeftInFund.tsx';
import { entryPart, entrySum, giftsWords, ruleWords } from './words.ts';

const page = (value: Fund = fund()): Record<string, Handler> => ({
  [`GET /funds/${COAST}`]: ok(value),
  [`GET /funds/${COAST}/budgets`]: ok({ currency: 'GBP', budgets: [] }),
  [`GET /funds/${COAST}/months`]: ok({ currency: 'GBP', budgetMinor: null, months: [] }),
  [`GET /funds/${COAST}/uses`]: ok({
    currency: 'GBP',
    uses: [],
    total: 0,
    page: 1,
    pageSize: 25,
  }),
  [`GET /funds/${COAST}/tasks`]: ok({ tasks: [] }),
  'GET /fund-settings': ok(settings),
  'GET /fund-charge-rules': ok(chargeRules()),
  ...heldRecord(COAST),
});

/** The endowed fund worked out by hand in contracts/held.test.ts, on 1 November. */
const endowed = (overrides: Partial<Left> = {}): Left =>
  left({
    asAt: '2026-03-31',
    startMinor: 10_000_000,
    receivedMinor: 1_250_000,
    investedMinor: -210_000,
    chargedMinor: 82_378,
    chargesInMinor: 5_000,
    spentMinor: 385_000,
    leftMinor: 10_577_622,
    keepsCapital: true,
    capitalMinor: 9_520_000,
    promisedMinor: 200_000,
    afterMinor: 857_622,
    ...overrides,
  });

const capitalFund = (value: Left | null = endowed()) =>
  fund({ keepsCapital: true, giftsToCapital: true, left: value });

/** Each stat of what is left, by its label, with its value and what is under it. */
async function stats() {
  const group = await screen.findByRole('group', { name: 'What is left in this fund' });
  return new Map(
    [...group.querySelectorAll('dl > div')].map((tile) => {
      const [label = '', value = '', detail = ''] = [...tile.children].map(
        (part) => part.textContent,
      );
      return [label, { value, detail }];
    }),
  );
}

/** What is on the screen as a number: £2,100 lost is below zero. */
const shown = (value = ''): number => {
  const amount = Math.round(Number(value.replace(/[^\d.]/g, '')) * 100);
  return /lost|below zero/.test(value) ? -amount : amount;
};

async function typeDay(dialog: Pick<typeof screen, 'getByRole'>, day: string) {
  const [year = '', month = '', date = ''] = day.split('-');
  for (const [label, text] of [
    ['Day', date],
    ['Month', month],
    ['Year', year],
  ] as const) {
    const box = dialog.getByRole('textbox', { name: label });
    await userEvent.clear(box);
    await userEvent.type(box, text);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('what is left in a fund that keeps capital', () => {
  it('shows sums that add up to what is left, and to what may be spent', async () => {
    stubFetch(page(capitalFund()));
    open(`/funds/${COAST}`, session());
    const found = await stats();
    const sum = (label: string) => {
      const stat = found.get(label);
      if (stat === undefined) throw new Error(`There is no ${label}.`);
      return shown(stat.value);
    };
    expect(
      sum('In the accounts') +
        sum('Come in since') +
        sum('Investments since') +
        sum('Charges paid in since') -
        sum('Charges since') -
        sum('Paid out since'),
    ).toBe(sum('Left now'));
    expect(sum('Left now')).toBe(10_577_622);
    expect(sum('Left now') - sum('Capital') - sum('Promised')).toBe(sum('Left to spend'));
    expect([...found.keys()]).toEqual([
      'In the accounts',
      'Come in since',
      'Investments since',
      'Charges paid in since',
      'Charges since',
      'Paid out since',
      'Left now',
      'Capital',
      'Promised',
      'Left to spend',
    ]);
  });

  it('says the capital is not known, and gives no sum to spend', async () => {
    stubFetch(page(capitalFund(endowed({ capitalMinor: null, afterMinor: 10_377_622 }))));
    open(`/funds/${COAST}`, session());
    const found = await stats();
    expect(found.get('Capital')).toEqual({
      value: 'Not known',
      detail: 'Say how much of the latest balance is capital',
    });
    expect(found.get('Left to spend')).toEqual({
      value: 'Not known',
      detail: '£103,776.22 after promises, with the capital still in it',
    });
  });

  it('says when it is short once the capital is taken off', async () => {
    stubFetch(page(capitalFund(endowed({ capitalMinor: 11_000_000, afterMinor: -622_378 }))));
    open(`/funds/${COAST}`, session());
    const found = await stats();
    expect(found.get('Short by')?.value).toBe('£6,223.78');
    expect(found.has('Left to spend')).toBe(false);
  });

  it('leaves out what did not happen, and keeps the words of a fund with no capital', async () => {
    stubFetch(page(fund({ left: left() })));
    open(`/funds/${COAST}`, session());
    expect([...(await stats()).keys()]).toEqual([
      'In the accounts',
      'Come in since',
      'Paid out since',
      'Left now',
      'Promised',
      'Left after promises',
    ]);
  });
});

describe('a balance from the accounts', () => {
  const charge = entry({
    id: id(62),
    kind: 'charge',
    on: '2026-12-05',
    amountMinor: 20_000,
    charge: {
      name: 'Administration',
      from: '2026-07-01',
      to: '2026-09-30',
      baseMinor: 10_597_362,
      workedMinor: 20_000,
    },
  });
  const later = entry({ id: id(63), on: '2027-01-10' });
  const missed = entry({ id: id(64), kind: 'loss', on: '2026-11-20', leftOut: true });
  const inIt = entry({ id: id(65), kind: 'gain', on: '2026-11-21' });

  it('counts what it does not have yet when it is compared with what Fairfold made it', async () => {
    stubFetch({
      ...page(capitalFund()),
      [`GET /funds/${COAST}/accounts-figures`]: ok(
        balances(
          [
            balance({
              amountMinor: 1_000_000,
              promisedMinor: 0,
              capitalMinor: 900_000,
              leftOut: 1,
              leftOutMinor: -20_000,
              expectedMinor: 980_000,
            }),
            balance({ id: id(66), asAt: '2026-10-31', expectedMinor: null }),
          ],
          true,
        ),
      ),
    });
    open(`/funds/${COAST}`, session());
    const latest = within(await screen.findByRole('row', { name: /30 November 2026/ }));
    expect(latest.getByText('They agree')).toBeTruthy();
    expect(latest.getByText('£9,000')).toBeTruthy();
    expect(latest.getByText('1 entry, £200 out')).toBeTruthy();
    const first = within(screen.getByRole('row', { name: /31 October 2026/ }));
    expect(first.getByText('Not known')).toBeTruthy();
  });

  it('offers what is dated since the balance before it, and what that one did not have', () => {
    const all: EntryRow[] = [later, charge, missed, inIt];
    const figures = [balance(), balance({ asAt: '2026-10-31' })];
    const offered = (asAt: string) => mayBeLeftOut(asAt, figures, all).map(({ id }) => id);
    expect(offered('2026-12-31')).toEqual([charge.id, missed.id]);
    expect(offered('2027-01-31')).toEqual([later.id, charge.id, missed.id]);
    // One between two balances is told nothing by the latest.
    expect(offered('2026-11-25')).toEqual([missed.id, inIt.id]);
    expect(offered('2026-10-31')).toEqual([]);
    expect(offered('2026-12')).toEqual([]);
    expect(mayBeLeftOut('2026-12-31', [], all)).toEqual([charge, missed, inIt]);
  });

  it('sends the capital in pence and what was ticked, for the day chosen in the end', async () => {
    const sent = stubFetch({
      ...page(capitalFund()),
      [`GET /funds/${COAST}/accounts-figures`]: ok(balances([balance()], true)),
      [`GET /funds/${COAST}/entries`]: ok(entries(later, charge, missed, inIt)),
      [`POST /funds/${COAST}/accounts-figures`]: ok(balances([balance()], true)),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a balance' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('group', { name: 'Not in this balance yet' })).toBeNull();
    await typeDay(dialog, '2027-01-31');
    const boxes = await dialog.findByRole('group', { name: 'Not in this balance yet' });
    expect(within(boxes).getAllByRole('checkbox')).toHaveLength(3);
    for (const name of [/^Investment income/, 'Administration, £200 out on 5 December 2026']) {
      await userEvent.click(within(boxes).getByRole('checkbox', { name }));
    }
    await typeDay(dialog, '2026-12-31');
    await userEvent.type(dialog.getByLabelText('Balance'), '10,000');
    await userEvent.type(dialog.getByLabelText('How much of it is capital'), 'most');
    await userEvent.click(dialog.getByRole('button', { name: 'Add balance' }));
    expect(
      (await dialog.findByLabelText('How much of it is capital')).getAttribute('aria-invalid'),
    ).toBe('true');
    await userEvent.clear(dialog.getByLabelText('How much of it is capital'));
    await userEvent.type(dialog.getByLabelText('How much of it is capital'), '9,000');
    await userEvent.click(dialog.getByRole('button', { name: 'Add balance' }));
    expect(await screen.findByText('Balance added.')).toBeTruthy();
    expect(sent.to(`POST /funds/${COAST}/accounts-figures`)).toEqual([
      {
        asAt: '2026-12-31',
        amountMinor: 1_000_000,
        overdrawn: false,
        promisedMinor: 0,
        capitalMinor: 900_000,
        leftOut: [charge.id],
        note: '',
      },
    ]);
    // Whether each is in the accounts yet may have changed.
    await waitFor(() => {
      expect(sent.to(`GET /funds/${COAST}/entries`).length).toBeGreaterThan(2);
    });
  });

  it('is not sent while what it may leave out could not be read', async () => {
    let reads = 0;
    const sent = stubFetch({
      ...page(),
      [`GET /funds/${COAST}/entries`]: () => {
        reads += 1;
        return reads === 1 ? ok(entries(charge)) : refused('Try again in a minute.');
      },
    });
    open(`/funds/${COAST}`, manager);
    await screen.findByText(/^Administration, for/);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a balance' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText('Try again in a minute.')).toBeTruthy();
    await typeDay(dialog, '2026-12-31');
    await userEvent.type(dialog.getByLabelText('Balance'), '10');
    await userEvent.click(dialog.getByRole('button', { name: 'Add balance' }));
    expect(
      await dialog.findByText(
        'The charges and investments on this fund have not loaded. Try again.',
      ),
    ).toBeTruthy();
    expect(sent.to(`POST /funds/${COAST}/accounts-figures`)).toEqual([]);
  });
});

describe('charges and investments on a fund', () => {
  const taken = entry({
    id: id(62),
    kind: 'charge',
    on: '2026-10-05',
    amountMinor: 39_000,
    note: 'Rounded down.',
    charge: {
      name: 'Administration',
      from: '2026-07-01',
      to: '2026-09-30',
      baseMinor: 10_597_362,
      workedMinor: 39_740,
    },
    otherFund: { id: GENERAL, name: 'General fund' },
    leftOut: true,
  });

  it('shows each entry, the days a charge is for and where it went', async () => {
    stubFetch({
      ...page(capitalFund()),
      [`GET /funds/${COAST}/entries`]: ok(
        entries(entry({ kind: 'loss', onCapital: true, amountMinor: 330_000 }), taken),
      ),
    });
    open(`/funds/${COAST}`, session());
    const panel = within(await screen.findByRole('region', { name: 'Charges and investments' }));
    const charge = within(await panel.findByRole('row', { name: /^5 October 2026/ }));
    expect(
      charge.getByText(
        'Administration, for 1 July 2026 to 30 September 2026. It was worked out as £397.40',
      ),
    ).toBeTruthy();
    expect(charge.getByText('£390 out')).toBeTruthy();
    expect(charge.getByText('Not in the accounts yet')).toBeTruthy();
    expect(charge.getByRole('link', { name: 'General fund' }).getAttribute('href')).toBe(
      `/funds/${GENERAL}`,
    );
    const loss = within(panel.getByRole('row', { name: /Investments lost value/ }));
    expect(loss.getByText('£3,300 out')).toBeTruthy();
    expect(loss.getByText('Capital')).toBeTruthy();
    expect(panel.queryByRole('button')).toBeNull();
  });

  it('says what is missing beside each field, then sends a charge and the fund it is paid to', async () => {
    const sent = stubFetch({
      ...page(capitalFund()),
      [`POST /funds/${COAST}/entries`]: ok(entries(taken)),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Record an entry' }));
    const dialog = within(screen.getByRole('dialog'));
    const save = dialog.getByRole('button', { name: 'Record entry' });
    await userEvent.click(save);
    expect(dialog.getByLabelText('What is it?').getAttribute('aria-invalid')).toBe('true');
    await userEvent.selectOptions(dialog.getByLabelText('What is it?'), 'charge');
    await typeDay(dialog, '2026-10-05');
    await userEvent.click(save);
    expect(dialog.getByLabelText('Amount').getAttribute('aria-invalid')).toBe('true');
    await userEvent.type(dialog.getByLabelText('Amount'), '390');
    await userEvent.click(save);
    expect(dialog.getByLabelText('What it is for').getAttribute('aria-invalid')).toBe('true');
    expect(dialog.getByText(/^It shows on the donor's statement/)).toBeTruthy();
    await userEvent.type(dialog.getByLabelText('What it is for'), 'Legal advice');
    const paidTo = await dialog.findByLabelText(/^Fund it is paid to/);
    expect(within(paidTo).queryByRole('option', { name: 'Coast fund' })).toBeNull();
    expect(dialog.queryByText(/A newer balance/)).toBeNull();
    await userEvent.selectOptions(paidTo, GENERAL);
    // The coast fund's own balance is from March, and the other fund's is newer than the charge.
    const notice = dialog.getByText(/A newer balance/).closest<HTMLElement>('[data-part="notice"]');
    expect(notice?.textContent).toContain('General fund, balance for 31 October 2026');
    expect(notice?.textContent).not.toContain('Coast fund');
    await userEvent.click(save);
    expect(await screen.findByText('Entry recorded.')).toBeTruthy();
    expect(sent.to(`POST /funds/${COAST}/entries`)).toEqual([
      {
        kind: 'charge',
        on: '2026-10-05',
        amountMinor: 39_000,
        onCapital: false,
        toFundId: GENERAL,
        note: 'Legal advice',
      },
    ]);
    // What is left and how the balances compare are read again.
    await waitFor(() => {
      expect(sent.to(`GET /funds/${COAST}`)).toHaveLength(2);
      expect(sent.to(`GET /funds/${COAST}/accounts-figures`)).toHaveLength(2);
    });
  });

  it('starts a change in value at the capital, and asks for no part of a move of it', async () => {
    const sent = stubFetch({
      ...page(capitalFund()),
      [`POST /funds/${COAST}/entries`]: ok(entries()),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Record an entry' }));
    const dialog = within(screen.getByRole('dialog'));
    const kind = dialog.getByLabelText('What is it?');
    await userEvent.selectOptions(kind, 'release');
    expect(dialog.queryByRole('radio')).toBeNull();
    await userEvent.selectOptions(kind, 'income');
    expect(dialog.getByRole<HTMLInputElement>('radio', { name: 'What may be spent' }).checked).toBe(
      true,
    );
    await userEvent.selectOptions(kind, 'loss');
    await typeDay(dialog, '2026-09-30');
    await userEvent.type(dialog.getByLabelText('Amount'), '3,300');
    await userEvent.click(dialog.getByRole('button', { name: 'Record entry' }));
    await screen.findByText('Entry recorded.');
    expect(sent.to(`POST /funds/${COAST}/entries`)).toEqual([
      expect.objectContaining({ kind: 'loss', onCapital: true, amountMinor: 330_000, note: '' }),
    ]);
  });

  it('puts what the API refuses beside its field, and offers no capital where there is none', async () => {
    stubFetch({
      ...page(),
      [`POST /funds/${COAST}/entries`]: refused('Check what you entered.', [
        { field: 'body.on', message: 'Enter a day that is not in the future.' },
      ]),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Record an entry' }));
    const dialog = within(screen.getByRole('dialog'));
    const kind = dialog.getByLabelText('What is it?');
    expect(within(kind).queryByRole('option', { name: 'Added to capital' })).toBeNull();
    await userEvent.selectOptions(kind, 'gain');
    expect(dialog.queryByRole('radio')).toBeNull();
    await typeDay(dialog, '2030-01-01');
    await userEvent.type(dialog.getByLabelText('Amount'), '5');
    await userEvent.click(dialog.getByRole('button', { name: 'Record entry' }));
    const [link] = await dialog.findAllByRole('link', {
      name: 'Enter a day that is not in the future.',
    });
    expect(link?.getAttribute('href')).toBe('#on');
  });

  it('says a charge taken out is due again, and a closed fund allows nothing else', async () => {
    const paidIn = entry({ id: id(67), kind: 'charge_in', otherFund: taken.otherFund });
    const sent = stubFetch({
      ...page(fund({ closedAt: '2026-12-22T09:00:00.000Z' })),
      [`GET /funds/${COAST}/entries`]: ok(entries(paidIn, taken)),
      [`GET /funds/${COAST}/charges`]: ok(fundCharges({ charges: [fundCharge()] })),
      [`POST /funds/${COAST}/entries/${taken.id}/remove`]: ok(entries(paidIn)),
    });
    open(`/funds/${COAST}`, manager);
    // The charge paid in is taken out on its own fund, so there is one button.
    await userEvent.click(await screen.findByRole('button', { name: /^Take out/ }));
    expect(screen.getByRole('dialog').textContent).toContain(
      'It becomes due again on the Charges page, for the same days.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Take it out' }));
    expect(await screen.findByText('Charge taken out. It is due again.')).toBeTruthy();
    expect(sent.to(`POST /funds/${COAST}/entries/${taken.id}/remove`)).toHaveLength(1);
    for (const name of [
      'Record an entry',
      'Add a balance',
      'Put a charge on this fund',
      /End it/,
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});

describe('the charges on a fund', () => {
  const charges = `GET /funds/${COAST}/charges`;

  it('says how each is worked out, what comes next, and that it needs a balance first', async () => {
    stubFetch({ ...page(), [charges]: ok(fundCharges({ charges: [fundCharge()] })) });
    open(`/funds/${COAST}`, session());
    const panel = within(await screen.findByRole('region', { name: 'Charges on this fund' }));
    const row = within(await panel.findByRole('row', { name: /Administration/ }));
    expect(
      row.getByText(
        '1.5% a year of what is in the fund at the end of the last day, every three months, paid to General fund',
      ),
    ).toBeTruthy();
    expect(row.getByText('1 April 2026')).toBeTruthy();
    expect(row.getByText('1 October 2026 to 31 December 2026')).toBeTruthy();
    expect(row.getByText('Goes on')).toBeTruthy();
    expect(panel.getByText(/^A share of what is in the fund cannot be worked out/)).toBeTruthy();
    expect(panel.queryByRole('button')).toBeNull();
  });

  it('puts a charge on the fund, from no later than the 28th', async () => {
    const sent = stubFetch({
      ...page(),
      [`POST /funds/${COAST}/charges`]: ok(fundCharges({ charges: [fundCharge()], rules: [] })),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Put a charge on this fund' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/^1.5% a year of/)).toBeTruthy();
    await typeDay(dialog, '2026-04-30');
    await userEvent.click(dialog.getByRole('button', { name: 'Put it on this fund' }));
    const problem = 'Enter a first day from the 1st to the 28th of a month.';
    expect(await dialog.findAllByText(problem)).toHaveLength(2);
    await typeDay(dialog, '2026-04-01');
    await userEvent.click(dialog.getByRole('button', { name: 'Put it on this fund' }));
    expect(await screen.findByText('Charge put on this fund.')).toBeTruthy();
    expect(sent.to(`POST /funds/${COAST}/charges`)).toEqual([
      { ruleId: RULE, startsOn: '2026-04-01' },
    ]);
    expect(screen.queryByRole('button', { name: 'Put a charge on this fund' })).toBeNull();
  });

  it('ends after a day it offers, and can go on again', async () => {
    const end = `POST /funds/${COAST}/charges/${FUND_CHARGE}/end`;
    const answers = [
      ok(fundCharges({ charges: [fundCharge({ endsOn: '2026-12-31' })] })),
      ok(fundCharges({ charges: [fundCharge()] })),
    ];
    const sent = stubFetch({
      ...page(),
      [charges]: ok(fundCharges({ charges: [fundCharge({ ends: ['2026-03-31', '2026-12-31'] })] })),
      [end]: () => answers.shift() ?? refused('Asked too often.'),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: /^End it/ }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'End charge' }));
    const day = dialog.getByLabelText('Last day it is for');
    expect(day.getAttribute('aria-invalid')).toBe('true');
    expect(
      within(day).getByText('31 March 2026, before it starts, so nothing is charged'),
    ).toBeTruthy();
    await userEvent.selectOptions(day, '2026-12-31');
    await userEvent.click(dialog.getByRole('button', { name: 'End charge' }));
    expect(await screen.findByText('Last day for Administration saved.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Let it go on/ }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Let it go on' }),
    );
    expect(await screen.findByText('Administration goes on.')).toBeTruthy();
    expect(sent.to(end)).toEqual([{ endsOn: '2026-12-31' }, { endsOn: null }]);
  });

  it('is not ended or let go on from a copy somebody has changed since (#1213)', async () => {
    const end = `POST /funds/${COAST}/charges/${FUND_CHARGE}/end`;
    const openedAt: (string | null)[] = [];
    const first = fundCharge({ endsOn: '2026-12-31' });
    const newer = fundCharge({ endsOn: '2027-03-31', updatedAt: '2026-12-02T09:00:00.000Z' });
    let list = fundCharges({ charges: [first] });
    stubFetch({
      ...page(),
      [charges]: () => ok(list),
      [end]: refusedOnce(openedAt, fundCharges({ charges: [newer] })),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Let it go on/ }));
    list = fundCharges({ charges: [newer] });
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Let it go on' }));
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(await screen.findByText(/^It no longer ends on 31 March 2027/)).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: /^Change the last day/ }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'End charge' }),
    );
    expect(await screen.findByText('Last day for Administration saved.')).toBeTruthy();
    expect(openedAt).toEqual([first.updatedAt, newer.updatedAt]);
  });

  it('leads to where a charge is added when there is none to put on it', async () => {
    stubFetch({ ...page(), [charges]: ok(fundCharges({ rules: [] })) });
    open(`/funds/${COAST}`, manager);
    const add = await screen.findByRole('link', { name: 'Add a charge' });
    expect(add.getAttribute('href')).toBe('/funds/charges');
    expect(screen.getByRole('link', { name: "Donor's statement" }).getAttribute('href')).toBe(
      `/funds/${COAST}/statement`,
    );
  });
});

describe('setting up a fund held for a donor', () => {
  const endowment = {
    key: 'endowment',
    label: 'Endowment',
    treatment: 'endowment',
    description: '',
    archived: false,
  };
  const choices = {
    'GET /fund-choices': ok({
      types: [...settings.types, endowment],
      programmes: [],
      currencies: ['GBP'],
    }),
  };
  const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
  const capital = 'Part of this fund is capital';
  const gifts = 'Gifts and Gift Aid add to the capital';

  it('goes by the type until the person chooses, and sends all three choices', async () => {
    const sent = stubFetch({
      ...page(),
      ...choices,
      'POST /funds': { ...ok(fund()), status: 201 },
    });
    open('/funds/new', manager);
    const type = await screen.findByLabelText('Type');
    expect(box(capital).checked).toBe(false);
    expect(screen.queryByRole('checkbox', { name: gifts })).toBeNull();
    await userEvent.selectOptions(type, 'endowment');
    expect(box(capital).checked).toBe(true);
    await userEvent.click(box(gifts));
    await userEvent.click(box('Ask the donor about each award'));
    await userEvent.type(screen.getByLabelText('Name'), 'Coast fund');
    await userEvent.click(screen.getByRole('button', { name: 'Add fund' }));
    await waitFor(() => {
      expect(sent.to('POST /funds')).toEqual([
        expect.objectContaining({ keepsCapital: true, giftsToCapital: true, askDonor: true }),
      ]);
    });
  });

  it('keeps what the person chose when the type changes, and no gifts to capital without any', async () => {
    const sent = stubFetch({
      ...page(),
      ...choices,
      'POST /funds': { ...ok(fund()), status: 201 },
    });
    open('/funds/new', manager);
    const type = await screen.findByLabelText('Type');
    await userEvent.selectOptions(type, 'endowment');
    await userEvent.click(box(gifts));
    await userEvent.click(box(capital));
    await userEvent.selectOptions(type, 'gift');
    await userEvent.selectOptions(type, 'endowment');
    expect(box(capital).checked).toBe(false);
    await userEvent.type(screen.getByLabelText('Name'), 'Coast fund');
    await userEvent.click(screen.getByRole('button', { name: 'Add fund' }));
    await waitFor(() => {
      expect(sent.to('POST /funds')).toEqual([
        expect.objectContaining({ keepsCapital: false, giftsToCapital: false, askDonor: false }),
      ]);
    });
  });

  it('asks which gifts a change covers, and sends its first day', async () => {
    const sent = stubFetch({
      ...page(fund({ keepsCapital: true })),
      ...choices,
      [`PUT /funds/${COAST}`]: ok(fund()),
    });
    open(`/funds/${COAST}/change`, manager);
    await screen.findByLabelText('Type');
    const covered = 'Which gifts does this change cover?';
    expect(screen.queryByRole('group', { name: covered })).toBeNull();
    await userEvent.click(box(gifts));
    expect(screen.getByRole('group', { name: covered })).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save fund' });
    await userEvent.click(save);
    expect(
      (await screen.findAllByRole('link', { name: fundsMessages.giftsFrom }))[0]?.getAttribute(
        'href',
      ),
    ).toBe('#giftsToCapitalFrom');
    const day = within(screen.getByRole('group', { name: /^First day the change covers/ }));
    await userEvent.type(day.getByLabelText('Day'), '1');
    await userEvent.type(day.getByLabelText('Month'), '6');
    await userEvent.type(day.getByLabelText('Year'), '2026');
    await userEvent.click(save);
    await waitFor(() => {
      expect(sent.to(`PUT /funds/${COAST}`)).toEqual([
        expect.objectContaining({ giftsToCapital: true, giftsToCapitalFrom: '2026-06-01' }),
      ]);
    });
  });

  it('puts a wrong first day right in one save, and says what taking capital off forgets', async () => {
    const sent = stubFetch({
      ...page(
        fund({
          keepsCapital: true,
          giftsToCapital: true,
          giftsToCapitalChangedOn: ['2026-06-01'],
        }),
      ),
      ...choices,
      [`PUT /funds/${COAST}`]: ok(fund()),
    });
    open(`/funds/${COAST}/change`, manager);
    await screen.findByLabelText('Type');
    await userEvent.click(box(capital));
    expect(screen.getByText(/forgets the days gifts began or stopped/)).toBeTruthy();
    await userEvent.click(box(capital));
    const day = within(screen.getByRole('group', { name: /^First day gifts add to the capital/ }));
    const month = day.getByLabelText<HTMLInputElement>('Month');
    await userEvent.clear(month);
    await userEvent.type(month, '7');
    await userEvent.click(screen.getByRole('button', { name: 'Save fund' }));
    await waitFor(() => {
      expect(sent.to(`PUT /funds/${COAST}`)).toEqual([
        expect.objectContaining({ giftsToCapital: true, giftsToCapitalFrom: '2026-07-01' }),
      ]);
    });
  });

  it('can cover every gift, which changes past statements, and shows a refusal there', async () => {
    const problem = 'Gifts can go to the capital only in a fund that keeps some.';
    stubFetch({
      ...page(fund({ keepsCapital: true })),
      ...choices,
      [`PUT /funds/${COAST}`]: refused('Check what you entered.', [
        { field: 'body.giftsToCapital', message: problem },
      ]),
    });
    open(`/funds/${COAST}/change`, manager);
    await screen.findByLabelText('Type');
    expect(screen.queryByText(/statements for past days/)).toBeNull();
    await userEvent.click(box(gifts));
    expect(
      screen.getByText(/into the capital, and statements for past days change too\.$/),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: /^Every gift the fund has had/ }));
    expect(screen.queryByRole('group', { name: /^First day the change covers/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save fund' }));
    const [link] = await screen.findAllByRole('link', { name: problem });
    expect(link?.getAttribute('href')).toBe('#giftsToCapital');
    expect(box(gifts).getAttribute('aria-describedby')).toContain('giftsToCapital-error');
  });
});

describe('the words for a charge and an entry', () => {
  it('say what gifts do to the capital, and since when', () => {
    expect([
      giftsWords({ giftsToCapital: true, giftsToCapitalChangedOn: [] }),
      giftsWords({ giftsToCapital: false, giftsToCapitalChangedOn: ['2026-06-01'] }),
    ]).toEqual([
      'Gifts and Gift Aid add to it',
      'From 1 June 2026, gifts and Gift Aid may be spent',
    ]);
  });

  it('say how each kind of charge is worked out', () => {
    const plain = rule({ toFund: null });
    expect([
      ruleWords({ ...plain, measured: 'start', fromCapital: true }),
      ruleWords({ ...plain, basis: 'gifts', measured: null, countsGiftAid: true, every: 'month' }),
      ruleWords({ ...plain, basis: 'set', rate: null, measured: null, amountMinor: 100_000 }),
      ruleWords({
        ...plain,
        basis: 'set',
        rate: null,
        measured: null,
        amountMinor: 100_000,
        every: 'year',
      }),
    ]).toEqual([
      '1.5% a year of what is in the fund just before the first day, every three months, taken from the capital in a fund that keeps some',
      '1.5% of the gifts that come in, with their Gift Aid, every month',
      '£1,000 a year, in parts every three months',
      '£1,000 once a year',
    ]);
  });

  it('say which way an entry went, and a move of capital went neither', () => {
    const kinds = ['charge', 'loss', 'income', 'charge_in', 'release', 'keep'] as const;
    expect(kinds.map((kind) => entrySum({ kind, amountMinor: 500 }, 'GBP'))).toEqual([
      '£5 out',
      '£5 out',
      '£5 in',
      '£5 in',
      '£5',
      '£5',
    ]);
    expect(entryPart({ kind: 'release', onCapital: false })).toBe('From capital, to spend');
  });
});
