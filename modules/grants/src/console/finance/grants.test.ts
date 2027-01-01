// SPDX-License-Identifier: AGPL-3.0-or-later

import { projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { describe, expect, it } from 'vitest';

import type {
  Award,
  Budget,
  Payment,
  PaymentSchedule,
  Report,
  Submission,
  Terms,
} from '../../contracts/index.ts';
import { budgetByCategory, paymentWords, reportWords, statusOf, stepsFor } from './grants.ts';
import type { Grant } from './grants.ts';

const TODAY = '2027-05-10';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const award = (change: Partial<Award> = {}): Award => ({
  currency: 'GBP',
  awardMinor: 1_000_000,
  decidedMinor: 1_000_000,
  financeReference: null,
  standardTerms: '',
  repaidMinor: 0,
  writtenBackMinor: 0,
  stillToPayMinor: 0,
  repayments: [],
  released: true,
  offerWithdrawn: false,
  paidMinor: 0,
  budgetUnderspendMinor: 0,
  agreement: {
    id: id(1),
    terms: 'Terms',
    state: 'accepted',
    offeredAt: '2027-03-01T09:00:00Z',
    acceptedAt: '2027-03-03T09:00:00Z',
    signaturesNeeded: 1,
    signatures: [],
    earlier: [],
    conditionsSigned: null,
    conditionsKept: true,
    earlierOffers: [],
  },
  signing: { maySign: 1, usual: 1, alone: false, who: [], invited: [] },
  conditions: [],
  reports: [],
  variations: [],
  closeout: null,
  closeBlockers: ['reports_open'],
  visitFollowUps: 0,
  ...change,
});

const payment = (n: number, change: Partial<Payment> = {}): Payment => ({
  id: id(100 + n),
  dueOn: '2027-06-01',
  amountMinor: 500_000,
  basis: 'liability',
  condition: '',
  paidOn: null,
  sent: null,
  held: null,
  ...change,
});

const schedule = (payments: Payment[], paymentsOn = true): PaymentSchedule => ({
  currency: 'GBP',
  awardMinor: 1_000_000,
  paymentsOn,
  changes: 'by_variation',
  unsignedBy: null,
  payments,
  totals: { scheduledMinor: 1_000_000, paidMinor: 0, unscheduledMinor: 0 },
});

const report = (n: number, change: Partial<Report> = {}): Report => ({
  id: id(200 + n),
  title: `Report ${String(n)}`,
  dueOn: '2027-09-30',
  state: 'due',
  step: 'upcoming',
  submittedAt: null,
  opensOn: '2027-09-16',
  writable: false,
  returnNotes: [],
  covers: null,
  daysLate: 0,
  reminders: 0,
  remindedAt: null,
  body: null,
  definition: null,
  answers: projectedAnswersSchemas.staff.parse({}),
  reviewedAt: null,
  ...change,
});

const budget: Budget = {
  currency: 'GBP',
  lines: [
    {
      id: id(301),
      category: 'Staff',
      year: 2027,
      quarter: 1,
      plannedMinor: 400_000,
      contractedMinor: 350_000,
      actualMinor: 300_000,
    },
    {
      id: id(302),
      category: 'Staff',
      year: 2027,
      quarter: 2,
      plannedMinor: 400_000,
      contractedMinor: null,
      actualMinor: null,
    },
    {
      id: id(303),
      category: 'Equipment',
      year: 2027,
      quarter: null,
      plannedMinor: 200_000,
      contractedMinor: null,
      actualMinor: null,
    },
  ],
  totals: {
    plannedMinor: 1_000_000,
    contractedMinor: 350_000,
    actualMinor: 300_000,
    underspendMinor: 50_000,
  },
};

const never = { original: null, agreed: null, actual: null };

const terms: Terms = {
  currency: 'GBP',
  fixed: null,
  dates: {
    heldBy: 'grant',
    startsOn: never,
    endsOn: never,
    change: 'directly',
    mayEnterOriginal: false,
  },
  award: { originalMinor: 1_000_000, agreedMinor: 1_000_000, actualMinor: 0 },
  payments: { originalKnown: false, rows: [] },
  reports: [],
  budget: { originalKnown: false, rows: [] },
  updatedAt: null,
};

const grant = (change: Partial<Grant> = {}): Grant => ({
  submission: { id: id(9) } as Submission,
  award: award(),
  schedule: schedule([payment(1, { paidOn: '2027-03-10' }), payment(2)]),
  budget,
  reports: [],
  terms,
  ...change,
});

const titles = (g: Grant) => stepsFor(g, TODAY).map((step) => step.title);

describe('a grant that is over (#1129, #1132)', () => {
  const over = (change: Partial<Award>, payments: Payment[]) =>
    grant({ award: award(change), schedule: schedule(payments) });
  const sent = { status: 'waiting', at: '2027-04-01T09:00:00Z', cameBackOn: '2027-05-02' } as const;
  const closeout = {
    closedAt: '2027-04-20T09:00:00Z',
    awardMinor: 1_000_000,
    paidMinor: 1_000_000,
    releasedMinor: 0,
    underspendMinor: 0,
    note: '',
  };

  it('asks for what Payments still has to pay, and nothing else', () => {
    const closed = over({ closeout }, [payment(1, { sent }), payment(2)]);
    expect(stepsFor(closed, TODAY).map((step) => step.title)).toEqual([
      'A payment came back from the bank',
    ]);
    expect(stepsFor(over({ closeout }, [payment(2)]), TODAY)).toEqual([]);
  });

  it('says that the offer was withdrawn, and asks for nothing', () => {
    const withdrawn = over({ offerWithdrawn: true }, [payment(1, { held: 'withdrawn' })]);
    expect(statusOf(withdrawn)).toBe('withdrawn');
    expect(stepsFor(withdrawn, TODAY)).toEqual([]);
  });
});

describe('what needs doing on a grant', () => {
  it('says a grant is past its end date while something still stops it closing', () => {
    const ended = {
      ...terms,
      dates: { ...terms.dates, endsOn: { original: null, agreed: '2027-05-01', actual: null } },
    };
    const TITLE = 'The grant is past its end date';
    expect(titles(grant({ terms: ended }))).toContain(TITLE);
    expect(titles(grant())).not.toContain(TITLE);
    // All paid and nothing left: it only needs closing.
    const paid = schedule([payment(1, { paidOn: '2027-03-10' })]);
    expect(
      titles(grant({ award: award({ closeBlockers: [] }), terms: ended, schedule: paid })),
    ).toEqual(['Ready to close']);
  });

  it('puts a late report first, then the report to review and the payment due soon', () => {
    const g = grant({
      reports: [
        report(1, { state: 'submitted', dueOn: '2027-04-30' }),
        report(2, { dueOn: '2027-04-20', reminders: 1 }),
      ],
      schedule: schedule([payment(1, { dueOn: '2027-05-15' })]),
    });
    expect(titles(g)).toEqual([
      '“Report 2” is 20 days late',
      'Review the progress report “Report 1”',
      'Send the next payment to Payments',
    ]);
    expect(stepsFor(g, TODAY)[0]?.detail).toBe('It was due on 20 April 2027. 1 reminder sent.');
    const back = grant({ reports: [report(1, { state: 'returned', dueOn: '2027-04-20' })] });
    expect(stepsFor(back, TODAY)[0]?.detail).toBe(
      'You sent it back, and it has not come in again. It was due on 20 April 2027. No reminder has been sent.',
    );
  });

  it('asks for the decision to be sent, then for an agreement, before any payment', () => {
    expect(titles(grant({ award: award({ released: false, agreement: null }) }))).toEqual([
      'Send the decision to the applicant',
    ]);
    expect(titles(grant({ award: award({ agreement: null }) }))).toContain(
      'Write the grant agreement',
    );
    const offered = award({
      agreement: {
        id: id(1),
        terms: 'T',
        state: 'offered',
        offeredAt: '2027-05-03T10:00:00Z',
        acceptedAt: null,
        signaturesNeeded: 1,
        signatures: [],
        earlier: [],
        conditionsSigned: null,
        conditionsKept: true,
        earlierOffers: [],
      },
    });
    expect(stepsFor(grant({ award: offered }), TODAY)[0]).toMatchObject({
      title: 'Waiting for the grantee to accept the agreement',
      detail: 'Offered 7 days ago.',
    });
  });

  it('names conditions holding the next payment, and leaves a payment far off alone', () => {
    const held = grant({
      award: award({
        conditions: [
          {
            id: id(5),
            title: 'Safeguarding policy',
            paymentId: null,
            reportId: null,
            state: 'open',
            decidedAt: null,
          },
        ],
      }),
      schedule: schedule([payment(1, { dueOn: '2027-05-20', held: 'conditions' })]),
    });
    expect(stepsFor(held, TODAY)[0]).toMatchObject({
      title: 'Check the conditions on the next payment',
      detail: '£5,000 is due in 10 days, and 1 condition is not met yet.',
    });
    expect(titles(grant({ schedule: schedule([payment(1, { dueOn: '2027-09-01' })]) }))).toEqual(
      [],
    );
  });

  it('asks for the payments to be set out on a new award, and does not call it ready to close', () => {
    const fresh = grant({
      award: award({ closeBlockers: [], stillToPayMinor: 700_050, agreement: null }),
      schedule: schedule([]),
    });
    expect(stepsFor(fresh, TODAY)).toMatchObject([
      { title: 'Write the grant agreement' },
      {
        tone: 'info',
        title: 'Set out the payments',
        detail: '£7,000.50 is still to pay and no payment is scheduled.',
        place: 'finance',
        action: 'Add a payment',
      },
    ]);
    // An award with nothing left to pay and nothing scheduled, such as one written back in full.
    const nothing = grant({ award: award({ closeBlockers: [] }), schedule: schedule([]) });
    expect(titles(nothing)).toEqual(['Ready to close']);
    // Not before the applicant has been told.
    const untold = grant({
      award: award({ closeBlockers: [], stillToPayMinor: 700_050, released: false }),
      schedule: schedule([]),
    });
    expect(titles(untold)).toEqual(['Send the decision to the applicant']);
  });

  it('offers to close once nothing stands in the way, and asks nothing of a closed grant', () => {
    const done = grant({
      award: award({ closeBlockers: [] }),
      schedule: schedule([payment(1, { paidOn: '2027-03-10' })]),
    });
    expect(titles(done)).toEqual(['Ready to close']);
    expect(stepsFor(done, TODAY)[0]?.detail).toBe(
      'Every payment is made and every report accepted.',
    );
    // What was never scheduled is said, since closing gives it up.
    const short = grant({
      award: award({ closeBlockers: [], stillToPayMinor: 250_000 }),
      schedule: schedule([payment(1, { paidOn: '2027-03-10' })]),
    });
    expect(stepsFor(short, TODAY)).toMatchObject([
      {
        title: 'Ready to close',
        detail:
          'Every scheduled payment is made and every report accepted. £2,500 of the award was never scheduled.',
      },
    ]);
    const closed = award({
      closeout: {
        closedAt: '2027-05-01T10:00:00Z',
        awardMinor: 1,
        paidMinor: 1,
        releasedMinor: 0,
        underspendMinor: 0,
        note: '',
      },
    });
    expect(stepsFor(grant({ award: closed }), TODAY)).toEqual([]);
    expect(statusOf({ award: closed })).toBe('closed');
  });
});

describe('words on the grant page', () => {
  it('says where each payment stands', () => {
    expect(paymentWords(payment(1, { paidOn: '2027-04-02' }), TODAY)).toEqual({
      text: 'Paid',
      tone: 'success',
      on: '2 April 2027',
    });
    expect(
      paymentWords(
        payment(1, { sent: { status: 'in_run', at: '2027-05-01T09:00:00Z', cameBackOn: null } }),
        TODAY,
      ).text,
    ).toBe('With Payments');
    // The bank sent it back, and Payments pays it again (#285).
    expect(
      paymentWords(
        payment(1, {
          sent: { status: 'waiting', at: '2027-05-01T09:00:00Z', cameBackOn: '2027-05-09' },
        }),
        TODAY,
      ),
    ).toEqual({ text: 'Came back, paying again', tone: 'warning', on: '9 May 2027' });
    expect(paymentWords(payment(1, { dueOn: '2027-05-01' }), TODAY)).toEqual({
      text: 'Late',
      tone: 'danger',
    });
    expect(paymentWords(payment(1, { held: 'release' }), TODAY).text).toBe('Waits for the release');
    expect(paymentWords(payment(1, { held: 'agreement' }), TODAY).text).toBe(
      'Waits for the agreement',
    );
  });

  it('says how late a report is, or that it waits for review', () => {
    expect(reportWords(report(1, { dueOn: '2027-05-09' }), TODAY).text).toBe('1 day late');
    expect(reportWords(report(1, { state: 'submitted' }), TODAY).text).toBe('To review');
    expect(reportWords(report(1), TODAY).text).toBe('Not due yet');
  });

  it('adds the budget up by category, counting contracted amounts where there are some', () => {
    expect(budgetByCategory(budget)).toEqual([
      { category: 'Staff', committedMinor: 750_000, spentMinor: 300_000, reported: true },
      { category: 'Equipment', committedMinor: 200_000, spentMinor: 0, reported: false },
    ]);
  });
});
