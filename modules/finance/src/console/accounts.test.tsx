// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { bankReferenceOf } from '../contracts/index.ts';
import { id, open, refusedOnce, session, stubFetch } from './harness.test.tsx';
import * as leave from './leave.ts';

const sender = session(['finance.accounts.send']);
const manager = session(['finance.accounts.manage']);
const reader = session([]);

const RECORD = id(400);
const PROGRAMME = id(50);

const ok = (body: unknown) => ({ status: 200, body });

const linkSettings = {
  startOn: '2026-04-01',
  sends: ['awards', 'payments'],
  paymentsAs: 'spend',
  arriveAs: 'draft',
  accounts: {
    grants: '300',
    work: '320',
    payable: '840',
    bank: 'practice-grants',
    returned: null,
    receivable: null,
    donations: null,
    gift_aid: null,
    fees: null,
  },
  donorsName: 'Donations',
  programmeCategoryId: 'programme',
  fundCategoryId: null,
  journalId: null,
};

const overview = (overrides: Record<string, unknown> = {}) => ({
  link: {
    id: id(401),
    package: 'practice',
    accountName: null,
    signInAs: null,
    testCompany: false,
    signedIn: false,
    organisationName: 'Practice accounts',
    organisationCurrency: 'GBP',
    status: 'working',
    problem: null,
    refreshedAt: '2026-12-22T07:00:00.000Z',
    checkedAt: '2026-12-22T07:00:00.000Z',
    createdAt: '2026-04-01T09:00:00.000Z',
    settingsUpdatedAt: '2026-04-02T09:00:00.000Z',
    credentialsUpdatedAt: '2026-04-03T09:00:00.000Z',
    layoutUpdatedAt: '2026-04-04T09:00:00.000Z',
    settings: linkSettings,
    layout: null as unknown,
  },
  canKeepCredentials: true,
  returnTo: 'https://console.example.org/synthetic/payments/accounts/connected',
  currencies: ['GBP', 'EUR'],
  steps: [],
  counts: { ready: 2, held: 1, waiting: 0, failed: 1, sent: 40, leftOut: 1, differs: 0, files: 0 },
  unmapped: 0,
  before: null as unknown,
  ...overrides,
});

const line = (overrides: Record<string, unknown> = {}) => ({
  account: '840',
  accountName: 'Grants payable',
  bank: false,
  amountMinor: 250_000,
  about: 'Warm Rooms',
  options: ['Communities'],
  ...overrides,
});

const ready = (n: number, overrides: Record<string, unknown> = {}) => ({
  kind: 'payment',
  sourceId: id(n),
  turn: 1,
  dated: '2026-12-12',
  dueOn: null,
  amountMinor: 250_000,
  currency: 'GBP',
  down: false,
  partyName: 'Riverside Trust',
  detail: 'Warm Rooms',
  path: `/grants/${id(110)}`,
  holds: [],
  uncoded: false,
  lines: [line(), line({ account: 'practice-grants', accountName: 'Grants account', bank: true })],
  ...overrides,
});

const first = ready(410);
const held = ready(411, { partyName: 'Mill Lane Arts', holds: ['no_account'], lines: [] });

const readyList = (records: readonly unknown[]) =>
  ok({ records, total: records.length, page: 1, pageSize: 50 });

const sentRecord = (overrides: Record<string, unknown> = {}) => ({
  id: RECORD,
  kind: 'payment',
  sourceId: id(412),
  turn: 1,
  dated: '2026-11-28',
  dueOn: null,
  amountMinor: 425_000,
  currency: 'GBP',
  down: false,
  partyName: 'Riverside Trust',
  detail: 'Warm Rooms',
  path: `/grants/${id(110)}`,
  number: 'FF-ABCDEFGHJK',
  status: 'failed',
  reason: '',
  problem: 'refused',
  problemDetail: 'Account 840 is archived.',
  ledgerStatus: null,
  ledgerPaidOn: null,
  difference: null,
  sentAt: null,
  checkedAt: null,
  file: null,
  putRightAt: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  ...overrides,
});
const sentDetail = (overrides: Record<string, unknown> = {}) => ({
  ...sentRecord(),
  package: 'practice',
  lines: [line()],
  change: null,
  attempts: 1,
  sentBy: 'Ann Example',
  link: null,
  settles: null,
  settledBy: [],
  ...overrides,
});

const choices = {
  updatedAt: '2026-12-22T07:00:00.000Z',
  accounts: [
    { id: '300', name: 'Grants awarded', class: 'expense', code: null },
    { id: '310', name: 'Prizes', class: 'expense', code: null },
    { id: '840', name: 'Grants payable', class: 'liability', code: null },
  ],
  banks: [{ id: 'practice-grants', name: 'Grants account', class: 'bank', code: null }],
  journals: [],
  categories: [
    {
      id: 'programme',
      name: 'Programme',
      class: null,
      code: null,
      options: [{ id: 'programme-1', name: 'Communities', class: null, code: null }],
    },
  ],
  mappings: [
    {
      subject: 'programme',
      key: PROGRAMME,
      name: 'Warm Rooms',
      code: null,
      accountCode: null,
      incomeAccountCode: null,
      optionId: null,
      updatedAt: '1970-01-01T00:00:00.000Z',
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the accounts package', () => {
  it('sends only the records chosen that can go', async () => {
    let sentYet = false;
    const sent = stubFetch({
      'GET /accounts-link': () => ok(overview()),
      'GET /accounts-link/ready?show=all&q=&page=1': () =>
        readyList(sentYet ? [held] : [first, held]),
      'POST /accounts-link/send': () => {
        sentYet = true;
        return ok({ queued: 1, skipped: 0 });
      },
    });
    open('/payments/accounts', sender);
    expect(await screen.findByText('1 record refused')).toBeTruthy();
    for (const box of await screen.findAllByRole('checkbox', { name: /^Select payment of/ })) {
      await userEvent.click(box);
    }
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 of them' }));
    expect(await screen.findByText('1 record on its way.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({
      records: [{ kind: 'payment', sourceId: id(410), turn: 1 }],
    });
    await waitFor(() => {
      expect(screen.queryByText('Riverside Trust')).toBeNull();
    });
  });

  it('shows a reader what is ready with nothing to press', async () => {
    stubFetch({
      'GET /accounts-link': ok(overview()),
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([first]),
    });
    open('/payments/accounts', reader);
    expect(await screen.findByText('Riverside Trust')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read them again now' })).toBeNull();
  });

  it('leads to what a record came from only for somebody who may open it (#1193)', async () => {
    const records = [
      ready(410, { detail: 'Warm Rooms', path: `/grants/${id(110)}` }),
      ready(411, { detail: 'Spring appeal', path: `/fundraising/gifts/${id(111)}` }),
      ready(412, { detail: 'Paid into the bank', path: `/fundraising/bank/${id(112)}` }),
      ready(413, { detail: 'Hall repairs', path: `/activities/projects/${id(113)}` }),
      ready(414, { detail: 'Overpaid grant', path: `/payments/owed/${id(114)}` }),
    ];
    const links = async (permissions: string[]) => {
      cleanup();
      stubFetch({
        'GET /accounts-link': ok(overview()),
        'GET /accounts-link/ready?show=all&q=&page=1': readyList(records),
      });
      open('/payments/accounts', session(permissions));
      for (const { detail } of records) expect(await screen.findByText(detail)).toBeTruthy();
      return screen
        .getAllByRole('link', { name: /, Riverside Trust$/ })
        .map((link) => link.textContent.replace(', Riverside Trust', ''));
    };
    expect(await links([])).toEqual(['Overpaid grant']);
    expect(await links(['fundraising.records.read'])).toEqual([
      'Spring appeal',
      'Paid into the bank',
      'Overpaid grant',
    ]);
    expect(await links(['grants.applications.read', 'dca.records.read'])).toEqual([
      'Warm Rooms',
      'Hall repairs',
      'Overpaid grant',
    ]);
  });

  it('shows what takes away from a sum as below nothing', async () => {
    const parts = [
      line({ accountName: 'Donations', amountMinor: 10_000, options: [] }),
      line({ accountName: 'Payment fees', amountMinor: -300, options: [] }),
      line({ accountName: 'Current account', amountMinor: 9_700, options: [], bank: true }),
    ];
    stubFetch({
      'GET /accounts-link': ok(overview()),
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([
        ready(410, { kind: 'income', amountMinor: 9_700, lines: parts }),
      ]),
    });
    open('/payments/accounts', sender);
    await userEvent.click(await screen.findByText('Donations, Payment fees'));
    expect(screen.getByText(/^Payment fees: /).textContent).toBe('Payment fees: -£3');
  });

  it('links Xero with the credentials typed, and keeps them off the page', async () => {
    const unlinked = overview({ link: null });
    const sent = stubFetch({
      'GET /accounts-link': ok(unlinked),
      'POST /accounts-link': {
        status: 201,
        body: overview({
          link: { ...overview().link, package: 'xero', status: 'new', refreshedAt: null },
        }),
      },
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([]),
    });
    open('/payments/accounts', manager);
    await userEvent.type(await screen.findByLabelText('Client ID'), 'ABC123');
    await userEvent.type(screen.getByLabelText('Client secret'), 'not-a-real-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Link it' }));
    expect(await screen.findByText('Reading your accounts from Xero')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toMatchObject({
      package: 'xero',
      accountName: 'ABC123',
      secret: 'not-a-real-secret',
    });
    expect(screen.queryByLabelText('Client secret')).toBeNull();
  });

  it('starts after what an earlier link sent, and says so', async () => {
    const before = { sent: 380, lastDated: '2026-11-30' };
    stubFetch({ 'GET /accounts-link': ok(overview({ link: null, before })) });
    open('/payments/accounts', manager);
    expect(await screen.findByText('Some of this is in your accounts already')).toBeTruthy();
    expect(screen.getByText(/380 records went to accounts you linked before/)).toBeTruthy();
    // A later start drops what the earlier link had not sent, and the page says so.
    expect(
      screen.getByText(/leaves out anything dated up to it that had not been sent/),
    ).toBeTruthy();
    const start = screen.getByRole('group', { name: 'Start from' });
    expect(within(start).getByLabelText<HTMLInputElement>('Day').value).toBe('1');
    expect(within(start).getByLabelText<HTMLInputElement>('Month').value).toBe('12');
  });

  it('forgets what was wrong with a package once another is chosen', async () => {
    const wrong = { field: 'accountName', message: 'Enter the client ID.' };
    stubFetch({
      'GET /accounts-link': ok(overview({ link: null })),
      'POST /accounts-link': { status: 400, body: { detail: 'Check it.', errors: [wrong] } },
    });
    open('/payments/accounts', manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Link it' }));
    expect(await screen.findByText('There is a problem')).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: /A file to import/ }));
    expect(screen.queryByText('There is a problem')).toBeNull();
  });

  it('offers a file and practice accounts where the server cannot keep credentials', async () => {
    stubFetch({ 'GET /accounts-link': ok(overview({ link: null, canKeepCredentials: false })) });
    open('/payments/accounts', manager);
    expect(
      await screen.findByText('This server cannot link straight to an accounts package yet'),
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: /A file to import/ })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /Xero/ })).toBeNull();
  });

  it('says why a record was refused, and tries it again', async () => {
    const sent = stubFetch({
      [`GET /accounts-link/records/${RECORD}`]: ok(sentDetail()),
      [`POST /accounts-link/records/${RECORD}/retry`]: ok(
        sentDetail({ status: 'waiting', problem: null, problemDetail: null }),
      ),
    });
    open(`/payments/accounts/records/${RECORD}`, sender);
    expect(await screen.findByText('It said: Account 840 is archived.')).toBeTruthy();
    // The reference the bank shows, so its line on a statement finds this record (#961).
    expect(screen.getByText(bankReferenceOf(id(412)))).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/On its way again/)).toBeTruthy();
    expect(sent.some(({ key }) => key === `POST /accounts-link/records/${RECORD}/retry`)).toBe(
      true,
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('gives a programme an account and an option of its own', async () => {
    const sent = stubFetch({
      'GET /accounts-link': ok(overview()),
      'GET /accounts-link/choices': ok(choices),
      'PUT /accounts-link/mappings': ok({
        ...choices,
        mappings: [{ ...choices.mappings[0], accountCode: '310', optionId: 'programme-1' }],
      }),
    });
    open('/payments/accounts/settings', manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Change.*Warm Rooms/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText('Account'), '310');
    await userEvent.selectOptions(within(dialog).getByLabelText('Programme'), 'programme-1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toEqual({
      subject: 'programme',
      key: PROGRAMME,
      accountCode: '310',
      incomeAccountCode: null,
      optionId: 'programme-1',
    });
  });

  it('sends income to accounts of its own, a fund’s among them, under a name for donors', async () => {
    const fund = { subject: 'fund', key: id(431), name: 'Hall fund', code: 'R-1' };
    const none = {
      accountCode: null,
      incomeAccountCode: null,
      optionId: null,
      updatedAt: '1970-01-01T00:00:00.000Z',
    };
    const page = { ...choices, mappings: [{ ...fund, ...none }] };
    const sent = stubFetch({
      'GET /accounts-link': ok(overview()),
      'GET /accounts-link/choices': ok(page),
      'PUT /accounts-link/settings': ok(overview()),
      'PUT /accounts-link/mappings': ok(page),
    });
    open('/payments/accounts/settings', manager);
    expect(await screen.findByLabelText('Grants awarded')).toBeTruthy();
    expect(screen.queryByLabelText('Donations')).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Donations and Gift Aid/ }));
    await userEvent.selectOptions(screen.getByLabelText('Donations'), '310');
    const name = screen.getByLabelText('Name for donors');
    await userEvent.clear(name);
    await userEvent.type(name, 'Our donors');
    await userEvent.click(screen.getByRole('button', { name: 'Save the settings' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === 'PUT /accounts-link/settings')?.body).toMatchObject({
        sends: ['awards', 'payments', 'income'],
        accounts: { donations: '310', gift_aid: null },
        donorsName: 'Our donors',
      });
    });
    await userEvent.click(screen.getByRole('button', { name: /^Change.*Hall fund/ }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.selectOptions(dialog.getByLabelText('Account for gifts and Gift Aid'), '310');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === 'PUT /accounts-link/mappings')?.body).toMatchObject({
        accountCode: null,
        incomeAccountCode: '310',
      });
    });
  });

  it('lets a member say some income that changed was put right, whatever the package', async () => {
    const changed = { kind: 'income', status: 'sent', problem: null, problemDetail: null };
    stubFetch({
      [`GET /accounts-link/records/${RECORD}`]: ok(
        sentDetail({
          ...changed,
          difference: 'changed_here',
          change: {
            was: {
              dated: '2026-11-28',
              currency: 'GBP',
              funds: [{ id: id(431), name: 'Clean Coast', amountMinor: 2_500 }],
            },
            now: {
              dated: '2026-11-29',
              currency: 'GBP',
              funds: [
                { id: id(432), name: 'Tideline', amountMinor: 2_000 },
                { id: null, name: null, amountMinor: 1_000 },
              ],
            },
          },
        }),
      ),
      [`POST /accounts-link/records/${RECORD}/put-right`]: ok(
        sentDetail({ ...changed, putRightAt: '2026-12-23T09:00:00.000Z' }),
      ),
    });
    open(`/payments/accounts/records/${RECORD}`, sender);
    expect(await screen.findByText(/^This changed in Fairfold after it was sent/)).toBeTruthy();
    expect(screen.getAllByText(/: was /).map((item) => item.textContent)).toEqual([
      'Date: was 28 November 2026, now 29 November 2026',
      'Clean Coast: was £25, now nothing',
      'Tideline: was nothing, now £20',
      'No fund chosen: was nothing, now £10',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'It has been put right' }));
    expect(await screen.findByText('Marked as put right.')).toBeTruthy();
  });
});

/** The same link by a file to import. */
describe('a file for the accounts package', () => {
  const FILE = id(420);
  const column = (holds: string, heading: string) => ({
    holds,
    heading,
    text: '',
    categoryId: null,
    most: null,
    first: false,
  });
  const layout = {
    header: true,
    dates: 'uk',
    separator: 'comma',
    debitWord: 'Debit',
    creditWord: 'Credit',
    columns: [
      column('date', 'Date'),
      column('account_code', 'Account'),
      column('debit', 'Debit'),
      column('credit', 'Credit'),
    ],
  };
  const byFile = (overrides: Record<string, unknown> = {}) =>
    overview({
      link: { ...overview().link, package: 'file', organisationName: null, layout },
      ...overrides,
    });
  const file = (overrides: Record<string, unknown> = {}) => ({
    id: FILE,
    number: 3,
    status: 'made',
    records: 1,
    totalMinor: 250_000,
    currency: 'GBP',
    firstOn: '2026-12-12',
    lastOn: '2026-12-12',
    madeAt: '2026-12-22T09:00:00.000Z',
    madeBy: 'Ann Example',
    settledAt: null,
    settledBy: null,
    kinds: [{ kind: 'payment', records: 1, totalMinor: 250_000 }],
    unnamed: 0,
    filename: 'accounts-file-3.csv',
    headings: ['Date', 'Account', 'Debit', 'Credit'],
    rows: [
      ['12/12/2026', '300', '2500.00', ''],
      ['12/12/2026', '1200', '', '2500.00'],
    ],
    lines: 2,
    ...overrides,
  });
  const bodyOf = (sent: ReturnType<typeof stubFetch>, method: string) =>
    sent.find(({ key }) => key.startsWith(method))?.body;

  it('is linked with a layout to start from and a currency', async () => {
    const sent = stubFetch({
      'GET /accounts-link': ok(overview({ link: null, canKeepCredentials: false })),
      'POST /accounts-link': { status: 201, body: byFile({ steps: ['codes'] }) },
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([]),
    });
    open('/payments/accounts', manager);
    await userEvent.click(await screen.findByRole('radio', { name: /A file to import/ }));
    await userEvent.selectOptions(screen.getByLabelText('What you import it into'), 'sage50');
    await userEvent.selectOptions(
      screen.getByLabelText('Currency your accounts are kept in'),
      'EUR',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Link it' }));
    expect(await screen.findByText('Enter your account codes')).toBeTruthy();
    expect(bodyOf(sent, 'POST')).toMatchObject({
      package: 'file',
      layout: 'sage50',
      currency: 'EUR',
    });
  });

  it('is made of the records chosen, and opens', async () => {
    const sent = stubFetch({
      'GET /accounts-link': ok(byFile()),
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([first]),
      'POST /accounts-link/files': { status: 201, body: file() },
      [`GET /accounts-link/files/${FILE}`]: ok(file()),
    });
    open('/payments/accounts', sender);
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Select payment of/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Make a file of these' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'File 3' })).toBeTruthy();
    expect(bodyOf(sent, 'POST')).toEqual({
      upTo: null,
      records: [{ kind: 'payment', sourceId: id(410), turn: 1 }],
    });
  });

  it('is made of everything ready up to a day', async () => {
    const sent = stubFetch({
      'GET /accounts-link': ok(byFile()),
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([first]),
      'POST /accounts-link/files': { status: 201, body: file() },
      [`GET /accounts-link/files/${FILE}`]: ok(file()),
    });
    open('/payments/accounts', sender);
    await userEvent.click(await screen.findByRole('button', { name: 'Make the file' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'File 3' })).toBeTruthy();
    expect(bodyOf(sent, 'POST')).toMatchObject({ records: null });
    expect(screen.queryByRole('button', { name: 'Read them again now' })).toBeNull();
  });

  it('is marked as imported, or taken back once asked', async () => {
    const sent = stubFetch({
      [`GET /accounts-link/files/${FILE}`]: ok(file()),
      [`POST /accounts-link/files/${FILE}/imported`]: ok(file({ status: 'imported' })),
      [`POST /accounts-link/files/${FILE}/not-imported`]: ok(file()),
      [`POST /accounts-link/files/${FILE}/take-back`]: ok(
        file({ status: 'taken_back', kinds: [], rows: [], lines: 0 }),
      ),
    });
    const confirm = async (name: string) => {
      await userEvent.click(screen.getByRole('button', { name }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name }));
    };
    open(`/payments/accounts/files/${FILE}`, sender);
    await userEvent.click(await screen.findByRole('button', { name: 'It has been imported' }));
    expect(await screen.findByText(/1 record now count/)).toBeTruthy();
    await confirm('It was not imported');
    expect(await screen.findByText('No longer marked as imported.')).toBeTruthy();
    await confirm('Take it back');
    expect(await screen.findByText(/Everything in it is ready again/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Download/ })).toBeNull();
    expect(sent).toHaveLength(4);
  });

  it('offers to make the first one only to someone who can', async () => {
    const reads = {
      'GET /accounts-link': ok(byFile()),
      'GET /accounts-link/files?page=1': ok({ files: [], total: 0, page: 1, pageSize: 25 }),
    };
    stubFetch(reads);
    open('/payments/accounts/files', manager);
    expect(await screen.findByText(/can make one/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Make one from what is ready' })).toBeNull();
    cleanup();
    stubFetch(reads);
    open('/payments/accounts/files', sender);
    expect(await screen.findByRole('link', { name: 'Make one from what is ready' })).toBeTruthy();
  });

  it('gives a reader the file to look at, with nothing to press', async () => {
    stubFetch({ [`GET /accounts-link/files/${FILE}`]: ok(file()) });
    open(`/payments/accounts/files/${FILE}`, reader);
    expect(await screen.findByText('Every line of it.', { exact: false })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Download|import|back/i })).toBeNull();
  });

  it('takes codes pasted in, and says which line is wrong', async () => {
    const sent = stubFetch({
      'GET /accounts-link': ok(byFile()),
      'GET /accounts-link/choices': ok({ ...choices, accounts: [], banks: [], categories: [] }),
      'PUT /accounts-link/codes': ok(choices),
    });
    open('/payments/accounts/codes', manager);
    const accounts = await screen.findByLabelText('Accounts');
    await userEvent.click(accounts);
    await userEvent.paste('4000\tGrants\n\n4000\tGrants again');
    await userEvent.click(screen.getByRole('button', { name: 'Save the codes' }));
    expect(
      (await screen.findAllByText('Line 3: This code is on the list twice.')).length,
    ).toBeGreaterThan(0);
    await userEvent.clear(accounts);
    await userEvent.paste('4000\tGrants');
    await userEvent.click(screen.getByRole('button', { name: 'Add a category' }));
    await userEvent.type(screen.getByLabelText('Name'), 'Department');
    await userEvent.click(screen.getByLabelText('Options of Department'));
    await userEvent.paste('10, Arts');
    await userEvent.click(screen.getByRole('button', { name: 'Save the codes' }));
    // The result is a notice, with what to do next inside it.
    const saved = await screen.findByText('Saved');
    expect(saved.closest('[role="status"]')?.textContent).toContain(
      'Next, choose where each part goes',
    );
    expect(bodyOf(sent, 'PUT')).toEqual({
      currency: 'GBP',
      accounts: [{ code: '4000', name: 'Grants' }],
      banks: [],
      categories: [{ id: null, name: 'Department', options: [{ code: '10', name: 'Arts' }] }],
    });
  });

  it('is laid out again, with a column moved and another added, and shows how it looks', async () => {
    const sent = stubFetch({
      'GET /accounts-link': ok(byFile()),
      'GET /accounts-link/choices': ok(choices),
      'PUT /accounts-link/layout': ok(byFile()),
    });
    open('/payments/accounts/layout', manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Down\s*Date$/ }));
    // Where it moved to is a quiet line: nothing is saved yet, so it does not wear the tick.
    expect(screen.getByText(/^Moved to 2 of \d+\.$/).tagName).toBe('P');
    await userEvent.click(screen.getByRole('button', { name: 'Add a column' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText('What it holds'), 'payee');
    await userEvent.type(within(dialog).getByLabelText(/^Most characters/), '8');
    // Only words can be cut to fit, so the limit goes with them.
    await userEvent.selectOptions(within(dialog).getByLabelText('What it holds'), 'text');
    expect(within(dialog).queryByLabelText(/^Most characters/)).toBeNull();
    await userEvent.type(within(dialog).getByLabelText(/^The words/), 'T9');
    await userEvent.type(within(dialog).getByLabelText(/^Heading/), 'Tax Code');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add it' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // Closing the dialog saves nothing by itself.
    expect(bodyOf(sent, 'PUT')).toBeUndefined();
    expect(screen.getAllByRole('cell', { name: 'T9' }).length).toBeGreaterThan(1);
    await userEvent.click(screen.getByRole('button', { name: 'Save the layout' }));
    expect(await screen.findByText(/^Layout saved/)).toBeTruthy();
    expect(screen.queryByText(/^Moved to/)).toBeNull();
    expect(bodyOf(sent, 'PUT')).toMatchObject({
      columns: [
        { heading: 'Account' },
        { heading: 'Date' },
        { heading: 'Debit' },
        { heading: 'Credit' },
        { heading: 'Tax Code', text: 'T9', most: null },
      ],
    });
  });

  it('says when somebody else has changed the layout, keeps what was laid out, and saves it again', async () => {
    const openedAt: (string | null)[] = [];
    stubFetch({
      'GET /accounts-link': ok(byFile()),
      'GET /accounts-link/choices': ok(choices),
      'PUT /accounts-link/layout': refusedOnce(openedAt, byFile()),
    });
    open('/payments/accounts/layout', manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Down\s*Date$/ }));
    const save = screen.getByRole('button', { name: 'Save the layout' });
    await userEvent.click(save);
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(screen.getByText(/^Moved to 2 of \d+\.$/)).toBeTruthy();
    await userEvent.click(save);
    expect(await screen.findByText(/^Layout saved/)).toBeTruthy();
    // The next save goes on from the copy just saved.
    await userEvent.click(screen.getByRole('button', { name: /^Down\s*Account$/ }));
    await userEvent.click(save);
    await waitFor(() => {
      expect(openedAt).toEqual(['2026-04-04T09:00:00.000Z', null, '2026-04-04T09:00:00.000Z']);
    });
  });

  it('refuses a layout with no amount, beside the columns', async () => {
    stubFetch({
      'GET /accounts-link': ok(byFile()),
      'GET /accounts-link/choices': ok(choices),
    });
    open('/payments/accounts/layout', manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Remove\s*Credit$/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save the layout' }));
    expect(
      (await screen.findAllByText(/^Have a column for the account and for the amount/)).length,
    ).toBeGreaterThan(0);
  });

  it('lets a member say a difference was put right', async () => {
    const inFile = { file: { id: FILE, number: 3 }, package: 'file', status: 'sent' };
    stubFetch({
      [`GET /accounts-link/records/${RECORD}`]: ok(
        sentDetail({ ...inFile, difference: 'gone_here' }),
      ),
      [`POST /accounts-link/records/${RECORD}/put-right`]: ok(
        sentDetail({ ...inFile, putRightAt: '2026-12-23T09:00:00.000Z' }),
      ),
    });
    open(`/payments/accounts/records/${RECORD}`, sender);
    await userEvent.click(await screen.findByRole('button', { name: 'It has been put right' }));
    expect(await screen.findByText('Marked as put right.')).toBeTruthy();
    expect(screen.queryByText('Fairfold and your accounts disagree')).toBeNull();
  });
});

/** The packages that are linked straight to, and take more than Xero does to set up. */
describe('QuickBooks Online and Sage Intacct', () => {
  const RETURN = 'https://console.example.org/synthetic/payments/accounts/connected';
  const linkedTo = (name: string, link: Record<string, unknown> = {}, rest = {}) =>
    overview({ link: { ...overview().link, package: name, ...link }, ...rest });
  const signedOut = (link: Record<string, unknown> = {}) =>
    linkedTo(
      'quickbooks',
      { status: 'new', refreshedAt: null, organisationName: null, ...link },
      { steps: ['sign_in'] },
    );
  const SETTINGS = '/payments/accounts/settings';

  it('links QuickBooks with an app of its own, then sends a member there to sign in', async () => {
    const leaveFor = vi.spyOn(leave, 'leaveFor').mockReturnValue();
    const sent = stubFetch({
      'GET /accounts-link': ok(overview({ link: null })),
      'POST /accounts-link': { status: 201, body: signedOut() },
      'POST /accounts-link/sign-in': ok({ address: 'https://appcenter.intuit.com/connect' }),
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([]),
    });
    open('/payments/accounts', manager);
    await userEvent.click(await screen.findByRole('radio', { name: /QuickBooks Online/ }));
    expect(screen.getByText(RETURN)).toBeTruthy();
    expect(screen.getByText(/Use a test company, or send one record and check it/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Client ID'), 'ABC123');
    await userEvent.type(screen.getByLabelText('Client secret'), 'not-a-real-secret');
    await userEvent.click(screen.getByRole('checkbox', { name: /test companies/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Link it' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in to QuickBooks Online' }),
    );
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('https://appcenter.intuit.com/connect');
    });
    expect(screen.queryByText(/^Reading your accounts/)).toBeNull();
    expect(sent.find(({ key }) => key === 'POST /accounts-link')?.body).toMatchObject({
      package: 'quickbooks',
      accountName: 'ABC123',
      testCompany: true,
    });
  });

  it('asks a reader to find someone who can sign in', async () => {
    stubFetch({
      'GET /accounts-link': ok(signedOut()),
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([]),
    });
    open('/payments/accounts', reader);
    expect(await screen.findByText('Sign in to QuickBooks Online to carry on')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Sign in/ })).toBeNull();
  });

  it('finishes a sign-in once the member says to', async () => {
    const sent = stubFetch({
      'POST /accounts-link/sign-in/finish': ok(linkedTo('quickbooks', { signedIn: true })),
      'GET /accounts-link': ok(linkedTo('quickbooks', { signedIn: true })),
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([]),
    });
    open('/payments/accounts/connected?code=AB-1&state=1.bm90ZQ&realmId=4620816365', manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Finish linking' }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/payments/accounts');
    });
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({
      code: 'AB-1',
      state: '1.bm90ZQ',
      companyId: '4620816365',
    });
  });

  it.each(['error=access_denied&state=1.bm90ZQ', 'code=AB-1', ''])(
    'finishes nothing where the member came back with "%s"',
    async (query) => {
      stubFetch({});
      open(`/payments/accounts/connected?${query}`, manager);
      expect(
        await screen.findByText('You are not signed in to your accounts package'),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Finish linking' })).toBeNull();
    },
  );

  it('links Sage Intacct with whom to sign in as and the currency it is in', async () => {
    const sent = stubFetch({
      'GET /accounts-link': ok(overview({ link: null })),
      'POST /accounts-link': {
        status: 201,
        body: linkedTo('intacct', { status: 'new', refreshedAt: null }),
      },
      'GET /accounts-link/ready?show=all&q=&page=1': readyList([]),
    });
    open('/payments/accounts', manager);
    await userEvent.click(await screen.findByRole('radio', { name: /Sage Intacct/ }));
    await userEvent.type(screen.getByLabelText('Client ID'), 'ABC123');
    await userEvent.type(screen.getByLabelText('Client secret'), 'not-a-real-secret');
    await userEvent.type(screen.getByLabelText('Signs in as'), 'fairfold@synthetic');
    await userEvent.click(screen.getByRole('button', { name: 'Link it' }));
    expect(await screen.findByText('Reading your accounts from Sage Intacct')).toBeTruthy();
    expect(sent.find(({ key }) => key === 'POST /accounts-link')?.body).toMatchObject({
      package: 'intacct',
      signInAs: 'fairfold@synthetic',
      currency: 'GBP',
    });
  });

  it('has a member choose the journal Sage Intacct entries go in, and whether they are drafts', async () => {
    const sent = stubFetch({
      'GET /accounts-link': ok(linkedTo('intacct')),
      'GET /accounts-link/choices': ok({
        ...choices,
        journals: [{ id: 'GJ', name: 'General journal', class: null, code: null }],
      }),
      'PUT /accounts-link/settings': ok(linkedTo('intacct')),
    });
    open(SETTINGS, manager);
    await userEvent.selectOptions(await screen.findByLabelText('Journal'), 'GJ');
    expect(screen.getByRole('group', { name: 'How journal entries arrive' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'How a payment arrives' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save the settings' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toMatchObject({
        journalId: 'GJ',
      });
    });
  });

  it('says that QuickBooks keeps no drafts, and names its accounts without their ids', async () => {
    stubFetch({
      'GET /accounts-link': ok(linkedTo('quickbooks', { signedIn: true })),
      'GET /accounts-link/choices': ok(choices),
    });
    open(SETTINGS, manager);
    expect(await screen.findByText(/QuickBooks Online keeps no drafts of these/)).toBeTruthy();
    const grants = within(screen.getByLabelText('Grants awarded'));
    expect(grants.getByRole('option', { name: 'Prizes' })).toBeTruthy();
    expect(screen.queryByLabelText('Journal')).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in to QuickBooks Online again' })).toBeTruthy();
  });
});
