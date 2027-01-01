// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for money owed back and the link to an accounts package, both
// in Payments, at desktop width, at 320 px wide and at 200% zoom (ADR 0006),
// and at desktop width in the dark scheme, with the API's answers stubbed.
// In console-production they run under the production content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

/** Each page loads its code when it is first opened, which a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const OWED = uuid(200);
const RECORD = uuid(400);
const GRANT = uuid(110);
const payer = { id: uuid(1), name: 'Larkspur Community Hall and Playing Fields Association' };

/** Every duty at once, which no one person should hold, so each page shows all it can. */
const everything = {
  modules: ['grants', 'finance'],
  permissions: [
    'finance.payees.read',
    'finance.payments.read',
    'finance.owed.manage',
    'finance.write_offs.approve',
    'finance.accounts.manage',
    'finance.accounts.send',
  ],
};

const ok = (body: unknown) => ({ status: 200, body });

const owedSettings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  kinds: [
    {
      key: 'recoverable',
      label: 'Recoverable grant',
      about: 'A grant to be paid back over time.',
      archived: false,
    },
    { key: 'other', label: 'Something else', about: '', archived: true },
  ],
  templates: [
    {
      key: 'first',
      name: 'First reminder',
      subject: 'A payment to {{organisation}} is late',
      body: 'Dear {{payer}},\n\nWe expected a payment by {{due}}.',
    },
  ],
  chaseDays: 14,
};

const owed = {
  id: OWED,
  reference: 'BACK-104',
  payer,
  kind: { key: 'recoverable', label: 'Recoverable grant' },
  amountMinor: 600_000,
  currency: 'GBP',
  agreedOn: '2026-01-22',
  state: 'late',
  receivedMinor: 400_000,
  leftMinor: 200_000,
  lateMinor: 100_000,
  lateSince: '2026-10-26',
  nextDueOn: '2027-01-26',
  nextDueMinor: 100_000,
  lastChasedOn: '2026-12-02',
  readyToChase: true,
  writeOffWaiting: true,
};

const owedDetail = {
  ...owed,
  reason: 'Half the cost of a new kitchen, paid back from its takings.',
  closeReason: '',
  closedAt: null,
  closedBy: null,
  createdAt: '2026-01-22T10:20:00.000Z',
  createdBy: 'Ada Example',
  updatedAt: '2026-01-22T10:20:00.000Z',
  grant: { id: GRANT, title: 'Warm Rooms', awardedOn: '2026-01-05', path: `/grants/${GRANT}` },
  plans: [
    {
      version: 2,
      reason: 'They asked for smaller payments.',
      agreedAt: '2026-05-01T10:20:00.000Z',
      by: 'Ada Example',
      dates: [
        { dueOn: '2026-10-26', amountMinor: 500_000, coveredMinor: 400_000 },
        { dueOn: '2027-01-26', amountMinor: 100_000, coveredMinor: 0 },
      ],
    },
    {
      version: 1,
      reason: '',
      agreedAt: '2026-01-22T10:20:00.000Z',
      by: 'Ada Example',
      dates: [{ dueOn: '2026-10-26', amountMinor: 600_000, coveredMinor: 400_000 }],
    },
  ],
  receipts: [
    {
      id: uuid(220),
      receivedOn: '2026-09-27',
      amountMinor: 400_000,
      reference: 'BACK-104',
      note: '',
      voided: false,
      onGrant: true,
      by: 'Ada Example',
    },
    {
      id: uuid(221),
      receivedOn: '2026-08-27',
      amountMinor: 50_000,
      reference: null,
      note: 'Recorded twice.',
      voided: true,
      onGrant: false,
      by: 'Ada Example',
    },
  ],
  chases: [
    {
      id: uuid(230),
      way: 'email',
      chasedOn: '2026-11-12',
      to: 'Sam Example',
      subject: 'A payment to Northfield Foundation is late',
      body: 'We expected a payment by 26 October 2026.',
      status: 'sent',
      outcomeCode: null,
      by: 'Ada Example',
    },
    {
      id: uuid(231),
      way: 'call',
      chasedOn: '2026-12-02',
      to: null,
      subject: null,
      body: 'Takings are down.',
      status: 'noted',
      outcomeCode: null,
      by: 'Ada Example',
    },
  ],
  writeOffs: [
    {
      id: uuid(210),
      amountMinor: 200_000,
      reason: 'The hall has closed.',
      status: 'requested',
      approvals: 0,
      requiredApprovals: 1,
      canDecide: true,
      canWithdraw: false,
      by: 'Bo Example',
      askedAt: '2026-12-17T11:20:00.000Z',
      settledBy: null,
      settledAt: null,
    },
  ],
  accountsRecordId: RECORD,
};

const owedOverview = {
  currency: 'GBP',
  totals: [{ currency: 'GBP', leftMinor: 2_200_000, lateMinor: 100_000, dueSoonMinor: 60_000 }],
  received: [{ currency: 'GBP', amountMinor: 400_000 }],
  counts: { open: 60, late: 1, readyToChase: 1, writeOffsWaiting: 1 },
  ages: [
    { age: 'not_due', leftMinor: 2_100_000, owed: 59 },
    { age: 'to_30', leftMinor: 0, owed: 0 },
    { age: 'to_60', leftMinor: 100_000, owed: 1 },
    { age: 'to_90', leftMinor: 0, owed: 0 },
    { age: 'over_90', leftMinor: 0, owed: 0 },
  ],
  months: [
    { month: '2026-11', receivedMinor: 50_000, dueMinor: 0 },
    { month: '2026-12', receivedMinor: 350_000, dueMinor: 40_000 },
    { month: '2027-01', receivedMinor: 0, dueMinor: 100_000 },
  ],
};

const accounts = {
  link: {
    id: uuid(401),
    package: 'xero',
    accountName: 'ABC123',
    signInAs: null as unknown,
    testCompany: false,
    signedIn: false,
    organisationName: 'Northfield Foundation',
    organisationCurrency: 'GBP',
    status: 'working',
    problem: null,
    refreshedAt: '2026-12-22T07:00:00.000Z',
    checkedAt: '2026-12-22T07:00:00.000Z',
    createdAt: '2026-04-01T09:00:00.000Z',
    settingsUpdatedAt: '2026-04-01T09:00:00.000Z',
    credentialsUpdatedAt: '2026-04-01T09:00:00.000Z',
    layoutUpdatedAt: '2026-04-01T09:00:00.000Z',
    settings: {
      startOn: '2026-04-01',
      sends: ['awards', 'payments', 'returns', 'repayments', 'owed', 'income'],
      paymentsAs: 'bill',
      arriveAs: 'draft',
      accounts: {
        grants: '300',
        work: '320',
        payable: '840',
        bank: 'bank-1',
        returned: null,
        receivable: null,
        donations: '200',
        gift_aid: null,
        fees: null,
      },
      donorsName: 'Donations',
      programmeCategoryId: 'programme',
      fundCategoryId: 'fund',
      journalId: null,
    },
    layout: null as unknown,
  },
  returnTo: 'https://console.example.org/northfield/payments/accounts/connected',
  canKeepCredentials: true,
  currencies: ['GBP', 'EUR'],
  steps: [],
  counts: { ready: 60, held: 1, waiting: 0, failed: 1, sent: 40, leftOut: 1, differs: 1, files: 0 },
  unmapped: 2,
  before: null,
};

const line = {
  account: '300',
  accountName: 'Grants awarded',
  bank: false,
  amountMinor: 850_000,
  about: 'Warm Rooms',
  options: ['Communities', 'Restricted'],
};
const shared = {
  kind: 'award',
  sourceId: uuid(412),
  turn: 1,
  dated: '2026-12-12',
  dueOn: null,
  amountMinor: 850_000,
  currency: 'GBP',
  down: false,
  partyName: payer.name,
  detail: 'Warm Rooms',
  path: `/grants/${GRANT}`,
};
const ready = {
  ...shared,
  holds: [],
  uncoded: true,
  lines: [line, { ...line, account: '840', accountName: 'Grants payable', options: [] }],
};
const record = {
  ...shared,
  id: RECORD,
  number: 'FF-ABCDEFGHJK',
  status: 'sent',
  reason: '',
  problem: null,
  problemDetail: null,
  ledgerStatus: 'voided',
  ledgerPaidOn: null,
  difference: 'voided_there',
  sentAt: '2026-12-13T09:00:00.000Z',
  checkedAt: '2026-12-22T07:00:00.000Z',
  file: null as unknown,
  putRightAt: null,
  createdAt: '2026-12-13T09:00:00.000Z',
};
const refused = {
  ...record,
  id: uuid(402),
  number: 'FF-BCDEFGHJKL',
  status: 'failed',
  problem: 'refused',
  problemDetail: 'Account 840 is archived.',
  ledgerStatus: null,
  difference: null,
  sentAt: null,
  checkedAt: null,
};

const options = (name: string, first: string) => ({
  id: name.toLowerCase(),
  name,
  class: null,
  code: null,
  options: [{ id: `${name}-1`, name: first, class: null, code: null }],
});
const choices = {
  updatedAt: '2026-12-22T07:00:00.000Z',
  accounts: [
    { id: '300', name: 'Grants awarded', class: 'expense', code: null },
    { id: '840', name: 'Grants payable', class: 'liability', code: null },
  ],
  banks: [{ id: 'bank-1', name: 'Grants account', class: 'bank', code: null }],
  journals: [{ id: 'GJ', name: 'General journal', class: null, code: null }],
  categories: [options('Programme', 'Communities'), options('Fund', 'Restricted')],
  mappings: [
    {
      subject: 'programme',
      key: uuid(50),
      name: 'Warm Rooms',
      code: null,
      accountCode: '300',
      incomeAccountCode: null,
      optionId: 'Programme-1',
      updatedAt: '2026-04-01T09:00:00.000Z',
    },
    {
      subject: 'fund',
      key: uuid(51),
      name: 'General fund',
      code: '100',
      accountCode: null,
      incomeAccountCode: null,
      optionId: null,
      updatedAt: '1970-01-01T00:00:00.000Z',
    },
  ],
};

// The same link by a file to import, for a package Fairfold cannot reach.
const column = (holds: string, heading: string, change: Record<string, unknown> = {}) => ({
  holds,
  heading,
  text: '',
  categoryId: null,
  most: null,
  first: false,
  ...change,
});
const layout = {
  header: true,
  dates: 'uk',
  separator: 'comma',
  debitWord: 'JD',
  creditWord: 'JC',
  columns: [
    column('side', 'Type'),
    column('text', 'Account Reference'),
    column('account_code', 'Nominal A/C Code'),
    column('option_code', 'Department Code', { categoryId: 'programme' }),
    column('date', 'Date'),
    column('number', 'Reference'),
    column('description', 'Details', { most: 60 }),
    column('size', 'Net Amount'),
    column('text', 'Tax Code', { text: 'T9' }),
    column('text', 'Tax Amount', { text: '0.00' }),
  ],
};
const byFile = {
  ...accounts,
  link: {
    ...accounts.link,
    package: 'file',
    accountName: null,
    organisationName: null,
    checkedAt: null,
    layout,
  },
  counts: {
    ready: 60,
    held: 1,
    waiting: 22,
    failed: 0,
    sent: 40,
    leftOut: 1,
    differs: 1,
    files: 1,
  },
};
const FILE = uuid(420);
const file = {
  id: FILE,
  number: 3,
  status: 'made',
  records: 22,
  totalMinor: 18_700_000,
  currency: 'GBP',
  firstOn: '2026-12-01',
  lastOn: '2026-12-22',
  madeAt: '2026-12-22T09:00:00.000Z',
  madeBy: 'Ada Example',
  settledAt: null,
  settledBy: null,
};
const fileDetail = {
  ...file,
  kinds: [
    { kind: 'award', records: 2, totalMinor: 1_700_000 },
    { kind: 'payment', records: 20, totalMinor: 17_000_000 },
  ],
  unnamed: 1,
  filename: 'accounts-file-3.csv',
  headings: layout.columns.map(({ heading }) => heading),
  rows: [
    [
      'JD',
      '',
      '300',
      '10',
      '01/12/2026',
      record.number,
      'Award, Riverside Trust',
      '8500.00',
      'T9',
      '0.00',
    ],
    [
      'JC',
      '',
      '840',
      '',
      '01/12/2026',
      record.number,
      'Award, Riverside Trust',
      '8500.00',
      'T9',
      '0.00',
    ],
  ],
  lines: 44,
};
const linkedByFile = {
  'GET /console/payments/accounts-link': ok(byFile),
  'GET /console/payments/accounts-link/choices': ok(choices),
};

const signInFirst = {
  ...accounts,
  link: {
    ...accounts.link,
    package: 'quickbooks',
    status: 'stopped',
    problem: 'sign_in_again',
    testCompany: true,
  },
  steps: ['sign_in'],
};

const oneOwed = {
  [`GET /console/payments/owed/${OWED}`]: ok(owedDetail),
  [`GET /console/payments/owed/${OWED}/tasks`]: ok({ tasks: [], assignable: [] }),
  'GET /console/payments/owed-settings': ok(owedSettings),
};

const states = [
  {
    name: 'money owed, with something to chase and a write-off waiting',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/owed-overview': ok(owedOverview),
        'GET /console/payments/owed-settings': ok(owedSettings),
        'GET /console/payments/owed': ok({
          owed: [
            owed,
            {
              ...owed,
              id: uuid(201),
              reference: 'BACK-105',
              payer: { id: uuid(2), name: 'Mill Lane Arts' },
              state: 'open',
              lateMinor: 0,
              lateSince: null,
              readyToChase: false,
              writeOffWaiting: false,
            },
          ],
          total: 60,
          page: 1,
          pageSize: 25,
          left: [{ currency: 'GBP', amountMinor: 2_200_000 }],
        }),
      });
      await page.goto('/northfield/payments/owed');
      await expect(page.getByRole('link', { name: 'Mill Lane Arts' })).toBeVisible();
      await expect(page.getByText('1 late payment to chase', { exact: true })).toBeVisible();
    },
  },
  {
    name: 'one record of money owed, late and with a write-off to decide',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, oneOwed);
      await page.goto(`/northfield/payments/owed/${OWED}`);
      await expect(page.getByRole('button', { name: 'Approve the write-off' })).toBeVisible();
    },
  },
  {
    name: 'a reminder being written',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        ...oneOwed,
        [`GET /console/payments/owed/${OWED}/reminder-choices`]: ok({
          people: [{ id: uuid(300), name: 'Sam Example', canEmail: true }],
          templates: owedSettings.templates,
        }),
      });
      await page.goto(`/northfield/payments/owed/${OWED}`);
      await page.getByRole('button', { name: 'Send a reminder' }).click();
      await expect(page.getByLabel('Message')).toBeVisible();
    },
  },
  {
    name: 'the form for money owed, refused for what is missing',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/owed-choices': ok({
          payer: null,
          currencies: ['GBP', 'EUR'],
          grants: [],
        }),
        'GET /console/payments/owed-settings': ok(owedSettings),
      });
      await page.goto('/northfield/payments/owed/new');
      await page.getByText('Split it into equal instalments').click();
      await page.getByRole('button', { name: 'Record it' }).click();
      await expect(page.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'the kinds of money owed and the reminders',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/owed-settings': ok(owedSettings),
      });
      await page.goto('/northfield/payments/owed/settings');
      await expect(page.getByRole('button', { name: 'Add a kind' })).toBeVisible();
    },
  },
  {
    name: 'linking an accounts package',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/accounts-link': ok({
          ...accounts,
          link: null,
          before: { sent: 380, lastDated: '2026-11-30' },
        }),
      });
      await page.goto('/northfield/payments/accounts');
      await expect(page.getByLabel('Client secret')).toBeVisible();
    },
  },
  {
    name: 'the records ready for the accounts, one chosen and opened',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/accounts-link': ok(accounts),
        'GET /console/payments/accounts-link/ready': ok({
          records: [
            ready,
            {
              ...ready,
              sourceId: uuid(413),
              holds: ['other_currency'],
              lines: [],
              currency: 'EUR',
            },
          ],
          total: 60,
          page: 1,
          pageSize: 50,
        }),
      });
      await page.goto('/northfield/payments/accounts');
      await page
        .getByRole('checkbox', { name: /^Select/ })
        .first()
        .check();
      await page.getByText('(no category)').click();
      await expect(page.getByRole('button', { name: 'Leave out' })).toBeVisible();
    },
  },
  {
    name: 'the records sent, one refused and one different',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/accounts-link': ok(accounts),
        'GET /console/payments/accounts-link/records': ok({
          records: [record, refused],
          total: 60,
          page: 1,
          pageSize: 50,
        }),
      });
      await page.goto('/northfield/payments/accounts/records');
      await expect(page.getByRole('link', { name: 'FF-BCDEFGHJKL' })).toBeVisible();
    },
  },
  {
    name: 'one record the accounts refused',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/payments/accounts-link/records/${RECORD}`]: ok({
          ...refused,
          id: RECORD,
          package: 'xero',
          lines: ready.lines,
          change: null,
          attempts: 1,
          sentBy: 'Ada Example',
          link: null,
          settles: null,
          settledBy: [],
        }),
      });
      await page.goto(`/northfield/payments/accounts/records/${RECORD}`);
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    },
  },
  {
    name: 'the settings of the accounts link',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/accounts-link': ok(accounts),
        'GET /console/payments/accounts-link/choices': ok(choices),
      });
      await page.goto('/northfield/payments/accounts/settings');
      await expect(page.getByText('Programmes, funds and kinds')).toBeVisible();
    },
  },
  {
    name: 'linking QuickBooks Online',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/accounts-link': ok({ ...accounts, link: null }),
      });
      await page.goto('/northfield/payments/accounts');
      await page.getByText('QuickBooks Online', { exact: true }).click();
      await expect(page.getByText(accounts.returnTo)).toBeVisible();
    },
  },
  {
    name: 'an accounts link that someone has to sign in to again',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/accounts-link': ok(signInFirst),
        'GET /console/payments/accounts-link/choices': ok(choices),
      });
      await page.goto('/northfield/payments/accounts/settings');
      await expect(
        page.getByRole('button', { name: 'Sign in to QuickBooks Online' }),
      ).toBeVisible();
    },
  },
  {
    name: 'coming back from signing in to the accounts package',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {});
      await page.goto('/northfield/payments/accounts/connected?code=AB1&state=1.bm90ZQ&realmId=46');
      await expect(page.getByRole('button', { name: 'Finish linking' })).toBeVisible();
    },
  },
  {
    name: 'the settings of a link to Sage Intacct',
    open: async (page: Page) => {
      const link = { ...accounts.link, package: 'intacct', signInAs: 'fairfold@northfield' };
      await stubSignedIn(page, everything, {
        'GET /console/payments/accounts-link': ok({ ...accounts, link, steps: ['journal'] }),
        'GET /console/payments/accounts-link/choices': ok(choices),
      });
      await page.goto('/northfield/payments/accounts/settings');
      await expect(page.getByLabel('Journal', { exact: true })).toBeVisible();
    },
  },
  {
    name: 'linking by a file to import',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/accounts-link': ok({ ...accounts, link: null }),
      });
      await page.goto('/northfield/payments/accounts');
      await page.getByText('A file to import').click();
      await expect(page.getByLabel('What you import it into')).toBeVisible();
    },
  },
  {
    name: 'the records ready for a file, one chosen and opened',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        ...linkedByFile,
        'GET /console/payments/accounts-link/ready': ok({
          records: [ready, { ...ready, sourceId: uuid(413), holds: ['gone_account'], lines: [] }],
          total: 60,
          page: 1,
          pageSize: 50,
        }),
      });
      await page.goto('/northfield/payments/accounts');
      await page
        .getByRole('checkbox', { name: /^Select/ })
        .first()
        .check();
      await page.getByText('(no category)').click();
      await expect(page.getByRole('button', { name: /^Make a file of/ })).toBeVisible();
    },
  },
  {
    name: 'the account codes, one line refused',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, linkedByFile);
      await page.goto('/northfield/payments/accounts/codes');
      await page.getByLabel('Bank accounts', { exact: true }).fill('1200, Main\n1200, Reserve');
      await page.getByRole('button', { name: 'Add a category' }).click();
      await page.getByRole('button', { name: 'Save the codes' }).click();
      await expect(page.getByText('There is a problem')).toBeVisible();
    },
  },
  {
    name: 'the layout of the file',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, linkedByFile);
      await page.goto('/northfield/payments/accounts/layout');
      await expect(page.getByLabel('The word for a debit')).toBeVisible();
    },
  },
  {
    name: 'a column of the file being changed',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, linkedByFile);
      await page.goto('/northfield/payments/accounts/layout');
      await page.getByRole('button', { name: 'Change Department Code' }).click();
      await expect(page.getByLabel('Which category')).toBeVisible();
    },
  },
  {
    name: 'the files made',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        ...linkedByFile,
        'GET /console/payments/accounts-link/files': ok({
          files: [
            file,
            { ...file, id: uuid(421), number: 2, status: 'imported' },
            { ...file, id: uuid(422), number: 1, status: 'taken_back' },
          ],
          total: 60,
          page: 1,
          pageSize: 25,
        }),
      });
      await page.goto('/northfield/payments/accounts/files');
      await expect(page.getByRole('link', { name: 'File 3' })).toBeVisible();
    },
  },
  {
    name: 'one file, waiting to be imported',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/payments/accounts-link/files/${FILE}`]: ok(fileDetail),
      });
      await page.goto(`/northfield/payments/accounts/files/${FILE}`);
      await expect(page.getByRole('button', { name: 'It has been imported' })).toBeVisible();
    },
  },
  {
    name: 'one record in a file, taken back here since',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/payments/accounts-link/records/${RECORD}`]: ok({
          ...record,
          ledgerStatus: null,
          difference: 'gone_here',
          file: { id: FILE, number: 3 },
          package: 'file',
          lines: ready.lines,
          change: null,
          attempts: 0,
          sentBy: 'Ada Example',
          link: null,
          settles: null,
          settledBy: [],
        }),
      });
      await page.goto(`/northfield/payments/accounts/records/${RECORD}`);
      await expect(page.getByRole('button', { name: 'It has been put right' })).toBeVisible();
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
