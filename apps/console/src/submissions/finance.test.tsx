// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { joined } from '../testing/names.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, detail, manager, ok, page, programmes, stages, summary, uuid } from './fixtures.ts';

setUpConsoleTests();

const one = detail();
const PATH = `/northfield/submissions/${one.id}`;
const BUDGET = `/console/submissions/${one.id}/budget`;
const PAYMENTS = `/console/submissions/${one.id}/payments`;
const COUNTRIES = `/console/submissions/${one.id}/countries`;

const budget = {
  currency: 'GBP',
  lines: [
    {
      id: uuid(901),
      category: 'Staff',
      year: 2027,
      quarter: 1,
      plannedMinor: 500_000,
      contractedMinor: 450_000,
      actualMinor: 400_000,
    },
    {
      id: uuid(902),
      category: 'Equipment',
      year: 2027,
      quarter: null,
      plannedMinor: 120_000,
      contractedMinor: null,
      actualMinor: null,
    },
  ],
  totals: {
    plannedMinor: 620_000,
    contractedMinor: 450_000,
    actualMinor: 400_000,
    underspendMinor: 50_000,
  },
};

const schedule = {
  currency: 'GBP',
  awardMinor: 1_000_000,
  paymentsOn: false,
  payments: [
    {
      id: uuid(911),
      dueOn: '2027-04-15',
      amountMinor: 600_000,
      basis: 'liability',
      condition: '',
      paidOn: '2027-04-14',
      sent: null,
    },
    {
      id: uuid(912),
      dueOn: '2027-10-15',
      amountMinor: 400_000,
      basis: 'contingent',
      condition: 'Progress report accepted',
      paidOn: null,
      sent: null,
    },
  ],
  totals: { scheduledMinor: 1_000_000, paidMinor: 600_000, unscheduledMinor: 0 },
};

const reads = (more: Record<string, unknown> = {}) =>
  stubApi({
    ...manager(),
    [api.programmes]: ok(programmes),
    [api.stages]: ok({ stages }),
    [api.one(one.id)]: ok(one),
    [api.files(one.id)]: ok({ attachments: [] }),
    [api.assignments(one.id)]: ok({ assignments: [] }),
    [api.list()]: ok(page([summary(1)])),
    [`GET ${BUDGET}`]: ok(budget),
    [`GET ${PAYMENTS}`]: ok(schedule),
    [`GET ${COUNTRIES}`]: ok({ work: ['KE'], benefit: ['KE', 'UG'] }),
    ...more,
  });

async function openTab() {
  const user = userEvent.setup();
  openConsole(PATH);
  await screen.findByRole('tabpanel', { name: 'Application' });
  await user.click(screen.getByRole('tab', { name: 'Budget, countries and payments' }));
  return {
    user,
    panel: within(screen.getByRole('tabpanel', { name: 'Budget, countries and payments' })),
  };
}

const rowsOf = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent);

describe('a submission’s budget and payments', () => {
  it('shows the budget by category and period, and the payments against the award', async () => {
    reads();
    const { panel } = await openTab();

    const lines = await panel.findByRole('table', { name: 'Budget lines' });
    expect(rowsOf(lines)).toEqual(['StaffQ1 2027£5,000£4,500£4,000', 'Equipment2027£1,200––']);
    expect(panel.getByRole('group', { name: 'Budget totals' }).textContent).toContain(
      'Underspend£500',
    );
    const payments = await panel.findByRole('table', { name: 'Payments' });
    expect(rowsOf(payments)).toEqual([
      '15 April 2027£6,000Liability14 April 2027',
      '15 October 2027£4,000ContingentProgress report acceptedNot yet',
    ]);
  });

  it('saves a changed budget, in pence, with a line added', async () => {
    const sent = reads({
      [`PUT ${BUDGET}`]: (body: unknown) =>
        ok({
          ...budget,
          lines: (body as { lines: object[] }).lines.map((line, index) => ({
            ...line,
            id: uuid(950 + index),
          })),
        }),
    });
    const { user, panel } = await openTab();
    await user.click(await panel.findByRole('button', { name: 'Change the budget' }));
    await user.click(panel.getByRole('button', { name: 'Add a line' }));
    await user.type(panel.getByRole('textbox', { name: /^Category\s*3$/ }), 'Volunteers');
    const planned = panel.getAllByRole('textbox', { name: /^Planned/ }).at(-1);
    if (planned === undefined) throw new Error('No planned amount box.');
    await user.type(planned, '250.50');

    await user.click(panel.getByRole('button', { name: 'Save budget' }));

    expect(await panel.findByText('Budget saved.')).toBeTruthy();
    const body = sent.find(({ key }) => key === `PUT ${BUDGET}`)?.body as {
      lines: object[];
    };
    expect(body.lines.at(-1)).toEqual({
      category: 'Volunteers',
      year: 2027,
      quarter: null,
      plannedMinor: 25_050,
      contractedMinor: null,
      actualMinor: null,
    });
  });

  it('asks for a condition on a contingent payment before saving', async () => {
    const sent = reads();
    const { user, panel } = await openTab();
    await user.click(await panel.findByRole('button', { name: 'Change the payments' }));
    await user.clear(panel.getByRole('textbox', { name: /^What it depends on/ }));

    await user.click(panel.getByRole('button', { name: 'Save payments' }));

    const summaryBox = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(summaryBox.textContent).toContain('Say what this payment depends on');
    expect(sent.map(({ key }) => key)).not.toContain(`PUT ${PAYMENTS}`);
  });

  it('sends a payment to Payments where it is switched on, and keeps its id on a save', async () => {
    const [paid, due] = schedule.payments;
    const sentTo = { ...due, sent: { status: 'waiting', at: '2027-10-01T09:00:00.000Z' } };
    const sent = reads({
      [`GET ${PAYMENTS}`]: ok({ ...schedule, paymentsOn: true }),
      [`POST ${PAYMENTS}/${uuid(912)}/send`]: ok({
        ...schedule,
        paymentsOn: true,
        payments: [paid, sentTo],
      }),
      [`PUT ${PAYMENTS}`]: ok({ ...schedule, paymentsOn: true, payments: [paid, sentTo] }),
    });
    const { user, panel } = await openTab();
    const table = await panel.findByRole('table', { name: 'Payments' });
    // Only the payment not yet made can be sent.
    expect(within(table).getAllByRole('button')).toHaveLength(1);
    await user.click(
      within(table).getByRole('button', {
        name: 'Send to Payments: the payment due 15 October 2027',
      }),
    );

    // A contingent payment asks about its condition first.
    expect(panel.getByText(/This payment depends on: Progress report accepted/)).toBeDefined();
    expect(sent.map(({ key }) => key)).not.toContain(`POST ${PAYMENTS}/${uuid(912)}/send`);
    await user.click(panel.getByRole('button', { name: /^Condition met, send/ }));

    await panel.findByText('Sent to Payments.');
    expect(rowsOf(panel.getByRole('table', { name: 'Payments' }))[1]).toContain(
      'Not yetWaiting to be paid',
    );
    expect(
      panel.getByRole('button', { name: 'Take back: the payment due 15 October 2027' }),
    ).toBeDefined();

    await user.click(panel.getByRole('button', { name: 'Change the payments' }));
    expect(panel.getByText(/This payment is with Payments/)).toBeDefined();
    await user.click(panel.getByRole('button', { name: 'Save payments' }));
    await panel.findByText('Payments saved.');
    const saved = sent.find(({ key }) => key === `PUT ${PAYMENTS}`);
    expect((saved?.body as { payments: { id: string }[] }).payments.map(({ id }) => id)).toEqual([
      uuid(911),
      uuid(912),
    ]);
  });

  it('says there is no award yet, and offers no payments to schedule', async () => {
    reads({
      [`GET ${PAYMENTS}`]: ok({
        ...schedule,
        awardMinor: null,
        payments: [],
        totals: { scheduledMinor: 0, paidMinor: 0, unscheduledMinor: null },
      }),
    });
    const { panel } = await openTab();

    expect(await panel.findByRole('heading', { name: 'No award yet' })).toBeTruthy();
    expect(panel.queryByRole('button', { name: 'Schedule payments' })).toBeNull();
  });

  it('shows the countries of work and benefit, and saves a country added', async () => {
    const sent = reads({
      [`PUT ${COUNTRIES}`]: (body: unknown) => ok(body),
    });
    const { user, panel } = await openTab();

    const countries = within(await panel.findByRole('region', { name: 'Countries' }));
    expect(await countries.findAllByText('Kenya')).toHaveLength(2);
    expect(countries.getByText('Uganda')).toBeTruthy();

    await user.click(countries.getByRole('button', { name: 'Change countries' }));
    await user.selectOptions(
      countries.getByRole('combobox', { name: 'Add a country to who benefits' }),
      'TZ',
    );
    await user.click(countries.getByRole('button', { name: joined('Add', 'to who benefits') }));
    await user.click(countries.getByRole('button', { name: 'Save countries' }));

    expect(await countries.findByText('Countries saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${COUNTRIES}`)?.body).toEqual({
      work: ['KE'],
      benefit: ['KE', 'UG', 'TZ'],
    });
  });

  it('saves a country that was chosen but not yet added', async () => {
    const sent = reads({
      [`PUT ${COUNTRIES}`]: (body: unknown) => ok(body),
    });
    const { user, panel } = await openTab();

    const countries = within(await panel.findByRole('region', { name: 'Countries' }));
    await user.click(await countries.findByRole('button', { name: 'Change countries' }));
    await user.selectOptions(
      countries.getByRole('combobox', { name: 'Add a country to where the work happens' }),
      'TZ',
    );
    await user.click(countries.getByRole('button', { name: 'Save countries' }));

    expect(await countries.findByText('Countries saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${COUNTRIES}`)?.body).toEqual({
      work: ['KE', 'TZ'],
      benefit: ['KE', 'UG'],
    });
  });
});
