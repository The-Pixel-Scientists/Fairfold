// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Fund Accounting pages, at desktop width, at 320 px wide
// and at 200% zoom (ADR 0006), and at desktop width in the dark scheme, with
// the API's answers stubbed. In console-production they run under the
// production content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

/** Each page loads its code when it is first opened, which a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const GENERAL = uuid(1);
const COAST = uuid(2);
const AWARD = uuid(20);
const MOVE = uuid(30);

/** Every duty at once, which no one person should hold, so each page shows all it can. */
const everything = {
  modules: ['grants', 'funds'],
  permissions: [
    'funds.records.read',
    'funds.funds.manage',
    'funds.uses.manage',
    'funds.moves.request',
    'funds.moves.approve',
  ],
};

const ok = (body: unknown) => ({ status: 200, body });

const year = {
  id: uuid(10),
  name: '2026 to 2027',
  startsOn: '2026-04-01',
  endsOn: '2027-03-31',
  closedAt: null,
  current: true,
};
const lastYear = {
  ...year,
  id: uuid(11),
  name: '2025 to 2026',
  startsOn: '2025-04-01',
  endsOn: '2026-03-31',
  closedAt: '2026-06-01T09:00:00.000Z',
  current: false,
};

const figures = (budgetMinor: number | null, spentMinor = 0, promisedMinor = 0) => ({
  budgetMinor,
  spentMinor,
  promisedMinor,
  freeMinor: budgetMinor === null ? null : budgetMinor - spentMinor - promisedMinor,
});

/** What is left, worked out from a balance copied at the end of last year. */
const left = (start: number, received: number, spent: number, promised: number) => ({
  asAt: '2026-03-31',
  startMinor: start,
  receivedMinor: received,
  spentMinor: spent,
  leftMinor: start + received - spent,
  promisedMinor: promised,
  afterMinor: start + received - spent - promised,
});

const types = [
  {
    key: 'unrestricted',
    label: 'Unrestricted',
    treatment: 'unrestricted',
    description: 'Spend it on anything the foundation is for.',
    archived: false,
  },
  {
    key: 'restricted',
    label: 'Restricted',
    treatment: 'restricted',
    description: 'The donor said what it is for.',
    archived: false,
  },
  { key: 'old', label: 'Appeals', treatment: 'designated', description: '', archived: true },
] as const;
const typeOf = ({ key, label, treatment }: (typeof types)[number]) => ({ key, label, treatment });

const general = {
  id: GENERAL,
  name: 'General fund',
  code: '100',
  type: typeOf(types[0]),
  currency: 'GBP',
  spendBy: null,
  daysLeft: null,
  closedAt: null,
  figures: figures(10_650_000, 9_196_400, 976_000),
  receivedMinor: 5_224_310,
  undatedMinor: 0,
  left: left(11_749_280, 5_224_310, 9_196_400, 976_000),
};
const coast = {
  ...general,
  id: COAST,
  name: 'Coast and Harbour Digital Skills Fund',
  code: '330',
  type: typeOf(types[1]),
  spendBy: '2027-02-28',
  daysLeft: 68,
  figures: figures(5_200_000, 4_175_000, 1_350_000),
  receivedMinor: 0,
  undatedMinor: 120_000,
  // Less than is promised, which is said in words.
  left: left(5_100_000, 0, 4_175_000, 1_470_000),
};
const funds = [coast, general];

const fundList = {
  period: year,
  funds,
  total: 60,
  page: 1,
  pageSize: 25,
  totals: [
    {
      currency: 'GBP',
      ...figures(15_850_000, 13_371_400, 2_326_000),
      undatedMinor: 0,
      receivedMinor: 5_224_310,
      left: {
        leftMinor: 8_702_190,
        promisedMinor: 2_446_000,
        afterMinor: 6_256_190,
        funds: 2,
        without: 58,
      },
    },
  ],
};

const programme = { id: uuid(50), title: 'Digital Inclusion Fund' };
const warned = {
  warnings: ['after_end'],
  reason: 'The donor agreed that the last instalment may be paid late.',
};

const share = (fund: typeof coast | typeof general, amountMinor: number) => ({
  fundId: fund.id,
  fundName: fund.name,
  amountMinor,
  warnings: [] as string[],
  reason: '',
});

const award = {
  id: AWARD,
  name: 'Larkspur Community Hall',
  use: 'grants',
  programme,
  path: `/grants/${AWARD}`,
  currency: 'GBP',
  amountMinor: 850_000,
  allocatedMinor: 850_000,
  state: 'matched',
  closed: false,
  funds: [{ ...share(coast, 600_000), ...warned }, share(general, 250_000)],
};
const payment = {
  id: uuid(21),
  on: '2026-11-28',
  amountMinor: 425_000,
  state: 'spent',
  own: false,
  funds: [share(coast, 300_000), share(general, 125_000)],
};
const awardPage = {
  ...award,
  undatedMinor: 0,
  payments: [payment, { ...payment, id: uuid(22), on: '2027-06-20', state: 'promised', own: true }],
};

const place = (fund: typeof coast | typeof general) => ({
  fundId: fund.id,
  fundName: fund.name,
  periodId: year.id,
  periodName: year.name,
});
const move = {
  id: MOVE,
  from: place(coast),
  to: place(general),
  amountMinor: 500_000,
  currency: 'GBP',
  reason: 'The donor agreed that what is left may go to general costs.',
  warnings: ['from_bound', 'leaves_short'],
  status: 'requested',
  approval: { approvals: 0, requiredApprovals: 1, canDecide: true, canWithdraw: false },
  requestedBy: 'Ada Example',
  createdAt: '2026-12-19T10:24:00.000Z',
  settledBy: null,
  settledAt: null,
};

const settings = {
  types,
  warnDays: 90,
  incomeFundId: GENERAL,
  updatedAt: '2026-12-01T09:00:00.000Z',
};
const periods = { periods: [year, lastYear] };

/** One fund, over its budget and near its last day. */
async function openCoast(page: Page): Promise<void> {
  const record = `GET /console/funds/${COAST}`;
  await stubSignedIn(page, everything, {
    [record]: ok({
      ...coast,
      description: 'One gift over two years.',
      restriction: 'To help people over 16 on the coast get online.',
      donor: { id: uuid(40), name: 'Tideline Trust' },
      uses: ['grants', 'activities'],
      programmes: [programme],
      spendFrom: null,
      createdAt: '2025-04-01T09:00:00.000Z',
      updatedAt: '2026-04-01T09:00:00.000Z',
    }),
    [`${record}/budgets`]: ok({
      currency: 'GBP',
      budgets: [year, lastYear].map((period) => ({
        period,
        setMinor: 5_000_000,
        movedMinor: 200_000,
        note: '',
        figures: coast.figures,
      })),
    }),
    [`${record}/months`]: ok({
      currency: 'GBP',
      budgetMinor: 5_200_000,
      months: [
        { month: '2026-11', receivedMinor: 250_000, spentMinor: 4_175_000, promisedMinor: 0 },
        { month: '2026-12', receivedMinor: 0, spentMinor: 0, promisedMinor: 1_350_000 },
      ],
    }),
    [`${record}/uses`]: ok({
      currency: 'GBP',
      uses: [
        {
          id: AWARD,
          name: award.name,
          programme,
          path: award.path,
          use: 'grants',
          closed: false,
          allocatedMinor: 600_000,
          spentMinor: 300_000,
          promisedMinor: 300_000,
          ...warned,
        },
      ],
      total: 60,
      page: 1,
      pageSize: 25,
    }),
    [`${record}/tasks`]: ok({ tasks: [] }),
    [`${record}/accounts-figures`]: ok({
      currency: 'GBP',
      figures: [
        {
          id: uuid(60),
          asAt: '2026-03-31',
          amountMinor: 5_100_000,
          promisedMinor: 0,
          expectedMinor: 5_080_000,
          note: 'From the year-end accounts.',
          addedBy: 'Ada Example',
          addedAt: '2026-04-24T10:05:00.000Z',
        },
        {
          id: uuid(61),
          asAt: '2025-03-31',
          amountMinor: -20_000,
          promisedMinor: 300_000,
          expectedMinor: null,
          note: '',
          addedBy: null,
          addedAt: '2025-04-24T10:05:00.000Z',
        },
      ],
    }),
    'GET /console/fund-settings': ok(settings),
  });
  await page.goto(`/northfield/funds/${COAST}`);
  await expect(page.getByText('What the donor asked for')).toBeVisible();
}

const states = [
  {
    name: 'the landing page, with everything there is to do',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/funds-overview': ok({
          period: year,
          totals: fundList.totals,
          openFunds: 60,
          todo: {
            awardsUnfunded: 3,
            awardsUneven: 1,
            fundsOver: 1,
            fundsShort: 1,
            fundsEnding: 1,
            fundsUnbudgeted: 2,
            movesWaiting: 1,
          },
          strayIncome: [{ currency: 'GBP', amountMinor: 41_250, gifts: 6 }],
          warnDays: 90,
        }),
        'GET /console/funds': ok(fundList),
        'GET /console/fund-periods': ok(periods),
        'GET /console/fund-settings': ok(settings),
      });
      await page.goto('/northfield/funds');
      await expect(page.getByRole('heading', { name: 'What needs doing' })).toBeVisible();
      await expect(page.getByRole('link', { name: coast.name })).toBeVisible();
    },
  },
  {
    name: 'one fund, over its budget and near its last day',
    open: async (page: Page) => {
      await openCoast(page);
      await expect(page.getByRole('link', { name: award.name })).toBeVisible();
      await expect(page.getByText(/The largest month is/).first()).toBeVisible();
    },
  },
  {
    name: 'copying a balance from the accounts, refused for what is missing',
    open: async (page: Page) => {
      await openCoast(page);
      await page.getByRole('button', { name: 'Add a balance' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Add balance' }).click();
      await expect(dialog.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'the form for a new fund',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/fund-choices': ok({
          types,
          programmes: [programme],
          currencies: ['GBP', 'EUR'],
        }),
      });
      await page.goto('/northfield/funds/new');
      await expect(page.getByRole('button', { name: 'Add fund' })).toBeVisible();
    },
  },
  {
    name: 'the budgets for a period, with one being changed',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/fund-budgets': ok({
          period: year,
          previous: lastYear,
          budgets: funds.map((fund) => ({
            fund: {
              id: fund.id,
              name: fund.name,
              code: fund.code,
              type: fund.type,
              currency: fund.currency,
              closedAt: null,
            },
            setMinor: 5_000_000,
            movedMinor: 200_000,
            note: '',
            figures: fund.figures,
            previousFigures: figures(4_000_000, 4_000_000),
          })),
        }),
        'GET /console/fund-periods': ok(periods),
      });
      await page.goto('/northfield/funds/budgets');
      await page.getByRole('button', { name: `Change for ${coast.name}` }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'the awards and their funds',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/award-funds': ok({
          uses: [
            award,
            { ...award, id: uuid(23), name: 'Mill Lane Arts', state: 'none', funds: [] },
          ],
          total: 60,
          page: 1,
          pageSize: 25,
        }),
      });
      await page.goto('/northfield/funds/awards?show=all');
      await expect(page.getByRole('link', { name: 'Mill Lane Arts' })).toBeVisible();
    },
  },
  {
    name: 'one award, shared between two funds with a warning',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/award-funds/${AWARD}`]: ok(awardPage),
        [`POST /console/award-funds/${AWARD}/check`]: ok({
          funds: [
            { fundId: COAST, warnings: ['after_end', 'over_budget'] },
            { fundId: GENERAL, warnings: [] },
          ],
        }),
        'GET /console/funds': ok({ ...fundList, total: 2 }),
      });
      await page.goto(`/northfield/funds/awards/${AWARD}`);
      await expect(page.getByText('Check these before you save')).toBeVisible();
    },
  },
  {
    name: 'the moves between budgets',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/fund-moves': ok({ moves: [move], total: 1, page: 1, pageSize: 25 }),
      });
      await page.goto('/northfield/funds/moves');
      await expect(page.getByRole('link', { name: '£5,000' })).toBeVisible();
    },
  },
  {
    name: 'a move waiting for a decision',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, { [`GET /console/fund-moves/${MOVE}`]: ok(move) });
      await page.goto(`/northfield/funds/moves/${MOVE}`);
      await expect(page.getByRole('button', { name: 'Approve move' })).toBeVisible();
    },
  },
  {
    name: 'asking for a move, refused for what is missing',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/funds': ok({ ...fundList, total: 2 }),
        'GET /console/fund-periods': ok(periods),
      });
      await page.goto(`/northfield/funds/moves/new?from=${COAST}`);
      await page.getByRole('button', { name: 'Ask for approval' }).click();
      await expect(page.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'the types and periods',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/fund-settings': ok(settings),
        'GET /console/fund-periods': ok(periods),
        'GET /console/funds': ok({ ...fundList, total: 2 }),
      });
      await page.goto('/northfield/funds/settings');
      await expect(page.getByRole('button', { name: 'Add a type' })).toBeVisible();
    },
  },
];

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const state of states) {
      test(`@a11y ${state.name} has no axe violations`, async ({ page }) => {
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
