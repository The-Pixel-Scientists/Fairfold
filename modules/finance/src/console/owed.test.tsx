// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, session, stubFetch } from './harness.test.tsx';
import type { Handler } from './harness.test.tsx';

const keeper = session(['finance.owed.manage', 'finance.accounts.send']);
const approver = session(['finance.write_offs.approve']);
const reader = session([]);

const OWED = id(200);
const WRITE_OFF = id(210);

const ok = (body: unknown) => ({ status: 200, body });

const settings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  kinds: [
    { key: 'unspent', label: 'Unspent grant', about: 'Money that was not spent.', archived: false },
    { key: 'old', label: 'Old kind', about: '', archived: true },
  ],
  templates: [
    { key: 'soon', name: 'Coming up', subject: 'Due soon', body: 'It is due soon.' },
    { key: 'first', name: 'First reminder', subject: 'It is late', body: 'Please pay it.' },
  ],
  chaseDays: 14,
};

const row = (overrides: Record<string, unknown> = {}) => ({
  id: OWED,
  reference: 'BACK-7',
  payer: { id: id(1), name: 'Riverside Trust' },
  kind: { key: 'unspent', label: 'Unspent grant' },
  amountMinor: 120_000,
  currency: 'GBP',
  agreedOn: '2026-10-01',
  state: 'late',
  receivedMinor: 40_000,
  leftMinor: 80_000,
  lateMinor: 30_000,
  lateSince: '2026-11-26',
  nextDueOn: '2027-01-26',
  nextDueMinor: 50_000,
  lastChasedOn: null,
  readyToChase: true,
  writeOffWaiting: false,
  ...overrides,
});

const detail = (overrides: Record<string, unknown> = {}) => ({
  ...row(),
  reason: 'The last part of the project did not go ahead.',
  closeReason: '',
  closedAt: null,
  closedBy: null,
  createdAt: '2026-10-01T10:00:00.000Z',
  createdBy: 'Ann Example',
  updatedAt: '2026-10-02T10:00:00.000Z',
  grant: { id: id(110), title: 'Warm Rooms', awardedOn: '2026-01-05', path: `/grants/${id(110)}` },
  plans: [
    {
      version: 1,
      reason: '',
      agreedAt: '2026-10-01T10:00:00.000Z',
      by: 'Ann Example',
      dates: [
        { dueOn: '2026-11-26', amountMinor: 70_000, coveredMinor: 40_000 },
        { dueOn: '2027-01-26', amountMinor: 50_000, coveredMinor: 0 },
      ],
    },
  ],
  receipts: [
    {
      id: id(220),
      receivedOn: '2026-11-20',
      amountMinor: 40_000,
      reference: 'BACK-7',
      note: '',
      voided: false,
      onGrant: true,
      by: 'Ann Example',
    },
  ],
  chases: [],
  writeOffs: [],
  accountsRecordId: null,
  ...overrides,
});

const writeOff = (overrides: Record<string, unknown> = {}) => ({
  id: WRITE_OFF,
  amountMinor: 80_000,
  reason: 'The charity has closed.',
  status: 'requested',
  approvals: 0,
  requiredApprovals: 1,
  canDecide: true,
  canWithdraw: false,
  by: 'Ann Example',
  askedAt: '2026-12-17T11:20:00.000Z',
  settledBy: null,
  settledAt: null,
  ...overrides,
});

const overview = {
  currency: 'GBP',
  totals: [{ currency: 'GBP', leftMinor: 80_000, lateMinor: 30_000, dueSoonMinor: 0 }],
  received: [{ currency: 'GBP', amountMinor: 40_000 }],
  counts: { open: 1, late: 1, readyToChase: 1, writeOffsWaiting: 0 },
  ages: [
    { age: 'not_due', leftMinor: 50_000, owed: 1 },
    { age: 'to_30', leftMinor: 30_000, owed: 1 },
  ],
  months: [{ month: '2026-11', receivedMinor: 40_000, dueMinor: 0 }],
};

const list = (owed: readonly unknown[], total = owed.length) =>
  ok({
    owed,
    total,
    page: 1,
    pageSize: 25,
    left: owed.length === 0 ? [] : [{ currency: 'GBP', amountMinor: 80_000 }],
  });

/** What the page of one record reads as it opens. */
const record = (body: unknown = detail()): Record<string, Handler | { status: number }> => ({
  [`GET /owed/${OWED}`]: ok(body),
  'GET /owed-settings': ok(settings),
  [`GET /owed/${OWED}/tasks`]: ok({ tasks: [], assignable: [] }),
});

const path = `/payments/owed/${OWED}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('money owed', () => {
  it('shows what is late, what to chase and every record', async () => {
    stubFetch({
      'GET /owed-overview': ok(overview),
      'GET /owed-settings': ok(settings),
      'GET /owed?show=open&q=&page=1': list([row()]),
    });
    open('/payments/owed', keeper);
    expect(await screen.findByText('1 late payment to chase')).toBeTruthy();
    const table = screen.getAllByRole('table')[0] as HTMLElement;
    expect(within(table).getByRole('link', { name: 'Riverside Trust' })).toHaveProperty(
      'pathname',
      path,
    );
    expect(within(table).getByText('of £1,200')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Record money owed' })).toBeTruthy();
  });

  it('says who cancelled one, when and why, in the list (#1139)', async () => {
    const closed = { at: '2026-12-17T11:20:00.000Z', by: 'Ann Example', reason: 'Recorded twice.' };
    stubFetch({
      'GET /owed-overview': ok(overview),
      'GET /owed-settings': ok(settings),
      'GET /owed?show=closed&q=&page=1': list([row({ state: 'cancelled', leftMinor: 0, closed })]),
    });
    open('/payments/owed?show=closed', keeper);
    expect(await screen.findByText(/by Ann Example: Recorded twice\./)).toBeTruthy();
  });

  it('offers no cancelling once a write-off has been asked for (#1139)', async () => {
    const nothingIn = { receivedMinor: 0, leftMinor: 120_000, receipts: [] };
    stubFetch(record(detail({ ...nothingIn, writeOffs: [writeOff({ status: 'withdrawn' })] })));
    open(path, keeper);
    expect(await screen.findByText(/one person cannot cancel this/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'It was not owed: cancel this' })).toBeNull();
    cleanup();
    stubFetch(record(detail(nothingIn)));
    open(path, keeper);
    expect(
      await screen.findByRole('button', { name: 'It was not owed: cancel this' }),
    ).toBeTruthy();
  });

  it('searches and filters in the address, and says when nothing matches', async () => {
    const sent = stubFetch({
      'GET /owed-overview': ok(overview),
      'GET /owed-settings': ok(settings),
      'GET /owed?show=open&q=&page=1': list([row()]),
      'GET /owed?show=settled&q=&page=1': list([]),
    });
    open('/payments/owed', reader);
    await userEvent.selectOptions(await screen.findByLabelText('Show'), 'settled');
    expect(await screen.findByText('Nothing matches.')).toBeTruthy();
    expect(window.location.search).toBe('?show=settled');
    expect(sent.at(-1)?.key).not.toMatch(/^POST/);
    expect(screen.queryByRole('link', { name: 'Record money owed' })).toBeNull();
  });

  it('records money that came in, and says what is left', async () => {
    const sent = stubFetch({
      ...record(),
      [`POST /owed/${OWED}/receipts`]: ok(detail({ leftMinor: 50_000, receivedMinor: 70_000 })),
    });
    open(path, keeper);
    expect(
      await screen.findByRole('heading', { name: 'Riverside Trust owes you £800' }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Record money in' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/It is recorded on the grant as well/)).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText('How much came in'), '300');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record it' }));
    expect(await screen.findByText('£300 recorded. £500 is still owed.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toMatchObject({
      amountMinor: 30_000,
      reference: null,
    });
  });

  it('starts a reminder from the wording for late money, and sends what was typed', async () => {
    const sent = stubFetch({
      ...record(),
      [`GET /owed/${OWED}/reminder-choices`]: ok({
        people: [
          { id: id(300), name: 'Sam Example', canEmail: true },
          { id: id(301), name: 'Lee Example', canEmail: false },
        ],
        templates: settings.templates,
      }),
      [`POST /owed/${OWED}/reminders`]: ok(detail({ readyToChase: false })),
    });
    open(path, keeper);
    await userEvent.click(await screen.findByRole('button', { name: 'Send a reminder' }));
    const message = await screen.findByLabelText('Message');
    expect(message).toHaveProperty('value', 'Please pay it.');
    expect(screen.getByText(/1 other contact cannot be emailed/)).toBeTruthy();
    await userEvent.type(message, ' Thank you.');
    await userEvent.click(screen.getByRole('button', { name: 'Send the reminder' }));
    expect(await screen.findByText('Reminder to Sam Example on its way.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({
      personId: id(300),
      templateKey: 'first',
      subject: 'It is late',
      body: 'Please pay it. Thank you.',
    });
  });

  it('asks why before it asks for a write-off', async () => {
    const sent = stubFetch({
      ...record(),
      [`POST /owed/${OWED}/write-offs`]: ok(
        detail({
          writeOffWaiting: true,
          writeOffs: [writeOff({ canDecide: false, canWithdraw: true })],
        }),
      ),
    });
    open(path, keeper);
    await userEvent.click(await screen.findByRole('button', { name: 'Write off what is left' }));
    const dialog = await screen.findByRole('dialog');
    const ask = within(dialog).getByRole('button', { name: 'Ask for approval' });
    await userEvent.click(ask);
    expect(await within(dialog).findByText('There is a problem')).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
    await userEvent.type(within(dialog).getByRole('textbox'), 'The charity has closed.');
    await userEvent.click(ask);
    expect(await screen.findByText(/You asked for this, so someone else/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve the write-off' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Withdraw it' })).toBeTruthy();
  });

  it('lets someone else approve the write-off', async () => {
    const waiting = detail({ writeOffWaiting: true, writeOffs: [writeOff()] });
    const sent = stubFetch({
      ...record(waiting),
      [`POST /owed/${OWED}/write-offs/${WRITE_OFF}/approve`]: ok(
        detail({
          state: 'written_off',
          closedAt: '2026-12-22T10:00:00.000Z',
          closedBy: 'Bo Example',
          closeReason: 'The charity has closed.',
          writeOffs: [writeOff({ status: 'applied', approvals: 1, canDecide: false })],
        }),
      ),
    });
    open(path, approver);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve the write-off' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve the write-off' }));
    expect(await screen.findByText('£800 written off.')).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith('POST'))).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Record money in' })).toBeNull();
  });

  it('says what is missing before it records money owed', async () => {
    const sent = stubFetch({
      'GET /owed-choices': ok({ payer: null, currencies: ['GBP'], grants: [] }),
      'GET /owed-settings': ok(settings),
    });
    open('/payments/owed/new', keeper);
    const kind = await screen.findByLabelText('What kind of money it is');
    // An archived kind is kept on old records and not offered for new ones.
    expect(within(kind).queryByRole('option', { name: 'Old kind' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Record it' }));
    expect(await screen.findByText('There is a problem')).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
  });

  it('records money owed on a grant in instalments that add up', async () => {
    const sent = stubFetch({
      [`GET /owed-choices?grant=${id(110)}`]: ok({
        payer: { id: id(1), name: 'Riverside Trust' },
        currencies: ['GBP', 'EUR'],
        grants: [
          {
            id: id(110),
            title: 'Warm Rooms',
            awardedOn: '2026-01-05',
            path: `/grants/${id(110)}`,
            currency: 'GBP',
            paidMinor: 500_000,
            repaidMinor: 0,
          },
        ],
      }),
      'GET /owed-settings': ok(settings),
      'POST /owed': { status: 201, body: detail() },
      ...record(),
    });
    open(`/payments/owed/new?grant=${id(110)}`, keeper);
    await userEvent.selectOptions(
      await screen.findByLabelText('What kind of money it is'),
      'unspent',
    );
    await userEvent.type(screen.getByLabelText(/Why it is owed/), 'It was not spent.');
    await userEvent.type(screen.getByLabelText('Amount owed'), '100');
    await userEvent.click(screen.getByText('Split it into equal instalments'));
    const times = screen.getByLabelText('How many');
    await userEvent.clear(times);
    await userEvent.type(times, '3');
    const first = screen.getByRole('group', { name: 'Date of the first' });
    await userEvent.type(within(first).getByLabelText('Day'), '31');
    await userEvent.type(within(first).getByLabelText('Month'), '1');
    await userEvent.type(within(first).getByLabelText('Year'), '2027');
    await userEvent.click(screen.getByRole('button', { name: 'Fill in the dates' }));
    expect(await screen.findByText('£100 over 3 dates.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Record it' }));
    await waitFor(() => {
      expect(window.location.pathname).toBe(path);
    });
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toMatchObject({
      payerPartyId: id(1),
      grantId: id(110),
      amountMinor: 10_000,
      dates: [
        { dueOn: '2027-01-31', amountMinor: 3334 },
        { dueOn: '2027-02-28', amountMinor: 3333 },
        { dueOn: '2027-03-31', amountMinor: 3333 },
      ],
    });
  });

  it('adds a kind of money owed in the words of the organisation', async () => {
    const sent = stubFetch({
      'GET /owed-settings': ok(settings),
      'PUT /owed-settings': ok(settings),
    });
    open('/payments/owed/settings', keeper);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a kind' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Revolving fund');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add the kind' }));
    expect(await screen.findByText('Kinds saved.')).toBeTruthy();
    const { kinds } = sent.find(({ key }) => key.startsWith('PUT'))?.body as typeof settings;
    expect(kinds.map(({ label }) => label)).toEqual([
      'Unspent grant',
      'Old kind',
      'Revolving fund',
    ]);
  });

  it('asks before it removes a reminder, because its words go with it', async () => {
    const sent = stubFetch({
      'GET /owed-settings': ok(settings),
      'PUT /owed-settings': ok({ ...settings, templates: settings.templates.slice(1) }),
    });
    open('/payments/owed/settings', keeper);
    await userEvent.click(await screen.findByRole('button', { name: /^Remove\s*Coming up$/ }));
    const asked = await screen.findByRole('dialog', { name: 'Remove Coming up?' });
    expect(asked.textContent).toContain('cannot be brought back');
    // Nothing is saved until the question is answered.
    expect(sent.some(({ key }) => key.startsWith('PUT'))).toBe(false);
    await userEvent.click(within(asked).getByRole('button', { name: 'Remove reminder' }));
    expect(
      await screen.findByText('Coming up removed. Reminders already sent keep their words.'),
    ).toBeTruthy();
    const { templates } = sent.find(({ key }) => key.startsWith('PUT'))?.body as typeof settings;
    expect(templates.map(({ name }) => name)).toEqual(['First reminder']);
  });
});
