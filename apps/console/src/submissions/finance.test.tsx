// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import { joined } from '../testing/names.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, detail, manager, ok, page, programmes, stages, summary, uuid } from './fixtures.ts';

setUpConsoleTests();

const one = detail();
const PATH = `/northfield/submissions/${one.id}`;
const BUDGET = `/console/submissions/${one.id}/budget`;
const PAYMENTS = `/console/submissions/${one.id}/payments`;
const COUNTRIES = `/console/submissions/${one.id}/countries`;
const AWARD = `/console/submissions/${one.id}`;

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
  changes: 'directly',
  payments: [
    {
      id: uuid(911),
      dueOn: '2027-04-15',
      amountMinor: 600_000,
      basis: 'liability',
      condition: '',
      paidOn: '2027-04-14',
      sent: null,
      held: null,
    },
    {
      id: uuid(912),
      dueOn: '2027-10-15',
      amountMinor: 400_000,
      basis: 'contingent',
      condition: 'Progress report accepted',
      paidOn: null,
      sent: null,
      held: null,
    },
  ],
  totals: { scheduledMinor: 1_000_000, paidMinor: 600_000, unscheduledMinor: 0 },
};

const award = {
  currency: 'GBP',
  awardMinor: 1_000_000,
  decidedMinor: 1_000_000,
  financeReference: null,
  repaidMinor: 0,
  writtenBackMinor: 0,
  stillToPayMinor: 0,
  repayments: [],
  released: true,
  paidMinor: 600_000,
  budgetUnderspendMinor: 50_000,
  agreement: null,
  conditions: [],
  reports: [{ id: uuid(971), title: 'Year 1 report', dueOn: '2027-06-30', state: 'due' }],
  variations: [],
  closeout: null,
  closeBlockers: ['reports_open'],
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
    [`GET ${AWARD}/award`]: ok(award),
    [`GET ${COUNTRIES}`]: ok({ work: ['KE'], benefit: ['KE', 'UG'] }),
    [`GET ${AWARD}/spend-history`]: ok({
      currency: 'GBP',
      work: { startsOn: null, endsOn: null },
      reports: [],
    }),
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
  it('shows the spending the grantee reported over time, against the plan', async () => {
    const report = (periodEnd: string, actualMinor: number) => ({
      periodEnd,
      reportedAt: `${periodEnd}T15:00:00.000Z`,
      replacedFrom: null,
      actualMinor,
      committedMinor: 570_000,
      lines: [],
    });
    reads({
      [`GET ${AWARD}/spend-history`]: ok({
        currency: 'GBP',
        work: { startsOn: '2027-02-01', endsOn: '2027-06-30' },
        reports: [
          report('2027-03-31', 150_000),
          { ...report('2027-06-30', 400_000), replacedFrom: '2027-06-30T09:00:00.000Z' },
        ],
      }),
    });
    const { panel } = await openTab();
    expect(
      await panel.findByRole('figure', { name: 'Spent so far, against the plan' }),
    ).toBeTruthy();
    // The plan runs over the days the work does, as the grant's rating has it, not the whole year.
    const planned = within(panel.getByRole('list', { name: 'Planned' })).getAllByRole('listitem');
    expect(planned.map((item) => /^[^:]+/.exec(item.textContent)?.[0])).toEqual([
      '1 Feb 2027',
      '31 Mar 2027',
      '30 Jun 2027',
    ]);
    const table = panel.getByRole('table', { name: 'Spending reports, latest first' });
    expect(rowsOf(table)).toEqual([
      // It took the place of another for the same date, and says so (#1079).
      '30 Jun 2027£4,00070%+£2,50030 Jun 2027Replaces a report for the same date, first sent 30 Jun 2027',
      '31 Mar 2027£1,50026%–31 Mar 2027',
    ]);
  });

  it('says so when the grantee has reported no spending yet', async () => {
    reads();
    const { panel } = await openTab();
    expect(await panel.findByText(/^The grantee has not reported any spending yet/)).toBeTruthy();
  });

  it('shows the budget by category and period, and the payments against the award', async () => {
    reads();
    const { panel } = await openTab();

    const lines = await panel.findByRole('table', { name: 'Budget lines' });
    expect(rowsOf(lines)).toEqual(['StaffQ1 2027£5,000£4,500£4,000', 'Equipment2027£1,200––']);
    expect(panel.getByRole('group', { name: 'Budget totals' }).textContent).toContain(
      'Underspend£500',
    );
    const payments = await panel.findByRole('table', {
      name: 'Payments, one row for each payment',
    });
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

  it('asks before a payment goes with no agreement, where several people usually sign (#802)', async () => {
    const [paid, due] = schedule.payments;
    const owed = { ...due, basis: 'liability', condition: '' };
    const waiting = { ...schedule, paymentsOn: true, unsignedBy: 2, payments: [paid, owed] };
    const sentTo = { ...owed, sent: { status: 'waiting', at: '2027-10-01T09:00:00.000Z' } };
    const send = `POST ${PAYMENTS}/${uuid(912)}/send?withoutAgreement=yes`;
    const sent = reads({
      [`GET ${PAYMENTS}`]: ok(waiting),
      [send]: ok({ ...waiting, payments: [paid, sentTo] }),
    });
    const { user, panel } = await openTab();
    await user.click(await panel.findByRole('button', { name: /^Send to Payments/ }));

    expect(panel.getByText(/You usually ask 2 people to sign one\.$/)).toBeDefined();
    expect(panel.queryByText(/This payment depends on/)).toBeNull();
    expect(sent.map(({ key }) => key)).not.toContain(send);
    await user.click(
      panel.getByRole('button', {
        name: 'Send without an agreement: the payment due 15 October 2027',
      }),
    );
    await panel.findByText('Sent to Payments.');
    expect(sent.map(({ key }) => key)).toContain(send);
  });

  it('asks for no paid date while Payments is on, but for money paid before it (#1073)', async () => {
    const [paid, due] = schedule.payments;
    reads({
      [`GET ${PAYMENTS}`]: ok({
        ...schedule,
        paymentsOn: true,
        paymentsSince: '2026-01-05',
        payments: [paid, due],
      }),
    });
    const { user, panel } = await openTab();
    await user.click(await panel.findByRole('button', { name: 'Change the payments' }));
    // Only the one that has a date already keeps its box.
    expect(panel.getAllByLabelText(/^Paid on/)).toHaveLength(1);
    expect(panel.getByText(/^Only for money paid before 5 January 2026/)).toBeDefined();
  });

  it('sends nothing while the payments come to more than the award (#1072)', async () => {
    const [paid, due] = schedule.payments;
    const owed = { ...due, basis: 'liability', condition: '' };
    reads({
      [`GET ${PAYMENTS}`]: ok({
        ...schedule,
        paymentsOn: true,
        payments: [paid, owed],
        totals: { ...schedule.totals, unscheduledMinor: -700_000 },
      }),
    });
    const { panel } = await openTab();
    expect(await panel.findByText('These payments add up to more than the award')).toBeDefined();
    expect(panel.queryByRole('button', { name: /^Send to Payments/ })).toBeNull();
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
    const table = await panel.findByRole('table', { name: 'Payments, one row for each payment' });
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
    expect(
      rowsOf(panel.getByRole('table', { name: 'Payments, one row for each payment' }))[1],
    ).toContain('Not yetWaiting to be paid');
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
      [`GET ${AWARD}/award`]: ok({ ...award, awardMinor: null, decidedMinor: null }),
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

describe('an award after it is made', () => {
  it('writes an agreement and offers it to the grantee', async () => {
    const draft = {
      id: uuid(960),
      terms: 'Spend the grant on the project.',
      state: 'draft',
      offeredAt: null,
      acceptedAt: null,
    };
    const sent = reads({
      [`PUT ${AWARD}/agreement`]: ok({ ...award, agreement: draft }),
      [`POST ${AWARD}/agreement/offer`]: ok({
        ...award,
        agreement: { ...draft, state: 'offered', offeredAt: '2027-01-04T10:00:00.000Z' },
      }),
    });
    const { user, panel } = await openTab();

    const region = within(await panel.findByRole('region', { name: 'Grant agreement' }));
    await user.click(region.getByRole('button', { name: 'Write the agreement' }));
    await user.type(
      region.getByRole('textbox', { name: /Terms/ }),
      'Spend the grant on the project.',
    );
    await user.click(region.getByRole('button', { name: 'Save the terms' }));
    await user.click(await region.findByRole('button', { name: 'Offer to the grantee' }));

    expect(await region.findByText('Offered on 4 January 2027')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${AWARD}/agreement`)?.body).toEqual({
      terms: 'Spend the grant on the project.',
      signaturesNeeded: 1,
    });
  });

  it('starts an agreement from the programme’s standard terms, beside what the award says', async () => {
    const terms = 'Spend the grant on what you applied for.';
    const sent = reads({
      [`GET ${AWARD}/award`]: ok({ ...award, standardTerms: terms }),
      [`PUT ${AWARD}/agreement`]: ok({
        ...award,
        agreement: { id: uuid(964), terms, state: 'draft', offeredAt: null, acceptedAt: null },
      }),
    });
    const { user, panel } = await openTab();
    const region = within(await panel.findByRole('region', { name: 'Grant agreement' }));
    await user.click(region.getByRole('button', { name: 'Write the agreement' }));

    const box = region.getByRole('textbox', { name: /Terms/ });
    expect((box as HTMLTextAreaElement).value).toBe(terms);
    expect(region.getByText(/^These are the programme’s standard terms/)).toBeTruthy();
    expect(region.getByText('£10,000')).toBeTruthy();
    expect(region.getByText('Year 1 report, 30 June 2027')).toBeTruthy();

    await user.type(box, ' Thank you.');
    await user.click(region.getByRole('button', { name: 'Save the terms' }));
    expect(sent.find(({ key }) => key === `PUT ${AWARD}/agreement`)?.body).toEqual({
      terms: `${terms} Thank you.`,
      signaturesNeeded: 1,
    });
  });

  it('asks for two signatures, and shows who has signed and who must sign again', async () => {
    const draft = {
      id: uuid(961),
      terms: 'Spend the grant on the project.',
      state: 'draft',
      offeredAt: null,
      acceptedAt: null,
      signaturesNeeded: 2,
      signatures: [],
    };
    const signature = (part: number, name: string, counts: boolean) => ({
      id: uuid(part),
      name,
      role: 'Trustee',
      signedAt: '2027-01-05T10:00:00.000Z',
      counts,
      fingerprint: 'cd'.repeat(32),
    });
    const signing = {
      maySign: 1,
      usual: 1,
      alone: false,
      who: [
        { name: 'Asha Rowe', signed: true, elsewhere: ['Hill Farm', 'Westmere Trust'] },
        { name: 'Tom Vale', signed: false, elsewhere: [] },
      ],
      invited: ['lee@example.org'],
    };
    const sent = reads({
      [`PUT ${AWARD}/agreement`]: ok({ ...award, signing, agreement: draft }),
      [`POST ${AWARD}/agreement/offer`]: ok({
        ...award,
        signing,
        agreement: {
          ...draft,
          state: 'offered',
          offeredAt: '2027-01-04T10:00:00.000Z',
          signatures: [signature(962, 'Asha Rowe', true), signature(963, 'Tom Vale', false)],
          earlier: [signature(964, 'Asha Rowe', false)],
          earlierOffers: [
            {
              offer: 1,
              terms: 'Synthetic: the terms before.',
              signaturesNeeded: 2,
              offeredAt: '2027-01-03T10:00:00.000Z',
              signatures: [signature(964, 'Asha Rowe', false)],
            },
          ],
          conditionsSigned: [
            {
              title: 'Safeguarding policy seen',
              payment: { number: 2, dueOn: '2027-05-01', amountMinor: 400_000 },
              report: null,
            },
          ],
        },
      }),
    });
    const { user, panel } = await openTab();
    const region = within(await panel.findByRole('region', { name: 'Grant agreement' }));
    await user.click(region.getByRole('button', { name: 'Write the agreement' }));
    await user.type(
      region.getByRole('textbox', { name: /Terms/ }),
      'Spend the grant on the project.',
    );
    const box = region.getByRole('textbox', { name: 'How many people sign it' });
    await user.clear(box);
    await user.type(box, 'two');
    await user.click(region.getByRole('button', { name: 'Save the terms' }));
    expect(
      await region.findByRole('link', { name: 'Enter how many people must sign, from 1 to 10.' }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === `PUT ${AWARD}/agreement`)).toBe(false);
    await user.clear(box);
    await user.type(box, '2');
    await user.click(region.getByRole('button', { name: 'Save the terms' }));

    expect(
      await region.findByText("2 people at the grantee's organisation will sign it."),
    ).toBeTruthy();
    expect(region.getByText(/Only 1 person on this application can sign/)).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${AWARD}/agreement`)?.body).toEqual({
      terms: 'Spend the grant on the project.',
      signaturesNeeded: 2,
    });
    await user.click(region.getByRole('button', { name: 'Offer to the grantee' }));
    expect(await region.findByText('1 of 2 signatures given.')).toBeTruthy();
    // What was offered first can still be read, with who signed it (#1075).
    await user.click(region.getByText('Terms offered 3 January 2027 at 10am, then taken back'));
    expect(region.getByText('Synthetic: the terms before.')).toBeTruthy();
    expect(region.getByRole('list', { name: 'Who signed these terms' })).toBeTruthy();
    const list = within(region.getByRole('list', { name: 'Signatures' }));
    expect(list.getByText('Asha Rowe, Trustee, signed 5 January 2027 at 10am')).toBeTruthy();
    expect(list.getAllByText('Needs to sign again')).toHaveLength(1);
    const still = within(region.getByRole('list', { name: 'Who can still sign' }));
    expect(still.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Tom Vale',
      'lee@example.org, once they accept their invitation',
    ]);
    expect(
      region.getByText('Asha Rowe also applies to you for Hill Farm and Westmere Trust.'),
    ).toBeTruthy();
    expect(region.getByRole('list', { name: 'Earlier signatures' })).toBeTruthy();
    expect(region.getByText('cd'.repeat(32))).toBeTruthy();

    // Before either change is saved, the page says that it ends a signature (#803).
    const conditions = within(panel.getByRole('region', { name: 'Conditions' }));
    await user.click(conditions.getByRole('button', { name: 'Add conditions' }));
    expect(conditions.getByText('1 person has signed the agreement')).toBeTruthy();
    const payments = within(panel.getByRole('region', { name: 'Payments' }));
    await user.click(payments.getByRole('button', { name: 'Change the payments' }));
    expect(payments.getByText('1 person has signed the agreement')).toBeTruthy();
    expect(region.getByText('It held back payment 2, £4,000 due 1 May 2027.')).toBeTruthy();
  });

  it('reads the payments again once a condition holds one back (#803)', async () => {
    let held = false;
    const [first, ...rest] = schedule.payments;
    reads({
      [`GET ${PAYMENTS}`]: () =>
        ok(
          held ? { ...schedule, payments: [{ ...first, held: 'conditions' }, ...rest] } : schedule,
        ),
      [`PUT ${AWARD}/conditions`]: () => {
        held = true;
        return ok({ ...award, conditions: [] });
      },
    });
    const { user, panel } = await openTab();
    const payments = within(await panel.findByRole('region', { name: 'Payments' }));
    expect(payments.queryByText('Held until its conditions are met')).toBeNull();
    const region = within(await panel.findByRole('region', { name: 'Conditions' }));
    await user.click(region.getByRole('button', { name: 'Add conditions' }));
    await user.click(region.getByRole('button', { name: 'Save the conditions' }));
    expect(await payments.findByText('Held until its conditions are met')).toBeTruthy();
  });

  it('adds a condition on one payment and marks it met', async () => {
    const condition = {
      id: uuid(961),
      title: 'Bank details checked',
      paymentId: uuid(912),
      reportId: uuid(971),
      state: 'open',
      decidedAt: null,
    };
    const sent = reads({
      [`PUT ${AWARD}/conditions`]: ok({ ...award, conditions: [condition] }),
      [`POST ${AWARD}/conditions/${uuid(961)}/decide`]: ok({
        ...award,
        conditions: [{ ...condition, state: 'met', decidedAt: '2027-01-05T10:00:00.000Z' }],
      }),
    });
    const { user, panel } = await openTab();

    const region = within(await panel.findByRole('region', { name: 'Conditions' }));
    await user.click(region.getByRole('button', { name: 'Add conditions' }));
    await user.click(region.getByRole('button', { name: 'Add a condition' }));
    await user.type(
      region.getByRole('textbox', { name: /What must happen/ }),
      'Bank details checked',
    );
    await user.selectOptions(
      region.getByRole('combobox', { name: /Payment it holds back/ }),
      uuid(912),
    );
    await user.selectOptions(region.getByRole('combobox', { name: /Met when/ }), uuid(971));
    await user.click(region.getByRole('button', { name: 'Save the conditions' }));
    expect(sent.find(({ key }) => key === `PUT ${AWARD}/conditions`)?.body).toEqual({
      conditions: [{ title: 'Bank details checked', paymentId: uuid(912), reportId: uuid(971) }],
    });
    expect(await region.findByText('Accepting Year 1 report')).toBeTruthy();

    await user.click(await region.findByRole('button', { name: 'Mark met: Bank details checked' }));
    expect(await region.findByRole('status')).toHaveProperty(
      'textContent',
      'Condition marked met.',
    );
  });

  it('records money paid back, and voids one recorded in error', async () => {
    const repayment = {
      id: uuid(981),
      amountMinor: 25_000,
      receivedOn: '2027-05-02',
      reference: 'BACS 1',
      note: '',
      status: 'recorded',
      createdAt: '2027-05-03T10:00:00.000Z',
      voidedAt: null,
    };
    const sent = reads({
      [`POST ${AWARD}/repayments`]: ok({ ...award, repaidMinor: 25_000, repayments: [repayment] }),
      [`POST ${AWARD}/repayments/${uuid(981)}/void`]: ok({
        ...award,
        repayments: [{ ...repayment, status: 'voided', voidedAt: '2027-05-04T10:00:00.000Z' }],
      }),
    });
    const { user, panel } = await openTab();

    const region = within(await panel.findByRole('region', { name: 'Repayments' }));
    expect(region.getByText('Nothing has been paid back.')).toBeTruthy();
    await user.click(region.getByRole('button', { name: 'Record a repayment' }));
    await user.type(region.getByRole('textbox', { name: /Amount paid back/ }), '250');
    fireEvent.change(region.getByLabelText(/Date the money arrived/), {
      target: { value: '2027-05-02' },
    });
    await user.type(region.getByRole('textbox', { name: /Reference/ }), 'BACS 1');
    await user.click(region.getByRole('button', { name: 'Record the repayment' }));

    expect(
      await region.findByText('Repayment recorded. The grant figures now count it.'),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${AWARD}/repayments`)?.body).toEqual({
      amountMinor: 25_000,
      receivedOn: '2027-05-02',
      reference: 'BACS 1',
      note: '',
    });
    await user.click(region.getByRole('button', { name: /^Void/ }));
    expect(await region.findByText(/^Repayment of £250(\.00)? voided\.$/)).toBeTruthy();
    expect(region.getByText('Voided')).toBeTruthy();
  });

  it('says what is owed on the grant, and what a repayment paid off of it (#1221)', async () => {
    reads({
      [`GET ${AWARD}/award`]: ok({ ...award, owedMinor: 30_000 }),
      [`POST ${AWARD}/repayments`]: ok({ ...award, repaidMinor: 25_000, owedMinor: 5_000 }),
    });
    const { user, panel } = await openTab();
    const region = within(await panel.findByRole('region', { name: 'Repayments' }));
    await user.click(region.getByRole('button', { name: 'Record a repayment' }));
    expect(
      region.getByText(/^£300(\.00)? is recorded in Payments as owed on this grant\./),
    ).toBeTruthy();
    await user.type(region.getByRole('textbox', { name: /Amount paid back/ }), '250');
    fireEvent.change(region.getByLabelText(/Date the money arrived/), {
      target: { value: '2027-05-02' },
    });
    await user.click(region.getByRole('button', { name: 'Record the repayment' }));
    expect(
      await region.findByText(/^Repayment recorded\. It paid off £250(\.00)? of what was owed/),
    ).toBeTruthy();
  });

  it('says when a visit left something to do, before the award is closed (#1167)', async () => {
    reads({ [`GET ${AWARD}/award`]: ok({ ...award, closeBlockers: [], visitFollowUps: 1 }) });
    const { user, panel } = await openTab();

    expect(await panel.findByText('A follow-up from a visit has not been done')).toBeTruthy();
    await user.click(panel.getByRole('button', { name: 'Close the award' }));
    // Still there beside the form that closes it.
    expect(panel.getByRole('textbox', { name: /Note/ })).toBeTruthy();
    expect(panel.getByText('A follow-up from a visit has not been done')).toBeTruthy();
  });

  it('asks before a repayment like one recorded already is recorded again (#1166)', async () => {
    const said = 'A repayment with this amount, day and reference is recorded already.';
    const sent = reads({
      [`POST ${AWARD}/repayments`]: (body: unknown) =>
        (body as { another?: boolean }).another === true
          ? ok({ ...award, repaidMinor: 50_000 })
          : problem(409, said, [{ field: 'another', message: said }]),
    });
    const { user, panel } = await openTab();
    const region = within(await panel.findByRole('region', { name: 'Repayments' }));
    await user.click(region.getByRole('button', { name: 'Record a repayment' }));
    await user.type(region.getByRole('textbox', { name: /Amount paid back/ }), '250');
    fireEvent.change(region.getByLabelText(/Date the money arrived/), {
      target: { value: '2027-05-02' },
    });
    expect(region.queryByRole('checkbox')).toBeNull();
    await user.click(region.getByRole('button', { name: 'Record the repayment' }));
    await user.click(
      await region.findByRole('checkbox', {
        name: 'This is another repayment, so record it as well',
      }),
    );
    await user.click(region.getByRole('button', { name: 'Record the repayment' }));
    await region.findByText('Repayment recorded. The grant figures now count it.');
    expect(sent.filter(({ key }) => key === `POST ${AWARD}/repayments`).at(-1)?.body).toMatchObject(
      { another: true },
    );
  });

  it('tells the approver what a variation goes past, and of a paid date in it (#1074)', async () => {
    reads({
      [`GET ${AWARD}/award`]: ok({
        ...award,
        variations: [
          {
            id: uuid(964),
            kind: 'change',
            reason: 'The project grew.',
            awardBeforeMinor: 1_000_000,
            awardAfterMinor: 50_000_000,
            payments: [
              {
                dueOn: '2027-01-02',
                amountMinor: 49_150_000,
                basis: 'liability',
                condition: '',
                paidOn: '2026-12-31',
              },
            ],
            status: 'waiting',
            createdAt: '2027-01-07T10:00:00.000Z',
            mine: false,
            approval: {
              requestId: uuid(963),
              status: 'pending',
              approvals: 0,
              requiredApprovals: 1,
              canDecide: true,
              needsAuthority: false,
            },
            past: {
              maximumMinor: 1_500_000,
              budget: { budgetMinor: 12_000_000, awardedMinor: 50_500_000 },
              authority: true,
            },
          },
        ],
      }),
    });
    const { panel } = await openTab();
    expect(
      await panel.findByText('£491,500 due 2 January 2027, recorded as paid on 31 December 2026'),
    ).toBeDefined();
    expect(panel.getByText('The largest award in this round is £15,000.')).toBeDefined();
    expect(
      panel.getByText('The round’s awards would come to £505,000, and its budget is £120,000.'),
    ).toBeDefined();
    expect(panel.getByText(/^Your delegated authority does not let you approve/)).toBeDefined();
    // They may still turn it down.
    expect(panel.getByText(/^You cannot approve this\. Ask an administrator/)).toBeDefined();
    expect(panel.queryByRole('button', { name: 'Approve this variation' })).toBeNull();
    expect(panel.getByRole('button', { name: 'Reject this variation' })).toBeDefined();
  });

  it('asks for a variation once the agreement is accepted, and shows it waiting', async () => {
    const accepted = {
      id: uuid(960),
      terms: 'Spend the grant on the project.',
      state: 'accepted',
      offeredAt: '2027-01-04T10:00:00.000Z',
      acceptedAt: '2027-01-06T10:00:00.000Z',
    };
    const sent = reads({
      [`GET ${PAYMENTS}`]: ok({ ...schedule, changes: 'by_variation' }),
      [`GET ${AWARD}/award`]: ok({ ...award, agreement: accepted }),
      [`POST ${AWARD}/variations`]: ok({
        ...award,
        agreement: accepted,
        variations: [
          {
            id: uuid(962),
            kind: 'change',
            reason: 'The project grew.',
            awardBeforeMinor: 1_000_000,
            awardAfterMinor: 1_200_000,
            payments: [
              {
                id: uuid(911),
                dueOn: '2027-05-04',
                amountMinor: 1_200_000,
                basis: 'liability',
                condition: '',
                paidOn: null,
              },
            ],
            status: 'waiting',
            createdAt: '2027-01-07T10:00:00.000Z',
            mine: true,
            approval: {
              requestId: uuid(963),
              status: 'pending',
              approvals: 0,
              requiredApprovals: 1,
              canDecide: false,
              needsAuthority: false,
            },
          },
        ],
      }),
    });
    const { user, panel } = await openTab();

    expect(
      await panel.findByText(
        'The grantee has accepted the agreement, so the payments change only through a variation.',
      ),
    ).toBeTruthy();
    expect(panel.queryByRole('button', { name: 'Change the payments' })).toBeNull();
    const region = within(await panel.findByRole('region', { name: 'Variation' }));
    await user.click(region.getByRole('button', { name: 'Ask for a variation' }));
    await user.type(
      region.getByRole('textbox', { name: /Why the award is changing/ }),
      'The project grew.',
    );
    const amount = region.getByRole('textbox', { name: /The award after the change/ });
    await user.clear(amount);
    await user.type(amount, '12000');
    await user.click(region.getByRole('button', { name: 'Ask for approval' }));

    expect(await region.findByText('Someone else approves it: you asked for it.')).toBeTruthy();
    // Whoever approves it reads each payment as it would be, not only how many.
    expect(region.getByText('£12,000 due 4 May 2027')).toBeTruthy();
    const body = sent.find(({ key }) => key === `POST ${AWARD}/variations`)?.body as {
      reason: string;
      awardMinor: number;
      payments: { id?: string }[];
    };
    expect(body.reason).toBe('The project grew.');
    expect(body).toMatchObject({ kind: 'change' });
    expect(body.awardMinor).toBe(1_200_000);
    expect(body.payments.map((payment) => payment.id)).toEqual([uuid(911), uuid(912)]);
  });
});
