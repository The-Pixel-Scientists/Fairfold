// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fundsMessages, fundsRefusals } from '../contracts/index.ts';
import {
  approver,
  award,
  AWARD,
  coast,
  COAST,
  donorViews,
  fundPage,
  general,
  GENERAL,
  id,
  lastYear,
  manager,
  move,
  MOVE,
  ok,
  open,
  PAYMENT,
  period,
  refused,
  refusedOnce,
  session,
  settings,
  stubFetch,
  YEAR,
} from './harness.test.tsx';
import { keyFor, nextPeriod } from './SettingsPage.tsx';

const openFunds = { 'GET /funds?show=open': ok(fundPage([coast(), general()])) };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the funds an award draws on', () => {
  const page = { ...openFunds, [`GET /award-funds/${AWARD}`]: ok(award()) };
  const check = `POST /award-funds/${AWARD}/check`;
  const save = `PUT /award-funds/${AWARD}`;

  it('shares an award between two funds, and asks for a reason where one is limited', async () => {
    const funds = [
      { fundId: GENERAL, amountMinor: 300_000 },
      { fundId: COAST, amountMinor: 200_000 },
    ];
    const shares = [
      { ...funds[0], fundName: 'General fund', warnings: [], reason: '' },
      { ...funds[1], fundName: 'Coast fund', warnings: ['after_end'], reason: 'The donor agreed.' },
    ];
    const sent = stubFetch({
      ...page,
      [check]: ok({
        funds: [
          { fundId: GENERAL, warnings: [] },
          { fundId: COAST, warnings: ['after_end'] },
        ],
      }),
      [save]: ok(award({ funds: shares } as Parameters<typeof award>[0])),
    });
    open(`/funds/awards/${AWARD}`, manager);
    expect(await screen.findByText('The funds add up to £5,000.')).toBeTruthy();
    const first = screen.getByLabelText('Amount');
    await userEvent.clear(first);
    await userEvent.type(first, '3000');
    expect(screen.getByText('£2,000 of £5,000 has no fund.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Add another fund' }));
    await userEvent.selectOptions(screen.getByLabelText('Fund 2'), COAST);
    expect(screen.getByLabelText<HTMLInputElement>('Amount 2').value).toBe('2000');
    await userEvent.type(
      await screen.findByLabelText('Why you are going ahead'),
      'The donor agreed.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save funds' }));
    expect(await screen.findByText('The funds for this award are saved.')).toBeTruthy();
    expect(sent.to(save)).toEqual([{ funds, reason: 'The donor agreed.' }]);
    expect(screen.getByText('These funds went ahead with a warning')).toBeTruthy();
  });

  it('checks the split again once what a donor said is recorded', async () => {
    const views = `/award-funds/${AWARD}/donor-views`;
    let declined = false;
    const sent = stubFetch({
      ...page,
      [`GET /award-funds/${AWARD}`]: ok(
        award({
          funds: [
            {
              fundId: COAST,
              fundName: 'Coast fund',
              amountMinor: 500_000,
              warnings: [],
              reason: '',
            },
          ],
        }),
      ),
      [check]: () =>
        ok({ funds: [{ fundId: COAST, warnings: declined ? ['donor_declined'] : [] }] }),
      [`GET ${views}`]: ok(donorViews()),
      [`POST ${views}`]: () => {
        declined = true;
        return ok(donorViews());
      },
    });
    open(`/funds/awards/${AWARD}`, manager);
    await waitFor(() => {
      expect(sent.to(check)).toHaveLength(1);
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Record what the donor said' }),
    );
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.selectOptions(dialog.getByLabelText('What they said'), 'declined');
    await userEvent.click(dialog.getByRole('button', { name: 'Record it' }));
    expect(await screen.findByText('Check these before you save')).toBeTruthy();
    expect(sent.to(check)).toHaveLength(2);
    expect(sent.to(check)[1]).toEqual(sent.to(check)[0]);
  });

  it('asks for the reason once the server has said one is needed', async () => {
    stubFetch({ ...page, [save]: refused(fundsRefusals.warned) });
    open(`/funds/awards/${AWARD}`, manager);
    expect(await screen.findByRole('button', { name: 'Save funds' })).toBeTruthy();
    expect(screen.queryByLabelText('Why you are going ahead')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save funds' }));
    expect(await screen.findByLabelText('Why you are going ahead')).toBeTruthy();
  });

  it('says when somebody else has chosen since, keeps the split, and saves it when told to again', async () => {
    const openedAt: (string | null)[] = [];
    const savedAt = '2026-12-02T09:00:00.000Z';
    stubFetch({
      ...page,
      [check]: ok({ funds: [] }),
      [save]: refusedOnce(openedAt, award({ updatedAt: savedAt })),
    });
    open(`/funds/awards/${AWARD}`, manager);
    await userEvent.selectOptions(await screen.findByLabelText('Fund'), COAST);
    const button = screen.getByRole('button', { name: 'Save funds' });
    await userEvent.click(button);
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(screen.getByLabelText<HTMLSelectElement>('Fund').value).toBe(COAST);
    await userEvent.click(button);
    expect(await screen.findByText('The funds for this award are saved.')).toBeTruthy();
    // The form stays open, so its next save is from the copy it has just saved.
    await userEvent.click(button);
    await waitFor(() => {
      expect(openedAt).toEqual([award().updatedAt, null, savedAt]);
    });
  });

  it('gives a payment funds of its own, with its problems beside its own fields', async () => {
    const key = `PUT /award-funds/${AWARD}/payments/${PAYMENT}`;
    const [payment] = award().payments;
    const answers = [
      refused('Check what you entered.', [
        { field: 'body.funds', message: fundsRefusals.notPayment },
      ]),
      ok(award({ payments: payment === undefined ? [] : [{ ...payment, own: true }] })),
    ];
    const sent = stubFetch({ ...page, [key]: () => answers.shift() ?? refused('Once too often.') });
    open(`/funds/awards/${AWARD}`, manager);
    await userEvent.click(await screen.findByRole('button', { name: /Give it its own funds/ }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.selectOptions(dialog.getByLabelText('Fund'), COAST);
    await userEvent.click(dialog.getByRole('button', { name: 'Save funds' }));
    const problem = await dialog.findByRole('link', { name: fundsRefusals.notPayment });
    expect(problem.getAttribute('href')).toBe('#payment.funds');
    await userEvent.click(dialog.getByRole('button', { name: 'Save funds' }));
    expect(await screen.findByText('Its own funds')).toBeTruthy();
    expect(sent.to(key)[0]).toEqual({
      funds: [{ fundId: COAST, amountMinor: 250_000 }],
      reason: '',
    });
  });

  it('only shows the funds to someone who may not change them', async () => {
    stubFetch(page);
    open(`/funds/awards/${AWARD}`, session());
    expect(await screen.findByRole('link', { name: 'General fund' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save funds' })).toBeNull();
    expect(screen.queryByRole('button', { name: /own funds/ })).toBeNull();
  });

  it('leads to the grant or the project only for somebody who may open it (#1193)', async () => {
    const links = async (permissions: string[], use: 'grants' | 'activities') => {
      cleanup();
      stubFetch({ ...page, [`GET /award-funds/${AWARD}`]: ok(award({ use })) });
      open(`/funds/awards/${AWARD}`, session(permissions));
      await screen.findByRole('link', { name: 'General fund' });
      return screen.queryAllByRole('link', { name: /^Open the / }).length;
    };
    expect(await links([], 'activities')).toBe(0);
    expect(await links(['grants.applications.read'], 'activities')).toBe(0);
    expect(await links(['dca.records.read'], 'activities')).toBe(1);
    expect(await links([], 'grants')).toBe(0);
    expect(await links(['grants.applications.read'], 'grants')).toBe(1);
  });
});

describe('a move between budgets', () => {
  const page = `GET /fund-moves/${MOVE}`;

  it('warns before money leaves a restricted fund, and sends the move', async () => {
    const sent = stubFetch({
      ...openFunds,
      'GET /fund-periods': ok({ periods: [period(), lastYear] }),
      'POST /fund-moves': { status: 201, body: move() },
      [page]: ok(move()),
    });
    open('/funds/moves/new', manager);
    const from = await screen.findByLabelText('Take from');
    await userEvent.click(screen.getByRole('button', { name: 'Ask for approval' }));
    expect(await screen.findByRole('link', { name: fundsMessages.fund })).toBeTruthy();
    await userEvent.selectOptions(from, COAST);
    expect(screen.getByText('Check the donor allows this')).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('Give to'), GENERAL);
    await userEvent.type(screen.getByLabelText('Amount'), '3000');
    await userEvent.type(screen.getByLabelText('Why the money should move'), 'The donor agreed.');
    await userEvent.click(screen.getByRole('button', { name: 'Ask for approval' }));
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/funds/moves/${MOVE}`);
    });
    expect(sent.to('POST /fund-moves')).toEqual([
      {
        fromFundId: COAST,
        fromPeriodId: YEAR,
        toFundId: GENERAL,
        toPeriodId: YEAR,
        amountMinor: 300_000,
        reason: 'The donor agreed.',
      },
    ]);
  });

  it('is approved by someone else, who sees what to check first', async () => {
    stubFetch({
      [page]: ok(move({ warnings: ['leaves_short'] })),
      [`POST /fund-moves/${MOVE}/approve`]: ok(
        move({
          status: 'applied',
          approval: { approvals: 1, requiredApprovals: 1, canDecide: false, canWithdraw: false },
          settledBy: 'Ben Example',
          settledAt: '2026-12-02T10:00:00.000Z',
        }),
      ),
    });
    open(`/funds/moves/${MOVE}`, approver);
    expect(await screen.findByText('Check this before you decide')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Approve move' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve move' }),
    );
    expect(await screen.findByText('Move approved. Both budgets have changed.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve move' })).toBeNull();
  });

  it('says when it has become worse, by how much, and asks to confirm (#1107)', async () => {
    const approve = `POST /fund-moves/${MOVE}/approve?confirmed=yes`;
    const sent = stubFetch({
      [page]: ok(
        move({ now: { warnings: ['leaves_short'], freeAfterMinor: -2_890_000, worse: true } }),
      ),
      [approve]: ok(move({ status: 'applied' })),
    });
    open(`/funds/moves/${MOVE}`, approver);
    expect(
      await screen.findByText('This has become worse since the move was asked for.'),
    ).toBeTruthy();
    expect(screen.getByText(/would be £28,900 below nothing in/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Approve move' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/£28,900 below nothing, which it did not/)).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Approve move anyway' }));
    expect(await screen.findByText('Move approved. Both budgets have changed.')).toBeTruthy();
    expect(sent.to(approve)).toHaveLength(1);
  });

  it('is only withdrawn by whoever asked for it', async () => {
    const mine = { approvals: 0, requiredApprovals: 1, canDecide: false, canWithdraw: true };
    const withdraw = `POST /fund-moves/${MOVE}/withdraw`;
    const sent = stubFetch({
      [page]: ok(move({ approval: mine })),
      [withdraw]: ok(move({ status: 'withdrawn', approval: { ...mine, canWithdraw: false } })),
    });
    open(`/funds/moves/${MOVE}`, manager);
    expect(
      await screen.findByText('You asked for this, so someone else must approve it.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve move' })).toBeNull();
    // It asks first, and cancelling sends nothing.
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw move' }));
    const question = await screen.findByRole('dialog', { name: 'Withdraw the move of £3,000?' });
    expect(within(question).getByText(/you would have to ask again\.$/)).toBeTruthy();
    await userEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.to(withdraw)).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Withdraw move' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw move' }),
    );
    expect(await screen.findByText(/^Move withdrawn/)).toBeTruthy();
    expect(sent.to(withdraw)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Withdraw move' })).toBeNull();
  });
});

describe('types and periods', () => {
  const page = {
    ...openFunds,
    'GET /fund-settings': ok(settings),
    'GET /fund-periods': ok({ periods: [period(), lastYear] }),
  };

  it('adds a type under a key of its own, beside those there are', async () => {
    const added = {
      key: 'named_gift',
      label: 'Named gift!',
      treatment: 'restricted',
      description: '',
      archived: false,
    };
    const sent = stubFetch({
      ...page,
      'PUT /fund-settings': ok({ ...settings, types: [...settings.types, added] }),
    });
    open('/funds/settings', manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a type' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Name'), 'Named gift!');
    await userEvent.click(dialog.getByRole('button', { name: 'Add type' }));
    expect(await screen.findByText('Types of fund saved.')).toBeTruthy();
    expect(sent.to('PUT /fund-settings')).toEqual([
      { types: [...settings.types, added], warnDays: settings.warnDays, incomeFundId: null },
    ]);
  });

  it('warns that another fund for income takes the gifts there were already', async () => {
    const chosen = { ...settings, incomeFundId: GENERAL };
    const sent = stubFetch({
      ...page,
      'GET /fund-settings': ok(chosen),
      'PUT /fund-settings': ok({ ...chosen, incomeFundId: COAST }),
    });
    open('/funds/settings', manager);
    const choice = await screen.findByLabelText('Fund that gifts go to when nobody chose one');
    const warning = 'This moves what came in before today too';
    expect(screen.queryByText(warning)).toBeNull();
    await userEvent.selectOptions(choice, COAST);
    expect(screen.getByText(warning)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save fund for income' }));
    expect(await screen.findByText('Fund for income saved.')).toBeTruthy();
    expect(screen.queryByText(warning)).toBeNull();
    expect(sent.to('PUT /fund-settings')).toMatchObject([{ incomeFundId: COAST }]);
  });

  it('offers the year after the latest period as the next one', async () => {
    const next = period({
      id: id(12),
      name: '2027 to 2028',
      startsOn: '2027-04-01',
      endsOn: '2028-03-31',
      current: false,
    });
    const sent = stubFetch({ ...page, 'POST /fund-periods': { status: 201, body: next } });
    open('/funds/settings', manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a period' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Name'), '2027 to 2028');
    await userEvent.click(dialog.getByRole('button', { name: 'Add period' }));
    expect(await screen.findByText(/^2027 to 2028 saved/)).toBeTruthy();
    expect(sent.to('POST /fund-periods')).toEqual([
      { name: '2027 to 2028', startsOn: '2027-04-01', endsOn: '2028-03-31' },
    ]);
  });

  it('refuses days that are not a number before sending them', async () => {
    const sent = stubFetch(page);
    open('/funds/settings', manager);
    const days = await screen.findByLabelText("Days ahead to say a fund's last day is coming up");
    await userEvent.clear(days);
    await userEvent.type(days, 'soon');
    await userEvent.click(screen.getByRole('button', { name: 'Save days' }));
    expect(await screen.findByRole('link', { name: fundsMessages.warnDays })).toBeTruthy();
    expect(sent.to('PUT /fund-settings')).toEqual([]);
  });

  it('shows a reader the settings with nothing to change', async () => {
    stubFetch(page);
    open('/funds/settings', session());
    expect(await screen.findByRole('table', { name: 'Your types of fund' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add|Change|Close|Save/ })).toBeNull();
  });

  it('makes keys that are words, never twice the same', () => {
    expect(keyFor('Held on trust', [])).toBe('held_on_trust');
    expect(keyFor('Held on trust', ['held_on_trust', 'held_on_trust_2'])).toBe('held_on_trust_3');
    expect(keyFor('2030', [])).toBe('fund_type');
  });

  it('follows a leap year with a whole year', () => {
    expect(nextPeriod({ endsOn: '2028-02-29' })).toEqual({
      startsOn: '2028-03-01',
      endsOn: '2029-02-28',
    });
  });
});
