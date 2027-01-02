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
const RULE = uuid(70);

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
  updatedAt: '2026-04-01T09:00:00.000Z',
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
const left = (
  start: number,
  received: number,
  spent: number,
  promised: number,
  capital: number | null = null,
) => ({
  asAt: '2026-03-31',
  startMinor: start,
  receivedMinor: received,
  investedMinor: 0,
  chargedMinor: 0,
  chargesInMinor: 0,
  spentMinor: spent,
  leftMinor: start + received - spent,
  keepsCapital: capital !== null,
  capitalMinor: capital,
  promisedMinor: promised,
  afterMinor: start + received - spent - promised - (capital ?? 0),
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
  left: {
    ...left(5_100_000, 0, 4_175_000, 1_470_000, 500_000),
    startMinor: 5_109_000,
    investedMinor: 10_000,
    chargedMinor: 19_000,
  },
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
  updatedAt: '1970-01-01T00:00:00.000Z',
  funds: [share(coast, 300_000), share(general, 125_000)],
};
const awardPage = {
  ...award,
  undatedMinor: 0,
  updatedAt: '2026-11-01T09:00:00.000Z',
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

const named = ({ id, name }: { id: string; name: string }) => ({ id, name });

/** 1.5% a year of what is held, every three months, paid to the general fund. */
const rule = {
  id: RULE,
  name: 'Administration',
  currency: 'GBP',
  basis: 'held',
  rate: 150,
  amountMinor: null,
  measured: 'end',
  countsGiftAid: false,
  every: 'quarter',
  fromCapital: false,
  toFund: named(general),
  archived: false,
  updatedAt: '2026-04-01T09:00:00.000Z',
};
const setRule = {
  ...rule,
  id: uuid(71),
  name: 'Yearly review',
  basis: 'set',
  rate: null,
  amountMinor: 25_000,
  measured: null,
  every: 'year',
  toFund: null,
};
const chargeRules = {
  rules: [
    { ...rule, funds: 12 },
    { ...setRule, funds: 0 },
    { ...rule, id: uuid(72), name: 'Old administration', rate: 100, archived: true, funds: 1 },
  ],
  funds: funds.map((fund) => ({ ...named(fund), currency: 'GBP', latestFigure: '2026-12-31' })),
  currencies: ['GBP', 'EUR'],
};
const quarter = { from: '2026-04-01', to: '2026-06-30' };
const fundCharges = {
  currency: 'GBP',
  charges: [
    {
      id: uuid(73),
      rule,
      startsOn: '2026-04-01',
      endsOn: null,
      ends: ['2026-06-30', '2026-09-30'],
      next: { from: '2026-07-01', to: '2026-09-30' },
      updatedAt: '2026-04-01T09:00:00.000Z',
    },
    {
      id: uuid(74),
      rule: { ...rule, id: uuid(72), name: 'Old administration', archived: true },
      startsOn: '2025-04-01',
      endsOn: '2026-03-31',
      ends: ['2026-03-31', '2026-06-30'],
      next: null,
      updatedAt: '2026-04-01T09:00:00.000Z',
    },
  ],
  rules: [setRule],
};
const due = {
  fundChargeId: uuid(73),
  fund: named(coast),
  currency: 'GBP',
  rule,
  from: '2026-07-01',
  to: '2026-09-30',
  baseMinor: 925_000,
  workedMinor: 3_469,
  givenBack: null,
  latestFigure: '2026-03-31',
  latestFigurePaidTo: '2026-12-31',
};
const dueCharges = {
  today: '2026-12-22',
  due: [
    due,
    // Nothing to work it out from yet.
    {
      ...due,
      fundChargeId: uuid(75),
      fund: named(general),
      baseMinor: null,
      workedMinor: null,
      latestFigure: null,
    },
  ],
};

const entry = {
  id: uuid(80),
  kind: 'charge',
  on: '2026-07-06',
  amountMinor: 19_000,
  onCapital: false,
  note: 'Lowered for the first quarter, as agreed.',
  charge: { name: rule.name, ...quarter, baseMinor: 5_100_000, workedMinor: 19_125 },
  otherFund: named(general),
  leftOut: true,
  addedBy: 'Ada Example',
  addedAt: '2026-07-06T09:00:00.000Z',
};
const plainEntry = { ...entry, note: '', charge: null, otherFund: null, leftOut: false };
const entries = {
  currency: 'GBP',
  entries: [
    entry,
    { ...plainEntry, id: uuid(81), kind: 'gain', onCapital: true, amountMinor: 10_000 },
    { ...plainEntry, id: uuid(82), kind: 'release', amountMinor: 50_000 },
    { ...plainEntry, id: uuid(83), kind: 'charge_in', otherFund: named(general), addedBy: null },
  ],
};

const statement = {
  fund: {
    ...named(coast),
    restriction: 'To help people over 16 on the coast get online.',
    donor: 'Tideline Trust',
    keepsCapital: true,
  },
  currency: 'GBP',
  from: '2026-04-01',
  to: '2026-11-30',
  opening: { totalMinor: 5_100_000, capitalMinor: 490_000 },
  lines: [
    { kind: 'gain', totalMinor: 10_000, capitalMinor: 10_000 },
    { kind: 'spent', totalMinor: -4_175_000, capitalMinor: 0 },
    { kind: 'charge', totalMinor: -19_000, capitalMinor: 0 },
    { kind: 'difference', totalMinor: 9_000, capitalMinor: 0 },
  ],
  closing: { totalMinor: 925_000, capitalMinor: 500_000 },
  differences: [{ on: '2026-09-30', totalMinor: 9_000 }],
  charges: [
    { on: '2026-07-06', name: rule.name, ...quarter, amountMinor: 16_500 },
    { on: '2026-08-01', name: 'Legal advice', from: null, to: null, amountMinor: 2_500 },
  ],
  awards: [
    {
      id: AWARD,
      name: award.name,
      programme: programme.title,
      awardedOn: '2026-10-01',
      awardMinor: 600_000,
      paidMinor: 300_000,
      toPayMinor: 300_000,
    },
    {
      id: uuid(24),
      name: null,
      programme: null,
      awardedOn: '2026-05-01',
      awardMinor: 3_875_000,
      paidMinor: 3_875_000,
      toPayMinor: 0,
    },
  ],
  promisedMinor: 300_000,
  freeMinor: 125_000,
};

const donorViews = {
  views: [
    {
      id: uuid(90),
      fund: named(coast),
      donor: 'Tideline Trust',
      answer: 'declined',
      on: '2026-10-12',
      note: 'They would like it to go to groups further along the coast.',
      latest: true,
      addedBy: 'Ada Example',
      addedAt: '2026-10-12T09:00:00.000Z',
    },
    {
      id: uuid(91),
      fund: named(coast),
      donor: 'Greta Example',
      answer: 'suggested',
      on: '2025-10-12',
      note: '',
      latest: false,
      addedBy: null,
      addedAt: '2025-10-12T09:00:00.000Z',
    },
  ],
  funds: [{ ...named(coast), donor: 'Tideline Trust', asked: true }],
};

/** One award, shared between two funds with a warning. */
async function openAward(page: Page): Promise<void> {
  await stubSignedIn(page, everything, {
    [`GET /console/award-funds/${AWARD}`]: ok(awardPage),
    [`GET /console/award-funds/${AWARD}/donor-views`]: ok(donorViews),
    [`POST /console/award-funds/${AWARD}/check`]: ok({
      funds: [
        { fundId: COAST, warnings: ['after_end', 'over_budget', 'donor_declined'] },
        { fundId: GENERAL, warnings: [] },
      ],
    }),
    'GET /console/funds': ok({ ...fundList, total: 2 }),
  });
  await page.goto(`/northfield/funds/awards/${AWARD}`);
  await expect(page.getByText('Check these before you save')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What the donor said' })).toBeVisible();
}

/** What is due to be charged, and the organisation's own charges. */
async function openCharges(page: Page): Promise<void> {
  await stubSignedIn(page, everything, {
    'GET /console/fund-charges-due': ok(dueCharges),
    'GET /console/fund-charge-rules': ok(chargeRules),
  });
  await page.goto('/northfield/funds/charges');
  await expect(page.getByRole('heading', { name: 'Due now' })).toBeVisible();
}

/** One fund, over its budget and near its last day, or another page about it. */
async function openCoast(page: Page, under = ''): Promise<void> {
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
      keepsCapital: true,
      giftsToCapital: false,
      giftsToCapitalChangedOn: ['2026-06-01'],
      askDonor: true,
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
        updatedAt: '2026-04-01T09:00:00.000Z',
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
          capitalMinor: 490_000,
          leftOutMinor: -19_000,
          leftOut: 1,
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
          capitalMinor: null,
          leftOutMinor: 0,
          leftOut: 0,
          expectedMinor: null,
          note: '',
          addedBy: null,
          addedAt: '2025-04-24T10:05:00.000Z',
        },
      ],
      keepsCapital: true,
    }),
    [`${record}/entries`]: ok(entries),
    [`${record}/charges`]: ok(fundCharges),
    [`${record}/statement`]: ok(statement),
    'GET /console/fund-periods': ok(periods),
    'GET /console/fund-charge-rules': ok(chargeRules),
    'GET /console/fund-settings': ok(settings),
  });
  await page.goto(`/northfield/funds/${COAST}${under}`);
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
            chargesDue: 2,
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
      await expect(page.getByText('Not in the accounts yet')).toBeVisible();
      await expect(page.getByText('Old administration', { exact: true })).toBeVisible();
    },
  },
  {
    name: 'recording a charge on a fund, refused for what is missing',
    open: async (page: Page) => {
      await openCoast(page);
      await page.getByRole('button', { name: 'Record an entry' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('What is it?').selectOption('charge');
      await expect(dialog.getByLabel('Fund it is paid to')).toBeVisible();
      await dialog.getByRole('button', { name: 'Record entry' }).click();
      await expect(dialog.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'putting a charge on a fund, refused for what is missing',
    open: async (page: Page) => {
      await openCoast(page);
      await page.getByRole('button', { name: 'Put a charge on this fund' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Put it on this fund' }).click();
      await expect(dialog.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: "a donor's statement of a fund",
    open: async (page: Page) => {
      await openCoast(page, '/statement?from=2026-04-01&to=2026-11-30');
      await expect(page.getByText('A person', { exact: true })).toBeVisible();
    },
  },
  {
    name: 'the charges, with one ticked and changed without a reason',
    open: async (page: Page) => {
      await openCharges(page);
      await page.getByRole('checkbox', { name: /^Take Administration from Coast/ }).click();
      await page.getByLabel(/^Amount for Coast/).fill('30');
      await page.getByRole('button', { name: 'Take these charges' }).click();
      await expect(page.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'adding a charge, refused for what is missing',
    open: async (page: Page) => {
      await openCharges(page);
      await page.getByRole('button', { name: 'Add a charge' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Add charge' }).click();
      await expect(dialog.getByText('There is a problem')).toBeVisible();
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
            updatedAt: '2026-04-01T09:00:00.000Z',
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
    open: openAward,
  },
  {
    name: 'recording what a donor said, refused for what is missing',
    open: async (page: Page) => {
      await openAward(page);
      await page.getByRole('button', { name: 'Record what the donor said' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Record it' }).click();
      await expect(dialog.getByText('There is a problem')).toBeVisible();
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
