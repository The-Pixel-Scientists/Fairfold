// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  balance,
  balances,
  coast,
  COAST,
  figures,
  fund,
  fundPage,
  general,
  heldRecord,
  id,
  lastYear,
  left,
  manager,
  ok,
  open,
  period,
  refused,
  session,
  settings,
  stubFetch,
  todo,
  YEAR,
} from './harness.test.tsx';
import { daysLeftWords, usedPercent, usedTone } from './words.ts';

type Todo = Parameters<typeof todo>[0];

const overview = (needs: Todo = {}, openFunds = 2) => ({
  period: period(),
  totals: openFunds === 0 ? [] : fundPage([]).totals,
  openFunds,
  todo: todo(needs),
  strayIncome: [] as { currency: string; amountMinor: number; gifts: number }[],
  warnDays: 90,
});

const landing = (needs: Todo = {}) => ({
  'GET /funds-overview': ok(overview(needs)),
  'GET /funds?show=open': ok(fundPage([coast(), general()])),
  'GET /fund-periods': ok({ periods: [period(), lastYear] }),
  'GET /fund-settings': ok(settings),
});

const budgets = {
  currency: 'GBP',
  budgets: [
    {
      period: period(),
      setMinor: 200_000,
      movedMinor: 0,
      note: 'Agreed in March.',
      updatedAt: '2026-04-01T09:00:00.000Z',
      figures: figures(200_000, 150_000, 80_000),
    },
    {
      period: { ...lastYear, closedAt: '2026-06-01T09:00:00.000Z' },
      setMinor: 150_000,
      movedMinor: 0,
      note: '',
      updatedAt: '2026-04-01T09:00:00.000Z',
      figures: figures(150_000, 150_000),
    },
  ],
};

const record = (value = fund()) => ({
  [`GET /funds/${COAST}`]: ok(value),
  [`GET /funds/${COAST}/budgets`]: ok(budgets),
  [`GET /funds/${COAST}/months?period=${YEAR}`]: ok({
    currency: 'GBP',
    budgetMinor: 200_000,
    months: [
      { month: '2026-05', receivedMinor: 90_000, spentMinor: 150_000, promisedMinor: 0 },
      { month: '2026-06', receivedMinor: 0, spentMinor: 0, promisedMinor: 80_000 },
    ],
  }),
  [`GET /funds/${COAST}/uses`]: ok({
    currency: 'GBP',
    uses: [],
    total: 0,
    page: 1,
    pageSize: 25,
  }),
  [`GET /funds/${COAST}/tasks`]: ok({ tasks: [] }),
  ...heldRecord(COAST),
  'GET /fund-settings': ok(settings),
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the landing page', () => {
  it('says what needs doing, the most pressing first, and links to each', async () => {
    stubFetch(landing({ fundsOver: 1, awardsUnfunded: 3, movesWaiting: 2 }));
    open('/funds', manager);
    const steps = within(await screen.findByRole('region', { name: 'What needs doing' }));
    expect(steps.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/funds?show=over',
      '/funds/moves?status=requested',
      '/funds/awards?show=none',
    ]);
    expect(steps.getByText('3 awards or projects with no fund')).toBeTruthy();
  });

  it('shows what each fund has left, and says in words when it is over', async () => {
    stubFetch(landing());
    open('/funds', session());
    const row = within(await screen.findByRole('row', { name: /Coast fund/ }));
    expect(row.getByText('£300 over')).toBeTruthy();
    expect(row.getByText('68 days left')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'What needs doing' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add a fund' })).toBeNull();
  });

  it('asks the server for a filter, and keeps it in the address', async () => {
    const sent = stubFetch({
      ...landing(),
      'GET /funds?show=closed': ok(fundPage([])),
    });
    open('/funds', session());
    await userEvent.selectOptions(await screen.findByLabelText('Show'), 'closed');
    expect(await screen.findByText('No funds match.')).toBeTruthy();
    expect(window.location.search).toBe('?show=closed');
    expect(sent.to('GET /funds?show=closed')).toHaveLength(1);
  });

  it('starts an organisation with no funds at its first period', async () => {
    stubFetch({
      ...landing(),
      'GET /funds-overview': ok(overview({}, 0)),
      'GET /funds?show=open': ok({ ...fundPage([]), period: null, totals: [] }),
      'GET /fund-periods': ok({ periods: [] }),
    });
    open('/funds', manager);
    const first = await screen.findByRole('link', { name: 'Add your first period' });
    expect(first.getAttribute('href')).toBe('/funds/settings');
  });

  it('is refused to someone who may not read funds', async () => {
    stubFetch({});
    open('/funds', { ...session(), permissions: [] });
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('a fund', () => {
  it('shows what the donor asked for, its last day and its months for the period in hand', async () => {
    stubFetch(record());
    open(`/funds/${COAST}`, session());
    expect(await screen.findByText('What the donor asked for')).toBeTruthy();
    expect(screen.getByText('68 days left to spend this fund')).toBeTruthy();
    expect(
      await screen.findByText(
        '£1,500 spent and £800 still to pay. The largest month is May 2026, at £1,500.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close fund' })).toBeNull();
  });

  it('gives no warning of a last day further off than the organisation asked for', async () => {
    stubFetch({ ...record(), 'GET /fund-settings': ok({ ...settings, warnDays: 30 }) });
    open(`/funds/${COAST}`, session());
    await screen.findByText('What the donor asked for');
    expect(screen.queryByText('68 days left to spend this fund')).toBeNull();
  });

  it('sends a budget in pence, then shows the new figures', async () => {
    const saved = figures(250_000, 150_000, 80_000);
    let reads = 0;
    const sent = stubFetch({
      ...record(),
      [`GET /funds/${COAST}`]: () => {
        reads += 1;
        return ok(fund(reads > 1 ? { figures: saved } : {}));
      },
      [`PUT /funds/${COAST}/budgets/${YEAR}`]: ok({
        ...budgets,
        budgets: [{ ...budgets.budgets[0], setMinor: 250_000, figures: saved }, budgets.budgets[1]],
      }),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Change\s*for 2026 to 2027$/ }),
    );
    const dialog = within(screen.getByRole('dialog'));
    const amount = dialog.getByLabelText('Budget');
    await userEvent.clear(amount);
    await userEvent.click(dialog.getByRole('button', { name: 'Save budget' }));
    expect(dialog.getAllByText('Enter an amount from 0 to 1,000,000,000.')).toHaveLength(2);
    await userEvent.type(amount, '2,500');
    await userEvent.click(dialog.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByText('Budget for 2026 to 2027 saved.')).toBeTruthy();
    expect(sent.to(`PUT /funds/${COAST}/budgets/${YEAR}`)).toEqual([
      { amountMinor: 250_000, note: 'Agreed in March.' },
    ]);
    const life = within(screen.getByRole('region', { name: 'Over its whole life' }));
    expect(await life.findByText('£200')).toBeTruthy();
  });

  it('counts promises with no date once, over its whole life', async () => {
    stubFetch(record(fund({ undatedMinor: 5_000 })));
    open(`/funds/${COAST}`, manager);
    const life = within(await screen.findByRole('region', { name: 'Over its whole life' }));
    expect(life.getByText('Agreed, not paid. £50 of it has no payment date yet')).toBeTruthy();
  });

  it('leaves the budget of a closed period alone', async () => {
    stubFetch(record());
    open(`/funds/${COAST}`, manager);
    await screen.findByRole('button', { name: /^Change\s*for 2026 to 2027$/ });
    expect(screen.queryByRole('button', { name: /for 2025 to 2026$/ })).toBeNull();
  });

  it('closes, says so, and says why when it cannot', async () => {
    const answers = [
      refused('A move is waiting for approval. Settle it first.'),
      ok(fund({ closedAt: '2026-12-22T09:00:00.000Z' })),
    ];
    stubFetch({
      ...record(),
      [`POST /funds/${COAST}/close`]: () => answers.shift() ?? refused('Asked too often.'),
    });
    open(`/funds/${COAST}`, manager);
    const close = await screen.findByRole('button', { name: 'Close fund' });
    await userEvent.click(close);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'A move is waiting for approval. Settle it first.',
    );
    await userEvent.click(close);
    expect(await screen.findByRole('button', { name: 'Open again' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Move money' })).toBeNull();
  });
});

describe('what is left in a fund', () => {
  it('asks for a balance from the accounts, and works out nothing without one', async () => {
    stubFetch(record());
    open(`/funds/${COAST}`, session());
    const region = within(await screen.findByRole('region', { name: 'What is left' }));
    expect(await region.findByText('No balance has been added yet.')).toBeTruthy();
    expect(region.queryByRole('group')).toBeNull();
    expect(region.queryByRole('button', { name: 'Add a balance' })).toBeNull();
  });

  it('says in words how the accounts differ and when more is promised than is left', async () => {
    stubFetch({
      ...record(fund({ left: left({ promisedMinor: 600_000, afterMinor: -50_000 }) })),
      [`GET /funds/${COAST}/accounts-figures`]: ok(balances([balance()])),
    });
    open(`/funds/${COAST}`, session());
    const region = within(await screen.findByRole('region', { name: 'What is left' }));
    expect(region.getByText('£5,500')).toBeTruthy();
    expect(region.getByText('Short by')).toBeTruthy();
    expect(await region.findByText('£120 less in the accounts')).toBeTruthy();
  });

  it('sends a balance in pence, then shows what is left', async () => {
    let reads = 0;
    const sent = stubFetch({
      ...record(),
      [`GET /funds/${COAST}`]: () => {
        reads += 1;
        return ok(fund(reads > 1 ? { left: left() } : {}));
      },
      [`POST /funds/${COAST}/accounts-figures`]: ok(balances([balance()])),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a balance' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Add balance' }));
    expect(dialog.getAllByText('Enter a day that is not in the future.').length).toBeGreaterThan(0);
    await userEvent.type(dialog.getByLabelText('Day'), '30');
    await userEvent.type(dialog.getByLabelText('Month'), '11');
    await userEvent.type(dialog.getByLabelText('Year'), '2026');
    await userEvent.type(dialog.getByLabelText('Balance'), '4,500');
    await userEvent.click(dialog.getByRole('button', { name: 'Add balance' }));
    expect(await screen.findByText('Balance added.')).toBeTruthy();
    expect(sent.to(`POST /funds/${COAST}/accounts-figures`)).toEqual([
      {
        asAt: '2026-11-30',
        amountMinor: 450_000,
        overdrawn: false,
        promisedMinor: 0,
        capitalMinor: null,
        leftOut: [],
        note: '',
      },
    ]);
    expect(await screen.findByText('Left now')).toBeTruthy();
  });

  it('takes out a balance once the member is sure', async () => {
    const sent = stubFetch({
      ...record(fund({ left: left() })),
      [`GET /funds/${COAST}/accounts-figures`]: ok(balances([balance()])),
      [`POST /funds/${COAST}/accounts-figures/${balance().id}/remove`]: ok(balances()),
    });
    open(`/funds/${COAST}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Take out/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Take it out' }));
    expect(await screen.findByText('Balance for 30 November 2026 taken out.')).toBeTruthy();
    expect(await screen.findByText('No balance has been added yet.')).toBeTruthy();
    expect(sent.to(`POST /funds/${COAST}/accounts-figures/${balance().id}/remove`)).toHaveLength(1);
  });

  it('says on the landing page what of the money left is to spend, where some of it is capital', async () => {
    const list = (afterMinor: number) => {
      const found = overview();
      const sums = { leftMinor: 408_162_274, promisedMinor: 29_800_000, afterMinor };
      return {
        ...landing(),
        'GET /funds-overview': ok({
          ...found,
          totals: found.totals.map((total) => ({
            ...total,
            left: { ...sums, funds: 2, without: 0 },
          })),
        }),
      };
    };
    stubFetch(list(29_174_856));
    open('/funds', manager);
    expect(
      await screen.findByText('£291,748.56 of it to spend, less capital and promises'),
    ).toBeTruthy();
    cleanup();
    stubFetch(list(378_362_274));
    open('/funds', manager);
    expect(await screen.findByText('£3,783,622.74 once promises are paid')).toBeTruthy();
  });

  it('says on the landing page what came in with no fund', async () => {
    stubFetch({
      ...landing(),
      'GET /funds-overview': ok({
        ...overview({ fundsShort: 1 }),
        strayIncome: [{ currency: 'GBP', amountMinor: 45_000, gifts: 3 }],
      }),
    });
    open('/funds', manager);
    const steps = within(await screen.findByRole('region', { name: 'What needs doing' }));
    expect(steps.getByText('1 fund with more promised than is left')).toBeTruthy();
    expect(steps.getByText('£450 came in with no fund')).toBeTruthy();
    expect(steps.getByText(/^3 gifts\. Choose a fund/)).toBeTruthy();
  });
});

describe('Gift Aid with no fund', () => {
  it('is not called a gift', async () => {
    stubFetch({
      ...landing(),
      'GET /funds-overview': ok({
        ...overview(),
        strayIncome: [{ currency: 'GBP', amountMinor: 2_500, gifts: 0 }],
      }),
    });
    open('/funds', manager);
    expect(await screen.findByText(/^None of it is a gift/)).toBeTruthy();
  });
});

describe('adding a fund', () => {
  const choices = {
    'GET /fund-choices': ok({ types: settings.types, programmes: [], currencies: ['GBP'] }),
  };

  it('sends what was entered and opens the new fund', async () => {
    const sent = stubFetch({
      ...record(),
      ...choices,
      'POST /funds': { ...ok(fund()), status: 201 },
    });
    open('/funds/new', manager);
    await userEvent.type(await screen.findByLabelText('Name'), 'Coast fund');
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'gift');
    await userEvent.click(screen.getByRole('button', { name: 'Add fund' }));
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/funds/${COAST}`);
    });
    expect(sent.to('POST /funds')).toEqual([
      expect.objectContaining({ name: 'Coast fund', typeKey: 'gift', currency: 'GBP' }),
    ]);
  });

  it('puts what is wrong in the summary and beside the field', async () => {
    stubFetch({
      ...choices,
      'POST /funds': refused('Check what you entered.', [
        { field: 'body.name', message: 'Enter a name for the fund.' },
      ]),
    });
    open('/funds/new', manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Add fund' }));
    const [link] = await screen.findAllByRole('link', { name: 'Enter a name for the fund.' });
    expect(link?.getAttribute('href')).toBe('#name');
  });
});

describe('the words and measures for a budget', () => {
  it('counts days either side of a last day', () => {
    expect([2, 1, 0, -1].map(daysLeftWords)).toEqual([
      '2 days left',
      '1 day left',
      'Today',
      '1 day ago',
    ]);
  });

  it('has no share of a budget that is not set, and says when one is over', () => {
    expect(usedPercent(figures(null, 100))).toBeNull();
    expect(usedPercent(figures(200, 150, 80))).toBe(115);
    expect(usedTone(figures(200, 150, 80))).toBe('danger');
  });
});

describe('the budgets of a period', () => {
  it('downloads every figure with two decimal places, and a fund overspent as a number below zero', async () => {
    const row = (fundId: string, name: string, code: string | null, change: object) => ({
      fund: {
        id: fundId,
        name,
        code,
        type: { key: 'gift', label: 'Named gift', treatment: 'restricted' },
        currency: 'GBP',
        closedAt: null,
      },
      note: '',
      updatedAt: '2026-04-01T09:00:00.000Z',
      previousFigures: null,
      ...change,
    });
    stubFetch({
      'GET /fund-budgets': ok({
        period: period(),
        previous: null,
        budgets: [
          row(COAST, 'Coast Fund', 'CF', {
            setMinor: 12_597_820,
            movedMinor: -750_000,
            figures: figures(11_847_820, 12_000_000, 281_820),
          }),
          row(id(3), 'Young People’s Fund', null, {
            setMinor: 4_750_000,
            movedMinor: 0,
            figures: figures(4_750_000, 5, 0),
          }),
        ],
      }),
      'GET /fund-periods': ok({ periods: [period()] }),
      'POST /list-downloads': ok({ id: id(95) }),
    });
    const saved: Blob[] = [];
    // jsdom has neither, and the page's own code needs the rest of URL as it is.
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => {
        saved.push(blob);
        return 'blob:budgets';
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    open('/funds/budgets', session(['funds.funds.manage', 'platform.lists.download']));
    await userEvent.click(await screen.findByRole('button', { name: /^Download CSV/ }));
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    const lines = ((await saved[0]?.text()) ?? '').replace(/^\uFEFF/u, '').split('\r\n');
    expect(lines[0]).toBe(
      'Fund,Code,Type,Currency,Budget set,Moved,Budget now,Spent,Promised,Free,Budget before,Spent before',
    );
    expect(lines[1]).toBe(
      'Coast Fund,CF,Named gift,GBP,125978.20,-7500.00,118478.20,120000.00,2818.20,-4340.00,,',
    );
    expect(lines[2]).toBe(
      'Young People’s Fund,,Named gift,GBP,47500.00,0.00,47500.00,0.05,0.00,47499.95,,',
    );
  });
});
