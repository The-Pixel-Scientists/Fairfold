// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for Fundraising at desktop width, at 320 px wide and at 200%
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

const GIFT = uuid(1);
const CAMPAIGN = uuid(2);
const PROMISE = uuid(3);
const ASK = uuid(4);
const LEGACY = uuid(5);
const CLAIM = uuid(6);
const LETTER = uuid(7);
const SOURCE = uuid(8);
const DEPOSIT = uuid(9);
const ADA = uuid(10);

/** Every duty at once, so each page shows all it can. */
const everything = {
  modules: ['fundraising', 'funds'],
  permissions: [
    'fundraising.records.read',
    'fundraising.gifts.manage',
    'fundraising.campaigns.manage',
    'fundraising.claims.manage',
    'fundraising.settings.manage',
    'crm.records.manage',
    'platform.tasks.use',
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

const ada = { id: ADA, name: 'Ada Example', kind: 'person' };
const trust = {
  id: uuid(11),
  name: 'The Larkspur and District Community Charitable Trust',
  kind: 'organisation',
};
const sam = { membershipId: uuid(50), name: 'Sam Example' };
const winter = { id: CAMPAIGN, name: 'Warm Winter' };
const general = { id: uuid(60), name: 'General fund' };
const estate = { id: LEGACY, name: 'Estate of a synthetic person' };
const transfer = word('transfer', 'Bank transfer');
const stamp = '2026-12-01T09:00:00.000Z';
const page60 = { total: 60, page: 1, pageSize: 25 };
const pounds = (amountMinor: number) => ({ currency: 'GBP', amountMinor });

const settings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  words: {
    campaignKinds: [kept('appeal', 'Appeal'), { ...kept('event', 'Event'), archived: true }],
    askKinds: [kept('trust', 'Trust or foundation')],
    askStages: [
      kept('asked', 'Asked', { outcome: 'open', likelihood: 40 }),
      kept('won', 'Said yes', { outcome: 'won', likelihood: 100 }),
    ],
    legacyStages: [
      kept('told', 'Told about it', { outcome: 'open' }),
      kept('paid', 'Paid in full', { outcome: 'paid' }),
    ],
    methods: [kept('transfer', 'Bank transfer'), kept('cash', 'Cash')],
  },
  letters: [
    {
      key: 'thank_you',
      name: 'Thank you',
      subject: 'Thank you for your gift',
      body: 'Dear {{greeting}},\n\nThank you for giving {{amount}}.\n\n{{gifts}}',
    },
  ],
  giftAid: {
    charityName: 'Northfield Foundation',
    wordingOne: 'I want to Gift Aid this donation to {{charity}}.',
    wordingAll: 'I want to Gift Aid every donation I make to {{charity}}.',
  },
  receipts: { templateKey: null, thanks: false },
  smallDonations: { on: true, methods: ['cash'], collections: [] },
  contactPurposes: ['supporter_news'],
  thankDays: 14,
  warnDays: 30,
  lateDays: 7,
  lapseMonths: 18,
};

const choices = {
  campaigns: [{ ...winter, parentId: null, currency: 'GBP', fundId: general.id }],
  funds: [general],
  staff: [sam],
  currencies: ['GBP', 'EUR'],
  base: 'GBP',
  today: '2026-12-22',
  mayAddPeople: true,
  purposes: [word('supporter_news', 'News for supporters')],
};

const forms = {
  'GET /console/fundraising-settings': ok(settings),
  'GET /console/fundraising-choices': ok(choices),
};

const giftRow = {
  id: GIFT,
  donor: ada,
  estate: null,
  receivedOn: '2026-12-10',
  amountMinor: 5_000,
  currency: 'GBP',
  method: transfer,
  reference: 'BACS 104',
  campaign: winter,
  fund: general,
  aid: 'undeclared',
  thanked: false,
  voidReason: null,
};
const gifts = {
  ...page60,
  gifts: [
    giftRow,
    { ...giftRow, id: uuid(12), donor: trust, aid: 'none', thanked: true, amountMinor: 1_500_000 },
    { ...giftRow, id: uuid(13), donor: null, estate, aid: 'none', thanked: null },
    { ...giftRow, id: uuid(14), donor: null, reference: null, campaign: null, thanked: null },
    { ...giftRow, id: uuid(15), aid: 'none', voidReason: 'refunded' },
  ],
  totals: [pounds(300_000), { currency: 'EUR', amountMinor: 2_000 }],
};

const campaignRow = {
  ...winter,
  parent: null,
  kind: word('appeal', 'Appeal'),
  startsOn: '2026-10-20',
  endsOn: '2026-12-20',
  currency: 'GBP',
  targetMinor: 1_800_000,
  raisedMinor: 900_000,
  promisedMinor: 50_000,
  gifts: 140,
  donors: 120,
  lead: sam,
  appeals: 1,
  over: true,
  closedAt: null,
};
const appeal = {
  ...campaignRow,
  id: uuid(16),
  name: 'Warm Winter letter',
  parent: winter,
  appeals: 0,
  over: false,
  targetMinor: null,
};

const askRow = {
  id: ASK,
  name: 'Three years of the minibus',
  party: trust,
  kind: word('trust', 'Trust or foundation'),
  stage: { ...word('asked', 'Asked'), outcome: 'open' },
  stageSince: '2026-11-01',
  amountMinor: 4_000_000,
  currency: 'GBP',
  likelihood: 40,
  decisionOn: '2026-12-01',
  owner: sam,
  nextStep: 'Ring to check the bid arrived',
  nextOn: '2026-12-10',
  late: true,
  receivedMinor: 0,
};

const promiseRow = {
  id: PROMISE,
  kind: 'regular',
  donor: ada,
  amountMinor: 2_000,
  currency: 'GBP',
  frequency: 'monthly',
  method: word('standing_order', 'Standing order'),
  startsOn: '2026-10-01',
  endsOn: null,
  campaign: winter,
  state: 'missed',
  receivedMinor: 4_000,
  missedMinor: 2_000,
  next: { dueOn: '2027-01-01', amountMinor: 2_000 },
};

const legacyRow = {
  id: LEGACY,
  estateName: estate.name,
  donor: null,
  contact: trust,
  share: 'residue',
  stage: { ...word('told', 'Told about it'), outcome: 'open' },
  toldOn: '2026-02-01',
  estimateMinor: 4_800_000,
  currency: 'GBP',
  receivedMinor: 3_000_000,
  expectedOn: '2026-12-01',
  late: true,
};

const letterRow = {
  id: LETTER,
  donor: ada,
  way: 'email',
  status: 'failed',
  subject: 'Thank you for your gift',
  sentOn: '2026-12-12',
  gifts: 1,
  receipt: false,
  by: sam,
};

const declaration = {
  id: uuid(20),
  donorId: ADA,
  way: 'spoken',
  givenOn: '2026-12-01',
  giftId: null,
  fromOn: '2022-12-01',
  wording: 'I want to Gift Aid every donation I make to Northfield Foundation.',
  person: {
    title: 'Ms',
    firstName: 'Ada',
    lastName: 'Example',
    house: '14',
    address: 'Example Street, Exampleton',
    postcode: 'ZZ1 1ZZ',
    overseas: false,
  },
  confirmedOn: null,
  endedOn: null,
  keepUntil: null,
  recordedAt: stamp,
  updatedAt: stamp,
};

const claimRow = {
  id: CLAIM,
  number: 7,
  status: 'draft',
  toOn: '2026-12-22',
  gifts: 60,
  donors: 48,
  donationsMinor: 292_000,
  adjustmentMinor: 2_500,
  taxMinor: 70_500,
  smallMinor: 20_000,
  sentOn: null,
  settledOn: null,
  receivedMinor: null,
};
const claimLine = {
  id: uuid(30),
  giftId: GIFT,
  donorId: ADA,
  donor: 'Ms Ada Example',
  givenOn: '2026-12-10',
  donationMinor: 5_000,
  overseas: true,
  givesBack: false,
};

const supporterRow = {
  supporter: ada,
  gifts: 4,
  givenMinor: 20_000,
  thisYearMinor: 5_000,
  lastGiftOn: '2026-12-10',
  regular: true,
  declared: false,
  mayEmail: true,
};

const website = { id: SOURCE, name: 'Website donations' };
const service = {
  ...website,
  kind: 'stripe',
  accountName: null,
  practice: true,
  madeUp: false,
  status: 'stopped',
  problem: 'key_refused',
  startOn: '2026-10-01',
  method: word('platform', 'Online giving page'),
  campaign: winter,
  fund: general,
  recordsKnown: true,
  receipts: true,
  readTo: stamp,
  checkedAt: stamp,
  waiting: 9,
  updatedAt: stamp,
};
const giftBrief = { id: GIFT, donor: ada, receivedOn: '2026-12-10', ...pounds(5_000) };
const nobody = {
  donor: null,
  by: 'none',
  promiseId: null,
  same: null,
  campaign: null,
  fund: null,
};
const paymentRow = {
  id: uuid(100),
  platform: 'stripe',
  source: website,
  kind: 'payment',
  status: 'waiting',
  takenOn: '2026-12-10',
  ...pounds(5_000),
  feeMinor: 95,
  payerName: 'Oona Example',
  payerEmail: 'oona.with-a-long-address@example.org',
  detail: 'In memory of a synthetic person who learned to swim at the old pier',
  reference: 'txn_3SyntheticReference0001',
  gift: null,
  payout: { id: DEPOSIT, on: '2026-12-15', coming: false },
  beforeStart: false,
  match: { ...nobody, donor: ada, by: 'email', promiseId: PROMISE, campaign: winter },
  back: null,
};
const refund = {
  ...paymentRow,
  id: uuid(101),
  kind: 'refund',
  amountMinor: -5_000,
  payerName: '',
  payerEmail: '',
  detail: '',
  match: null,
  back: { effect: 'take_out', gift: giftBrief, leftMinor: 0, claimed: true },
};
const payments = {
  ...page60,
  payments: [
    paymentRow,
    { ...paymentRow, id: uuid(102), takenOn: '2026-12-09', match: { ...nobody, same: giftBrief } },
    { ...paymentRow, id: uuid(103), takenOn: '2026-12-08', match: { ...nobody, by: 'several' } },
    refund,
  ],
  connected: true,
};
const depositRow = {
  id: DEPOSIT,
  kind: 'payout',
  platform: 'stripe',
  source: website,
  arrivedOn: '2026-12-15',
  ...pounds(4_810),
  reference: 'STRIPE',
  state: 'open',
  gifts: 1,
  waiting: 1,
};
const handed = {
  ...depositRow,
  id: uuid(104),
  kind: 'paid_in',
  platform: null,
  source: null,
  reference: '',
  state: 'matched',
  waiting: 0,
};

const landing = {
  'GET /console/fundraising-overview': ok({
    currency: 'GBP',
    today: '2026-12-22',
    year: { startsOn: '2026-04-01', endsOn: '2027-03-31' },
    raisedMinor: 1_500_000,
    lastYearToDateMinor: 1_000_000,
    gifts: 120,
    donors: 80,
    newDonors: 13,
    months: [
      { month: '2026-04', amountMinor: 900_000, yearBeforeMinor: 600_000 },
      { month: '2026-12', amountMinor: 600_000, yearBeforeMinor: 400_000 },
      { month: '2027-01', amountMinor: 0, yearBeforeMinor: 200_000 },
    ],
    methods: [
      { method: transfer, amountMinor: 1_200_000, gifts: 90 },
      { method: word('cash', 'Cash'), amountMinor: 300_000, gifts: 30 },
    ],
    regular: { givers: 12, yearlyMinor: 288_000 },
    pipeline: { asks: 1, amountMinor: 4_000_000, likelyMinor: 1_600_000 },
    legacies: { open: 1, toComeMinor: 1_800_000 },
    giftAid: { readyGifts: 60, readyTaxMinor: 70_500 },
    campaigns: [campaignRow, appeal],
    todo: {
      toThank: 12,
      thanksLate: 2,
      unnamed: 3,
      missed: 1,
      asksLate: 1,
      legaciesLate: 1,
      campaignsOver: 1,
      unconfirmed: 2,
      undeclared: 40,
      lettersFailed: 1,
      paymentsToCheck: 9,
      sourcesStopped: 1,
    },
    coming: [
      {
        kind: 'decision',
        recordId: ASK,
        title: askRow.name,
        about: trust.name,
        on: '2026-12-01',
        late: true,
        ...pounds(4_000_000),
      },
      {
        kind: 'campaign_end',
        recordId: CAMPAIGN,
        title: winter.name,
        about: '',
        on: '2027-01-05',
        late: false,
        amountMinor: null,
        currency: null,
      },
    ],
    warnDays: 30,
  }),
};

const thanks = {
  ...forms,
  'GET /console/supporter-thanks': ok({
    ...page60,
    donors: [
      {
        donor: ada,
        greeting: 'Ada',
        gifts: [1, 2, 3, 4].map((n) => ({
          id: uuid(70 + n),
          receivedOn: `2026-12-0${String(n)}`,
          ...pounds(5_000),
          campaign: winter.name,
        })),
        late: true,
        first: true,
        people: [{ id: ADA, name: ada.name }],
      },
      {
        donor: trust,
        greeting: trust.name,
        gifts: [{ id: uuid(80), receivedOn: '2026-12-10', ...pounds(90_000), campaign: null }],
        late: false,
        first: false,
        people: [],
      },
    ],
    organisation: 'Northfield Foundation',
  }),
};

const sources = {
  'GET /console/promised-gifts': ok({
    ...page60,
    promises: [
      promiseRow,
      {
        ...promiseRow,
        id: uuid(17),
        kind: 'pledge',
        donor: trust,
        frequency: null,
        amountMinor: 600_000,
        state: 'on_track',
        missedMinor: 0,
      },
    ],
    yearly: [pounds(288_000)],
    missed: [pounds(2_000)],
  }),
  'GET /console/fundraising-asks': ok({
    ...page60,
    asks: [askRow, { ...askRow, id: uuid(18), late: false, amountMinor: null }],
    stages: [
      { stage: word('asked', 'Asked'), asks: 2, amountMinor: 4_000_000, likelyMinor: 1_600_000 },
      { stage: word('talking', 'Talking'), asks: 1, amountMinor: 900_000, likelyMinor: 540_000 },
    ],
    currency: 'GBP',
  }),
  'GET /console/legacies': ok({ ...page60, legacies: [legacyRow], toCome: [pounds(1_800_000)] }),
  'GET /console/gifts': ok(gifts),
};

const checked = {
  ...forms,
  'GET /console/gift-imports': ok({
    imports: [{ id: uuid(90), fileName: 'giving-page-november.csv', gifts: 44, at: stamp }],
  }),
  'POST /console/gift-imports/check': ok({
    rows: [
      { donor: ada, by: 'email', duplicate: false, promiseId: PROMISE },
      { donor: ada, by: 'name', duplicate: true, promiseId: null },
      { donor: null, by: 'none', duplicate: false, promiseId: null },
    ],
  }),
};

const list = (name: string, path: string, key: string, body: unknown, shown: string) => ({
  name,
  open: async (page: Page) => {
    await stubSignedIn(page, everything, { ...forms, [`GET /console/${key}`]: ok(body) });
    await page.goto(`/northfield/fundraising/${path}`);
    await expect(page.getByText(shown).first()).toBeVisible();
  },
});

/** What a giving site's file and the services need, for the forms about payments. */
const services = {
  ...forms,
  'GET /console/payment-sources': ok({ sources: [service], canKeepKeys: true }),
  'GET /console/payment-files': ok({
    files: [{ id: uuid(105), fileName: 'november.csv', platform: 'enthuse', taken: 44, at: stamp }],
  }),
  'GET /console/gifts-to-pay-in': ok({
    gifts: [giftRow, { ...giftRow, id: uuid(106), donor: null, amountMinor: 900 }],
    fromSites: [{ giftId: giftRow.id, platform: 'enthuse', feeMinor: 95, giftAidMinor: 1_250 }],
    more: true,
    since: '2026-06-25',
    smallSince: '2024-04-06',
    older: 3,
  }),
};

/** A form sent with nothing in it, so what it asks for shows. */
const form = (name: string, path: string, submit: string) => ({
  name: `${name}, sent empty`,
  open: async (page: Page) => {
    await stubSignedIn(page, everything, { ...services, ...sources });
    await page.goto(`/northfield/fundraising/${path}`);
    await page.getByRole('button', { name: submit }).click();
    await expect(page.getByText('There is a problem')).toBeVisible();
  },
});

const states = [
  {
    name: 'the landing page',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, landing);
      await page.goto('/northfield/fundraising');
      await expect(
        page.getByText('2 supporters have waited too long for a thank-you'),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: askRow.name })).toBeVisible();
    },
  },
  list(
    'the supporters',
    'supporters',
    'supporters',
    {
      ...page60,
      supporters: [
        supporterRow,
        { ...supporterRow, supporter: trust, regular: false, mayEmail: null, lastGiftOn: null },
      ],
      currency: 'GBP',
      givenMinor: 900_000,
    },
    trust.name,
  ),
  list(
    'a supporter',
    `supporters/${ADA}`,
    `supporters/${ADA}`,
    {
      ...supporterRow,
      currency: 'GBP',
      firstGiftOn: '2024-12-01',
      years: [
        { startsOn: '2025-04-01', amountMinor: 15_000, gifts: 3 },
        { startsOn: '2026-04-01', amountMinor: 5_000, gifts: 1 },
      ],
      recentGifts: gifts.gifts,
      promises: [promiseRow],
      asks: [askRow],
      legacies: [legacyRow],
      declarations: [declaration, { ...declaration, id: uuid(21), endedOn: '2026-12-10' }],
      letters: [letterRow],
      contact: [
        {
          personId: ADA,
          name: ada.name,
          purpose: 'News for supporters',
          email: true,
          post: false,
          phone: false,
          sms: false,
        },
      ],
      undeclaredTaxMinor: 1_250,
    },
    'News for supporters',
  ),
  list('the gifts', 'gifts', 'gifts', gifts, estate.name),
  list(
    'a gift',
    `gifts/${GIFT}`,
    `gifts/${GIFT}`,
    {
      ...giftRow,
      restriction: 'For the hall roof.',
      source: { kind: 'promise', id: PROMISE, name: '£20 every month' },
      benefitMinor: 500,
      giftAidBar: null,
      taxMinor: 1_250,
      claimBy: '2031-03-31',
      declarationId: null,
      claim: null,
      smallClaims: [],
      givenBack: null,
      givenBackOn: null,
      payment: null,
      deposit: null,
      replaces: null,
      replacedBy: null,
      thanksWanted: true,
      letters: [
        { id: LETTER, way: 'print', sentOn: '2026-12-12', status: 'printed', receipt: false },
      ],
      note: 'By phone.',
      importName: 'giving-page-november.csv',
      recordedBy: sam,
      recordedAt: stamp,
      updatedAt: stamp,
      voidedBy: null,
      voidedAt: null,
      fixed: false,
    },
    'For the hall roof.',
  ),
  form('a new gift', 'gifts/new', 'Record gift'),
  {
    name: 'a file of gifts, checked',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, checked);
      await page.goto('/northfield/fundraising/gifts/import');
      const lines = [
        'Date,Name,Email,Amount,Reference',
        '10/12/2026,Ada Example,ada@example.org,20.00,GP-1',
        '10/12/2026,Ada Example,,20.00,GP-2',
        '10/12/2026,Robin Example,robin@example.org,20.00,GP-3',
        'soon,Nobody,,5.00,GP-4',
      ];
      await page.getByLabel('CSV file').setInputFiles({
        name: 'giving-page-december.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(lines.join('\n')),
      });
      await page.getByLabel('How they were paid').selectOption('Cash');
      await page.getByRole('button', { name: 'Check the file' }).click();
      await expect(page.getByText('Looks recorded already')).toBeVisible();
    },
  },
  {
    name: 'the payments, with some chosen',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        ...services,
        'GET /console/gift-payments': ok(payments),
      });
      await page.goto('/northfield/fundraising/payments');
      await page.getByLabel('Choose £50 on 10 December 2026').first().check();
      await expect(page.getByRole('button', { name: 'Record 1 gift' })).toBeVisible();
      await expect(page.getByText('More than one person has this name')).toBeVisible();
    },
  },
  form('a giving site’s file', 'payments/file', 'Read the file'),
  {
    name: 'a giving site’s file, looked over',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, services);
      await page.goto('/northfield/fundraising/payments/file');
      const lines = [
        'Donation Reference,Donation Date,Donor Name,Donation Amount,Gift Aid Amount,Fee,Payment Reference,Payment Date',
        'D1,01/12/2026,Ada Example,20.00,5.00,0.60,P7,08/12/2026',
        'D2,soon,Robin Example,10.00,,0.30,P7,08/12/2026',
      ];
      await page.getByLabel('CSV file').setInputFiles({
        name: 'december.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(lines.join('\n')),
      });
      await page.getByLabel('How they were paid').selectOption('Bank transfer');
      await page.getByRole('button', { name: 'Read the file' }).click();
      await expect(page.getByRole('button', { name: 'Take in 1 row' })).toBeVisible();
    },
  },
  list(
    'the money in the bank',
    'bank',
    'deposits',
    { ...page60, deposits: [depositRow, handed] },
    'Gifts paid in together',
  ),
  list(
    'a payout',
    `bank/${DEPOSIT}`,
    `deposits/${DEPOSIT}`,
    {
      ...depositRow,
      listed: true,
      parts: [
        { kind: 'payment', count: 1, amountMinor: 5_000 },
        { kind: 'fee', count: 1, amountMinor: -95 },
        { kind: 'unlisted', count: 1, amountMinor: -95 },
      ],
      payments: [paymentRow, { ...paymentRow, id: uuid(107), status: 'recorded', gift: giftBrief }],
      handed: [giftRow],
      stays: 'A payout is the service’s own record, so it stays.',
    },
    '1 payment in it to check',
  ),
  form('gifts paid in together', 'bank/pay-in', 'Pay them in'),
  {
    name: 'the payment services',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, services);
      await page.goto('/northfield/fundraising/payment-services');
      await expect(page.getByRole('link', { name: website.name })).toBeVisible();
    },
  },
  form('a new payment service', 'payment-services/new', 'Connect it'),
  list(
    'a payment service that stopped',
    `payment-services/${SOURCE}`,
    `payment-sources/${SOURCE}`,
    service,
    'No payments are coming in from it',
  ),
  {
    name: 'the regular gifts and pledges',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, { ...forms, ...sources });
      await page.goto('/northfield/fundraising/promises');
      await expect(page.getByText('Payment missed').first()).toBeVisible();
    },
  },
  {
    name: 'a regular gift',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        ...sources,
        [`GET /console/promised-gifts/${PROMISE}`]: ok({
          ...promiseRow,
          fund: general,
          ask: null,
          note: 'Set up at the open evening.',
          stoppedOn: null,
          stopReason: '',
          dates: [
            { dueOn: '2026-11-01', amountMinor: 2_000, state: 'paid' },
            { dueOn: '2026-12-01', amountMinor: 2_000, state: 'missed' },
            { dueOn: '2027-01-01', amountMinor: 2_000, state: 'coming' },
          ],
          planned: [],
          gifts: 2,
          waivedMinor: 2_000,
          recordedBy: sam,
          recordedAt: stamp,
          updatedAt: stamp,
        }),
      });
      await page.goto(`/northfield/fundraising/promises/${PROMISE}`);
      await expect(page.getByText('£20 has not come in')).toBeVisible();
    },
  },
  form('a new promise', 'promises/new', 'Record promise'),
  {
    name: 'the legacies',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, { ...forms, ...sources });
      await page.goto('/northfield/fundraising/legacies');
      await expect(page.getByRole('link', { name: estate.name })).toBeVisible();
    },
  },
  {
    name: 'a legacy',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        ...sources,
        [`GET /console/legacies/${LEGACY}`]: ok({
          ...legacyRow,
          campaign: null,
          fund: general,
          note: 'The house has been sold.',
          gifts: 1,
          closedOn: null,
          recordedBy: sam,
          recordedAt: stamp,
          updatedAt: stamp,
        }),
      });
      await page.goto(`/northfield/fundraising/legacies/${LEGACY}`);
      await expect(page.getByText('The house has been sold.')).toBeVisible();
    },
  },
  form('a new legacy', 'legacies/new', 'Record legacy'),
  list(
    'the campaigns',
    'campaigns',
    'fundraising-campaigns',
    { ...page60, campaigns: [campaignRow, appeal] },
    appeal.name,
  ),
  {
    name: 'a campaign',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        ...sources,
        [`GET /console/fundraising-campaigns/${CAMPAIGN}`]: ok({
          ...campaignRow,
          summary: 'Heating and hot meals through the halls.',
          fund: general,
          closeNote: '',
          children: [appeal],
          months: [
            { month: '2026-10', amountMinor: 300_000 },
            { month: '2026-11', amountMinor: 0 },
            { month: '2026-12', amountMinor: 600_000 },
          ],
          asksOpen: 1,
          asksMinor: 1_000_000,
          counted: true,
          createdBy: sam,
          createdAt: stamp,
          updatedAt: stamp,
        }),
      });
      await page.goto(`/northfield/fundraising/campaigns/${CAMPAIGN}`);
      await expect(page.getByText('Its last day has passed')).toBeVisible();
    },
  },
  form('a new campaign', 'campaigns/new', 'Add campaign'),
  {
    name: 'the pipeline',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, { ...forms, ...sources });
      await page.goto('/northfield/fundraising/asks');
      await expect(page.getByRole('link', { name: askRow.name }).first()).toBeVisible();
    },
  },
  {
    name: 'an ask',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        ...forms,
        ...sources,
        [`GET /console/fundraising-asks/${ASK}`]: ok({
          ...askRow,
          campaign: winter,
          fund: general,
          note: 'Their limit is £40,000.',
          gifts: 0,
          promises: [],
          counted: false,
          closedOn: null,
          createdBy: sam,
          createdAt: stamp,
          updatedAt: stamp,
        }),
        [`GET /console/fundraising-asks/${ASK}/tasks`]: ok({ tasks: [], assignable: [sam] }),
      });
      await page.goto(`/northfield/fundraising/asks/${ASK}`);
      await expect(page.getByText('Something here is late')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add a task' })).toBeVisible();
    },
  },
  form('a new ask', 'asks/new', 'Add ask'),
  list(
    'Gift Aid',
    'gift-aid',
    'gift-aid',
    {
      charityName: '',
      ready: {
        gifts: 60,
        donationsMinor: 292_000,
        taxMinor: 73_000,
        adjustmentMinor: 2_500,
        claimBy: '2027-03-31',
      },
      held: ['undeclared', 'benefit'].map((standing) => ({
        standing,
        gifts: 40,
        donors: 30,
        donationsMinor: 100_000,
        taxMinor: 25_000,
      })),
      declarations: { donors: 90, unconfirmed: 2 },
      claims: [
        claimRow,
        {
          ...claimRow,
          id: uuid(31),
          number: 6,
          status: 'settled',
          sentOn: '2026-10-01',
          settledOn: '2026-10-20',
          receivedMinor: 70_500,
        },
      ],
    },
    'The donor got too much back',
  ),
  list(
    'the small cash donations',
    'gift-aid/small-donations',
    'small-donations',
    {
      on: true,
      draft: { id: CLAIM, number: 7, updatedAt: stamp },
      years: [
        {
          taxYear: 2026,
          startsOn: '2026-04-06',
          endsOn: '2027-04-05',
          claimBy: '2029-04-05',
          gifts: 9,
          eligibleMinor: 86_700,
          unbankedGifts: 2,
          unbankedMinor: 2_500,
          giftAidMinor: 2_580_000,
          limitMinor: 800_000,
          claimedMinor: 0,
          draftMinor: 0,
          canClaimMinor: 86_700,
          taxMinor: 21_675,
        },
      ],
    },
    '2026 to 2027',
  ),
  form('a new declaration', 'gift-aid/declarations/new', 'Record declaration'),
  list(
    'a claim',
    `gift-aid/claims/${CLAIM}`,
    `gift-aid-claims/${CLAIM}`,
    {
      ...claimRow,
      ratePercent: 20,
      charityName: 'Northfield Foundation',
      firstGiftOn: '2026-06-01',
      overseas: 1,
      hmrcReference: null,
      note: 'Check the two from abroad.',
      lines: [
        claimLine,
        { ...claimLine, id: uuid(32), donor: null, overseas: false, givesBack: true },
      ],
      small: [
        {
          taxYear: 2026,
          gifts: 9,
          donationsMinor: 25_000,
          givenBackMinor: 5_000,
        },
      ],
      linesTotal: 61,
      page: 1,
      pageSize: 50,
      updatedAt: stamp,
    },
    'Tax to give back',
  ),
  {
    name: 'who to thank',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, thanks);
      await page.goto('/northfield/fundraising/thanks');
      await page.getByLabel(`Choose ${ada.name}`).check();
      await expect(page.getByRole('button', { name: 'Email them' })).toBeEnabled();
    },
  },
  {
    name: 'a thank-you being written',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, thanks);
      await page.goto('/northfield/fundraising/thanks');
      await page.getByLabel(`Choose ${ada.name}`).check();
      await page.getByLabel(`Choose ${trust.name}`).check();
      await page.getByRole('button', { name: 'Email them' }).click();
      await expect(page.getByText('1 person cannot be emailed')).toBeVisible();
    },
  },
  list(
    'the thank-yous sent',
    'letters',
    'supporter-letters',
    {
      ...page60,
      letters: [letterRow, { ...letterRow, id: uuid(33), donor: trust, status: 'sent' }],
    },
    'Email failed',
  ),
  list(
    'a thank-you sent',
    `letters/${LETTER}`,
    `supporter-letters/${LETTER}`,
    {
      ...letterRow,
      body: 'Dear Ada,\n\nThank you for giving £50.',
      person: ada.name,
      thankedFor: [{ id: GIFT, receivedOn: '2026-12-10', ...pounds(5_000) }],
      createdAt: stamp,
    },
    'Thank you for giving £50.',
  ),
  {
    name: 'the settings',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, forms);
      await page.goto('/northfield/fundraising/settings');
      await expect(page.getByRole('button', { name: 'Save Gift Aid details' })).toBeVisible();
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
