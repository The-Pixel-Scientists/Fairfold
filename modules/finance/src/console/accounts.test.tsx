// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, session, stubFetch } from './harness.test.tsx';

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
  accounts: { grants: '300', work: '320', payable: '840', bank: 'practice-grants', returned: null },
  programmeCategoryId: 'programme',
  fundCategoryId: null,
};

const overview = (overrides: Record<string, unknown> = {}) => ({
  link: {
    id: id(401),
    package: 'practice',
    accountName: null,
    organisationName: 'Practice accounts',
    organisationCurrency: 'GBP',
    status: 'working',
    problem: null,
    refreshedAt: '2026-12-22T07:00:00.000Z',
    checkedAt: '2026-12-22T07:00:00.000Z',
    createdAt: '2026-04-01T09:00:00.000Z',
    settings: linkSettings,
  },
  canKeepCredentials: true,
  steps: [],
  counts: { ready: 2, held: 1, waiting: 0, failed: 1, sent: 40, leftOut: 1, differs: 0 },
  unmapped: 0,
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
  createdAt: '2026-11-30T10:00:00.000Z',
  ...overrides,
});
const sentDetail = (overrides: Record<string, unknown> = {}) => ({
  ...sentRecord(),
  package: 'practice',
  lines: [line()],
  attempts: 1,
  sentBy: 'Ann Example',
  link: null,
  settles: null,
  settledBy: [],
  ...overrides,
});

const choices = {
  accounts: [
    { id: '300', name: 'Grants awarded', class: 'expense' },
    { id: '310', name: 'Prizes', class: 'expense' },
    { id: '840', name: 'Grants payable', class: 'liability' },
  ],
  banks: [{ id: 'practice-grants', name: 'Grants account', class: 'bank' }],
  categories: [
    {
      id: 'programme',
      name: 'Programme',
      class: null,
      options: [{ id: 'programme-1', name: 'Communities', class: null }],
    },
  ],
  mappings: [
    {
      subject: 'programme',
      key: PROGRAMME,
      name: 'Warm Rooms',
      code: null,
      accountCode: null,
      optionId: null,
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

  it('offers only practice accounts where the server cannot keep credentials', async () => {
    stubFetch({ 'GET /accounts-link': ok(overview({ link: null, canKeepCredentials: false })) });
    open('/payments/accounts', manager);
    expect(
      await screen.findByText('Only practice accounts can be linked on this server'),
    ).toBeTruthy();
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
      optionId: 'programme-1',
    });
  });
});
