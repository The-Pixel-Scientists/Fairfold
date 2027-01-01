// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for Activities at desktop width, at 320 px wide and at 200%
// zoom (ADR 0006), and at desktop width in the dark scheme, with the API's
// answers stubbed. In console-production they run under the production
// content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

/** Each page loads its code when it is first opened, which a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PROJECT = uuid(1);
const PURCHASE = uuid(20);
const CONTRACT = uuid(30);
const FRAMEWORK = uuid(60);

/** Every duty at once, so each page shows all it can. */
const everything = {
  modules: ['grants', 'dca', 'funds', 'impact', 'finance'],
  permissions: [
    'dca.records.read',
    'dca.projects.manage',
    'dca.buying.manage',
    'dca.purchases.approve',
    'dca.settings.manage',
    'funds.records.read',
    'funds.uses.manage',
    'impact.frameworks.read',
    'impact.results.manage',
  ],
};

const ok = (body: unknown) => ({ status: 200, body });

const word = (key: string, label: string) => ({ key, label });
const kept = (key: string, label: string, more: object = {}) => ({
  key,
  label,
  archived: false,
  ...more,
});

const staff = word('staff', 'Staff time');
const services = word('services', 'Services and consultants');
const online = word('online', 'Getting people online');
const ada = { membershipId: uuid(50), name: 'Ada Example' };
const bright = { id: uuid(40), name: 'Larkspur Community Print and Signwriting Co-operative' };
const swift = { id: uuid(41), name: 'Swift Signs' };
const place = { id: PROJECT, reference: 'P-007', name: 'Harbour hub', closed: false };
const page60 = { total: 60, page: 1, pageSize: 25 };

const settings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  words: {
    kinds: [
      kept('delivery', 'Service or programme'),
      { ...kept('event', 'Event'), archived: true },
    ],
    stages: [
      kept('planned', 'Planned', { phase: 'before' }),
      kept('running', 'Running', { phase: 'during' }),
    ],
    teamRoles: [kept('delivery', 'Delivery')],
    partnerRoles: [kept('adviser', 'Advises')],
    costCategories: [
      kept('staff', 'Staff time', { support: false }),
      kept('services', 'Services and consultants', { support: false }),
      kept('governance', 'Governance', { support: true }),
    ],
    activities: [
      kept('online', 'Getting people online', { description: 'Devices and patient help.' }),
    ],
    supportKinds: [kept('advice', 'Advice')],
  },
  buyingRules: [
    { fromMinor: 0, quotes: 1, approval: false, note: '' },
    { fromMinor: 100_000, quotes: 3, approval: true, note: 'Ask someone local.' },
  ],
  programmeActivities: [{ programmeId: uuid(70), activityKey: 'online' }],
  warnDays: 30,
};

const choices = {
  staff: [ada],
  currencies: ['GBP'],
  frameworks: [{ id: FRAMEWORK, name: 'Digital skills' }],
  programmes: [{ id: uuid(70), title: 'Warm Rooms' }],
  nextReference: 'P-008',
  payments: true,
  funds: true,
};

const figures = {
  budgetMinor: 1_000_000,
  spentMinor: 900_000,
  promisedMinor: 250_000,
  leftMinor: -150_000,
};
const months = [
  { month: '2026-11', spentMinor: 500_000, promisedMinor: 0 },
  { month: '2026-12', spentMinor: 400_000, promisedMinor: 100_000 },
  { month: '2027-01', spentMinor: 0, promisedMinor: 150_000 },
];

const row = {
  id: PROJECT,
  reference: 'P-007',
  name: 'Harbour hub',
  kind: word('delivery', 'Service or programme'),
  stage: { ...word('running', 'Running'), phase: 'during' },
  activity: online,
  lead: ada,
  startsOn: '2026-04-01',
  endsOn: null,
  currency: 'GBP',
  figures,
  next: { name: 'First course ends', dueOn: '2026-11-30', late: true },
  milestonesLate: 1,
  closedAt: null,
};

const project = {
  ...row,
  summary: 'A drop-in hub on the harbour, open five days a week.',
  closeNote: '',
  frameworks: [{ id: FRAMEWORK, name: 'Digital skills' }],
  frameworkIds: [FRAMEWORK],
  milestones: [
    {
      id: uuid(2),
      name: 'Hub opens',
      dueOn: '2026-05-01',
      doneOn: '2026-05-03',
      note: 'Two days late, for the electrician.',
      late: false,
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
    {
      id: uuid(3),
      name: 'First course ends',
      dueOn: '2026-11-30',
      doneOn: null,
      note: '',
      late: true,
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
  ],
  team: [
    {
      id: uuid(4),
      member: ada,
      role: word('delivery', 'Delivery'),
      fromOn: '2026-04-01',
      toOn: null,
    },
  ],
  partners: [
    {
      id: uuid(5),
      party: swift,
      role: word('adviser', 'Advises'),
      note: 'Meets the team each month.',
      fromOn: null,
      toOn: null,
    },
  ],
  budgetSetAt: '2026-06-01T09:00:00.000Z',
  budget: [
    { id: uuid(6), category: staff, description: 'Two part-time staff', amountMinor: 1_000_000 },
  ],
  categories: [
    { category: staff, figures: { ...figures, promisedMinor: 0, leftMinor: 100_000 } },
    {
      category: services,
      figures: { budgetMinor: null, spentMinor: 0, promisedMinor: 250_000, leftMinor: null },
    },
  ],
  months,
  documents: [
    {
      id: uuid(7),
      title: 'Lease',
      fileId: uuid(8),
      fileName: 'lease.pdf',
      bytes: 20_480,
      addedBy: 'Ada Example',
      addedAt: '2026-04-02T09:00:00.000Z',
    },
  ],
  counts: { purchases: 1, contracts: 1, costs: 2, support: 1 },
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-06-01T09:00:00.000Z',
};

const purchaseRow = {
  id: PURCHASE,
  project: place,
  title: 'Printed guides',
  category: services,
  currency: 'GBP',
  estimateMinor: 300_000,
  neededBy: '2027-01-15',
  state: 'waiting',
  quotes: 2,
  quotesWanted: 3,
  supplier: null,
  amountMinor: null,
  createdAt: '2026-12-01T09:00:00.000Z',
};
const quote = {
  id: uuid(21),
  supplier: bright,
  amountMinor: 250_000,
  receivedOn: '2026-12-02',
  validUntil: '2027-01-31',
  note: 'Printed on recycled paper.',
  warnings: ['few_quotes'],
};
const purchase = {
  ...purchaseRow,
  need: 'Five hundred guides, in large print.',
  rule: settings.buyingRules[1],
  quoteList: [
    quote,
    {
      ...quote,
      id: uuid(22),
      supplier: swift,
      amountMinor: 290_000,
      warnings: ['few_quotes', 'not_cheapest'],
    },
  ],
  approvals: [
    {
      id: uuid(25),
      quoteId: uuid(22),
      supplier: swift,
      amountMinor: 290_000,
      quotesHeld: 2,
      quotesWanted: 3,
      warnings: ['few_quotes', 'not_cheapest'],
      reason: 'They deliver, and the others do not.',
      status: 'requested',
      approvals: 0,
      requiredApprovals: 1,
      canDecide: true,
      canWithdraw: false,
      requestedBy: 'Grace Example',
      createdAt: '2026-12-04T09:00:00.000Z',
      settledBy: null,
      settledAt: null,
    },
  ],
  contract: null,
  cancelReason: '',
  updatedAt: '2026-12-04T09:00:00.000Z',
  documents: [],
};

const contractRow = {
  id: CONTRACT,
  reference: 'C-003',
  title: 'Evening tutors',
  supplier: bright,
  project: place,
  category: services,
  currency: 'GBP',
  valueMinor: 350_000,
  paidMinor: 100_000,
  startsOn: '2026-06-10',
  endsOn: '2027-01-31',
  noticeBy: '2027-01-01',
  renews: false,
  state: 'ending',
  nextPayment: { dueOn: '2026-12-01', amountMinor: 150_000, late: true },
};
const payment = {
  id: uuid(31),
  description: 'On signing',
  dueOn: '2026-06-10',
  amountMinor: 100_000,
  state: 'paid',
  paidOn: '2026-06-12',
  reference: 'BACS-9',
  late: false,
  cameBackOn: null,
  byHand: true,
  updatedAt: '2026-06-01T09:00:00.000Z',
};
const contract = {
  ...contractRow,
  purchase: { id: PURCHASE, title: 'Evening tutors' },
  signedOn: '2026-06-01',
  noticeDays: 30,
  warnings: ['over_budget'],
  reason: 'The trustees agreed the overspend.',
  endedOn: null,
  endNote: '',
  payments: [
    payment,
    {
      ...payment,
      id: uuid(32),
      description: '',
      dueOn: '2026-12-01',
      amountMinor: 150_000,
      state: 'planned',
      paidOn: null,
      reference: null,
      late: true,
      byHand: false,
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
  ],
  unplannedMinor: 100_000,
  viaPayments: true,
  documents: [],
  createdAt: '2026-06-01T09:00:00.000Z',
  updatedAt: '2026-06-01T09:00:00.000Z',
};

const support = {
  id: uuid(80),
  grantee: bright,
  grant: { id: uuid(81), title: 'Warm Rooms' },
  project: { id: PROJECT, name: 'Harbour hub' },
  kind: word('advice', 'Advice'),
  givenOn: '2026-12-10',
  updatedAt: '2026-06-01T09:00:00.000Z',
  minutes: 90,
  givenBy: ada,
  note: 'Went through their budget.',
};

const reportFigures = {
  directMinor: 8_128_100,
  institutionsMinor: 4_350_000,
  individualsMinor: 0,
  supportMinor: 1_911_523,
  totalMinor: 14_389_623,
};
const year = { startsOn: '2026-04-01', endsOn: '2027-03-31' };
const before = { startsOn: '2025-04-01', endsOn: '2026-03-31' };
const report = {
  year,
  before,
  years: [year, before],
  currency: 'GBP',
  activities: [
    {
      ...online,
      description: 'Devices and patient help.',
      now: reportFigures,
      before: reportFigures,
      grants: 6,
      projects: 3,
    },
    {
      key: null,
      label: 'No charitable activity yet',
      description: '',
      now: reportFigures,
      before: reportFigures,
      grants: 1,
      projects: 0,
    },
  ],
  totals: { now: reportFigures, before: reportFigures },
  shared: [
    {
      id: uuid(90),
      name: 'Audit fee',
      amountMinor: 900_000,
      basis: 'all',
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
  ],
  unsharedMinor: 0,
  leftOut: [{ currency: 'EUR', directMinor: 120_000, grantsMinor: 0 }],
  support: { times: 9, grantees: 4, minutes: 540 },
  unplaced: { projects: 1, programmes: 2 },
};

const forms = {
  'GET /console/activity-settings': ok(settings),
  'GET /console/activity-choices': ok(choices),
  'GET /console/project-choices': ok({
    projects: [{ id: PROJECT, reference: 'P-007', name: 'Harbour hub', currency: 'GBP' }],
  }),
};

const landing = {
  ...forms,
  'GET /console/activities-overview': ok({
    openProjects: 7,
    totals: [{ ...figures, currency: 'GBP', projects: 7 }],
    currency: 'GBP',
    months,
    todo: {
      projectsLate: 1,
      projectsOver: 1,
      projectsUnbudgeted: 1,
      projectsUnreported: 1,
      purchasesQuoting: 1,
      purchasesWaiting: 1,
      purchasesApproved: 1,
      contractsEnding: 1,
      contractsOver: 1,
      contractsLate: 1,
      contractsUnapproved: 0,
    },
    coming: [
      {
        kind: 'milestone',
        id: uuid(3),
        recordId: PROJECT,
        title: 'First course ends',
        about: 'Harbour hub',
        on: '2026-11-30',
        late: true,
        amountMinor: null,
        currency: null,
      },
      {
        kind: 'payment',
        id: uuid(32),
        recordId: CONTRACT,
        title: 'Second term',
        about: 'Evening tutors',
        on: '2027-01-10',
        late: false,
        amountMinor: 150_000,
        currency: 'GBP',
      },
    ],
    warnDays: 30,
  }),
  'GET /console/projects': ok({
    ...page60,
    projects: [row, { ...row, id: uuid(9), name: 'Coast path guides', next: null }],
    totals: [{ ...figures, currency: 'GBP', projects: 60 }],
  }),
};

const oneProject = {
  ...forms,
  [`GET /console/projects/${PROJECT}`]: ok(project),
  [`GET /console/projects/${PROJECT}/costs`]: ok({
    ...page60,
    costs: [
      {
        id: uuid(10),
        category: staff,
        description: 'Hub wages',
        spentOn: '2026-12-04',
        amountMinor: 364_600,
        reference: 'JNL-44',
        recordedBy: 'Ada Example',
        voided: false,
      },
      {
        id: uuid(11),
        category: staff,
        description: 'Hub wages',
        spentOn: '2026-12-04',
        amountMinor: 364_600,
        reference: null,
        recordedBy: 'Ada Example',
        voided: true,
      },
    ],
    currency: 'GBP',
  }),
  [`GET /console/projects/${PROJECT}/tasks`]: ok({ tasks: [], assignable: [ada] }),
  'GET /console/purchases': ok({ ...page60, purchases: [purchaseRow] }),
  'GET /console/supplier-contracts': ok({ ...page60, contracts: [contractRow] }),
  'GET /console/grantee-support': ok({ ...page60, support: [support], minutes: 90, grantees: 1 }),
  'GET /console/award-funds': ok({ uses: [], total: 1, page: 1, pageSize: 50 }),
  [`GET /console/award-funds/${PROJECT}`]: ok({
    id: PROJECT,
    name: 'Harbour hub',
    use: 'activities',
    programme: null,
    path: `/activities/projects/${PROJECT}`,
    currency: 'GBP',
    amountMinor: 1_150_000,
    allocatedMinor: 0,
    state: 'none',
    closed: false,
    funds: [],
    undatedMinor: 0,
    updatedAt: '1970-01-01T00:00:00.000Z',
    payments: [],
  }),
  'GET /console/project-outcomes': ok({
    name: 'Harbour hub',
    frameworks: [
      {
        id: FRAMEWORK,
        name: 'Digital skills',
        archived: false,
        indicators: [
          {
            id: uuid(61),
            name: 'Learners who finish',
            outcome: 'People gain skills',
            unit: 'people',
            unitLabel: '',
            currency: null,
            value: 41,
            resultCount: 1,
            latestPeriodEnd: '2026-09-30',
          },
        ],
      },
    ],
    results: [
      {
        id: uuid(62),
        frameworkId: FRAMEWORK,
        indicatorId: uuid(61),
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        value: 41,
        evidenceCount: 1,
      },
    ],
    more: 0,
  }),
};

const states = [
  {
    name: 'Activities, with something of every kind to do',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, landing);
      await page.goto('/northfield/activities');
      await expect(page.getByText('1 project is over budget')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Coast path guides' })).toBeVisible();
    },
  },
  {
    name: 'one project, with its outcomes and its funds',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, oneProject);
      await page.goto(`/northfield/activities/projects/${PROJECT}`);
      await expect(page.getByText('Learners who finish').first()).toBeVisible();
      await expect(page.getByText('No fund has been chosen for this project yet.')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Evening tutors' })).toBeVisible();
    },
  },
  {
    name: "a project's budget being changed",
    open: async (page: Page) => {
      await stubSignedIn(page, everything, oneProject);
      await page.goto(`/northfield/activities/projects/${PROJECT}`);
      await page.getByRole('button', { name: 'Change the budget' }).click();
      await page.getByRole('button', { name: 'Add a line' }).click();
      await page.getByRole('button', { name: 'Save budget' }).click();
      await expect(page.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'the form for a project, refused for what is missing',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, forms);
      await page.goto('/northfield/activities/projects/new');
      await page.getByRole('button', { name: 'Add project' }).click();
      await expect(page.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'what is being bought',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/purchases': ok({
          ...page60,
          purchases: [
            purchaseRow,
            { ...purchaseRow, id: uuid(23), title: 'Signs', state: 'ready' },
          ],
        }),
      });
      await page.goto('/northfield/activities/buying');
      await expect(page.getByRole('link', { name: 'Signs' })).toBeVisible();
    },
  },
  {
    name: 'a purchase to approve, with what the checks found',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/purchases/${PURCHASE}`]: ok(purchase),
      });
      await page.goto(`/northfield/activities/buying/${PURCHASE}`);
      await expect(page.getByRole('button', { name: 'Approve supplier' })).toBeVisible();
    },
  },
  {
    name: 'every contract',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/supplier-contracts': ok({ ...page60, contracts: [contractRow] }),
      });
      await page.goto('/northfield/activities/contracts');
      await expect(page.getByRole('link', { name: 'Evening tutors' })).toBeVisible();
    },
  },
  {
    name: 'one contract, ending soon with a late payment',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/supplier-contracts/${CONTRACT}`]: ok(contract),
      });
      await page.goto(`/northfield/activities/contracts/${CONTRACT}`);
      await expect(page.getByRole('button', { name: /^Ask Payments/ })).toBeVisible();
    },
  },
  {
    name: 'the form for a contract, refused for what is missing',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, forms);
      await page.goto('/northfield/activities/contracts/new');
      await page.getByRole('button', { name: 'Record contract' }).click();
      await expect(page.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'help given to grantees',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, oneProject);
      await page.goto('/northfield/activities/support');
      await expect(page.getByText('Went through their budget.')).toBeVisible();
    },
  },
  {
    name: 'the report on charitable activities',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, { 'GET /console/activity-report': ok(report) });
      await page.goto('/northfield/activities/report');
      await expect(page.getByText('Audit fee').first()).toBeVisible();
    },
  },
  {
    name: 'the settings',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, forms);
      await page.goto('/northfield/activities/settings');
      await expect(page.getByRole('button', { name: 'Add a rule' })).toBeVisible();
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
