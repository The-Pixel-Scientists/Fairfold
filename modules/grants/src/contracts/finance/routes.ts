// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A submitted application's project budget and payment schedule, and the
// funder's commitment schedule built from every schedule (v0.3.0). Staff who
// can view applications read them; staff who record decisions change them.
//
// - A budget is lines of a category in a year, or a quarter of it, each
//   with the amount planned and, later, the amounts contracted and spent.
//   A request replaces the whole budget, and records
//   `grants.application.budget_changed` with no amounts.
// - A payment schedule is instalments of the award, each due on a date and
//   either a liability, which the funder is bound to pay, or contingent on a
//   condition it states. Only an application with an accepted decision has
//   one, and it never adds up to more than the award. A request gives the
//   whole schedule and records `grants.application.payments_changed`. An
//   instalment sent with its id keeps it; one sent without is new; one left
//   out is removed.
// - With Payments switched on, staff with `grants.payments.request` send an
//   instalment to Payments to be paid, and may take it back until it is in
//   a payment run (ADR 0052). A sent instalment cannot be changed, and its
//   paid date is the date Payments recorded.
// - The commitment schedule adds up, month by month, the payments not yet
//   made: liabilities and contingent payments apart. A payment past due and
//   not made counts in the first month.
//
// - A round says whether its applicants give a project budget with their
//   application: not at all, if they wish, or always (migration 0192). The
//   applicant gives planned amounts only, while the application is a draft,
//   and reads them afterwards. Saving a draft's budget is not audited, as
//   saving its answers is not: it is the applicant's own unsubmitted work.
//   Once submitted, the lines are the budget staff see and may change.
//
// Amounts are in pence, in pounds as every award is.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  LANGUAGE,
  catalogueParams,
  currencySchema,
  restatedDay,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import {
  getApplicantCountries,
  getSubmissionCountries,
  setApplicantCountries,
  setSubmissionCountries,
} from '../countries/routes.ts';
import { MAX_AMOUNT_MINOR } from '../programme/inputs.ts';
import { budgetRequestSchema } from '../programme/lists.ts';
import { financeMessages, says, type FinanceMessage } from './messages.ts';
import { getProgrammeDashboard, getRoundDashboard } from './dashboards.ts';
import { getGrantProgress } from './progress.ts';
import { getApplicationsUnderWay } from './under-way.ts';
import { getGrantOverview, getGrantYears, getProgrammeFigures, listGrants } from './register.ts';

/** The most lines one budget holds, and the most payments one schedule holds. */
export const MAX_BUDGET_LINES = 200;
export const MAX_PAYMENTS = 60;

/** Whether a payment is one the funder is bound to make, with the words the console shows. */
export const paymentBases = {
  liability: 'Liability',
  contingent: 'Contingent',
} as const;

export type PaymentBasis = keyof typeof paymentBases;

export const paymentBasisSchema = z.enum(
  Object.keys(paymentBases) as [PaymentBasis, ...PaymentBasis[]],
);

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line of text up to `max` characters, trimmed, free of hidden characters. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(financeMessages.hiddenCharacters));

/** A whole number of pence from `min` up to the largest amount Fairfold holds. */
const pence = (min: number, below: FinanceMessage) =>
  z
    .int(says(financeMessages.amount))
    .refine((value) => value >= min, { ...says(below), abort: true })
    .refine((value) => value <= MAX_AMOUNT_MINOR, says(financeMessages.amountTooLarge));

const amount = pence(0, financeMessages.amount);

const year = z
  .int(says(financeMessages.year))
  .refine((value) => value >= 2000 && value <= 2100, says(financeMessages.year));

const budgetLineInputSchema = z.strictObject({
  category: text(60).refine((value) => value !== '', says(financeMessages.category)),
  year,
  quarter: z
    .int(says(financeMessages.quarter))
    .refine((value) => value >= 1 && value <= 4, says(financeMessages.quarter))
    .nullable(),
  plannedMinor: amount,
  contractedMinor: amount.nullable(),
  actualMinor: amount.nullable(),
});

/** A category appears once for each year or quarter, in any case. */
function linesOnce(
  lines: readonly { category: string; year: number; quarter: number | null }[],
  context: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  lines.forEach((budgetLine, index) => {
    const key = [
      budgetLine.category.toLocaleLowerCase(LANGUAGE),
      budgetLine.year,
      budgetLine.quarter ?? 0,
    ].join('|');
    if (seen.has(key)) {
      context.addIssue({
        code: 'custom',
        path: [index, 'category'],
        message: financeMessages.lineOnce,
        params: catalogueParams,
      });
    }
    seen.add(key);
  });
}

/**
 * A whole budget, its lines in the order staff see them. A category appears
 * once for each year or quarter, in any case.
 */
export const budgetInputSchema = z.strictObject({
  lines: z.array(budgetLineInputSchema).max(MAX_BUDGET_LINES).superRefine(linesOnce),
});

export type BudgetInput = z.infer<typeof budgetInputSchema>;

export const budgetLineSchema = z.object({
  id: idSchema,
  category: z.string(),
  year: z.int(),
  quarter: z.int().nullable(),
  plannedMinor: z.int(),
  contractedMinor: z.int().nullable(),
  actualMinor: z.int().nullable(),
});

export type BudgetLine = z.infer<typeof budgetLineSchema>;

/**
 * An application's budget in pounds, with its totals. The committed amount
 * of a line is what was contracted, or what was planned while nothing is;
 * the underspend is the committed amount of the lines with spending recorded
 * whose periods have ended, less what was spent on them, and never below
 * nothing (`endedUnderspend`).
 */
export const budgetSchema = z.object({
  currency: currencySchema,
  lines: z.array(budgetLineSchema),
  totals: z.object({
    plannedMinor: z.int(),
    contractedMinor: z.int(),
    actualMinor: z.int(),
    underspendMinor: z.int(),
  }),
  /** When any line last changed (ADR 0089). Left out where nobody saves the budget whole. */
  updatedAt: z.iso.datetime().optional(),
});

export type Budget = z.infer<typeof budgetSchema>;

const applicantLineShape = {
  category: budgetLineInputSchema.shape.category,
  year: budgetLineInputSchema.shape.year,
  quarter: budgetLineInputSchema.shape.quarter,
  plannedMinor: budgetLineInputSchema.shape.plannedMinor,
};

/** The budget an applicant gives: what they plan to spend, by category and period. Replaced whole. */
export const applicantBudgetInputSchema = z.strictObject({
  lines: z.array(z.strictObject(applicantLineShape)).max(MAX_BUDGET_LINES).superRefine(linesOnce),
});

export type ApplicantBudgetInput = z.infer<typeof applicantBudgetInputSchema>;

/**
 * An application's budget as its applicant sees it: what the round asks,
 * whether it can still change, and the planned amounts. Nothing staff add
 * later, contracted or spent, is here.
 */
export const applicantBudgetSchema = z.object({
  request: budgetRequestSchema,
  canChange: z.boolean(),
  currency: currencySchema,
  lines: z.array(
    z.object({
      category: z.string(),
      year: z.int(),
      quarter: z.int().nullable(),
      plannedMinor: z.int(),
    }),
  ),
  totalMinor: z.int(),
  /** When any line was last saved (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type ApplicantBudget = z.infer<typeof applicantBudgetSchema>;

/** Where a payment sent to Payments stands there, with the words the console shows. */
export const sentStatuses = {
  waiting: 'Waiting to be paid',
  in_run: 'In a payment run',
  paid: 'Paid',
  /** Payments cancelled its request; take the payment back, then send it again if it is still due. */
  cancelled: 'Cancelled in Payments',
} as const;

export type SentStatus = keyof typeof sentStatuses;

const paymentInputSchema = z
  .strictObject({
    /** The instalment this row already is. Left out, the row is a new instalment. */
    id: idSchema.optional(),
    // A row sent back untouched restates what is stored; the handler checks a new or changed day.
    dueOn: restatedDay(financeMessages.dueOn),
    amountMinor: pence(1, financeMessages.paymentAmount),
    basis: paymentBasisSchema,
    condition: text(200).default(''),
    paidOn: restatedDay(financeMessages.paidOn).nullable(),
  })
  .superRefine((payment, context) => {
    if (payment.basis === 'contingent' && payment.condition === '') {
      context.addIssue({
        code: 'custom',
        path: ['condition'],
        message: financeMessages.condition,
        params: catalogueParams,
      });
    }
    if (payment.basis === 'liability' && payment.condition !== '') {
      context.addIssue({
        code: 'custom',
        path: ['condition'],
        message: financeMessages.noCondition,
        params: catalogueParams,
      });
    }
  });

/** A whole payment schedule, in the order staff see it. */
export const paymentsInputSchema = z.strictObject({
  payments: z.array(paymentInputSchema).max(MAX_PAYMENTS),
});

export type PaymentsInput = z.input<typeof paymentsInputSchema>;

export const paymentSchema = z.object({
  id: idSchema,
  dueOn: z.iso.date(),
  amountMinor: z.int(),
  basis: paymentBasisSchema,
  condition: z.string(),
  /** The date staff recorded, or the date Payments recorded for a payment sent to it. */
  paidOn: z.iso.date().nullable(),
  /** Set while the payment is with Payments. */
  sent: z
    .object({
      status: z.enum(Object.keys(sentStatuses) as [SentStatus, ...SentStatus[]]),
      at: z.iso.datetime(),
      /** The day the bank sent an earlier payment of it back, while Payments pays it again (#285). */
      cameBackOn: z.iso.date().nullable().default(null),
    })
    .nullable(),
  /**
   * What holds an unsent, unpaid instalment back from Payments: an offer since
   * withdrawn, a decision not released to the applicant, an agreement the
   * grantee has not accepted, or a condition still open. Null otherwise.
   */
  held: z.enum(['withdrawn', 'release', 'agreement', 'conditions']).nullable(),
});

export type Payment = z.infer<typeof paymentSchema>;

/** An application's payment schedule, with its award, if it has one, and what is left of it. */
export const paymentScheduleSchema = z.object({
  currency: currencySchema,
  awardMinor: z.int().nullable(),
  /** Whether Payments is switched on, so a payment can be sent to it. */
  paymentsOn: z.boolean(),
  /**
   * The day Payments was switched on, while it is on. A payment made since
   * gets its paid date from the run that paid it, never by hand (ADR 0052).
   */
  paymentsSince: z.iso.date().nullable().optional(),
  /**
   * How the schedule changes: directly, through a variation once the grantee
   * has accepted the agreement, or not at all once the award is closed.
   */
  changes: z.enum(['directly', 'by_variation', 'never']),
  /**
   * How many people the organisation usually asks to sign, where that is more
   * than one and no agreement is written: a payment then goes only once the
   * member has said it goes without one.
   */
  unsignedBy: z.int().nullable().default(null),
  payments: z.array(paymentSchema),
  totals: z.object({
    scheduledMinor: z.int(),
    paidMinor: z.int(),
    unscheduledMinor: z.int().nullable(),
  }),
  /** When any instalment last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type PaymentSchedule = z.infer<typeof paymentScheduleSchema>;

/** The month to start from, `2027-04`, and how many months to show, from 1 to 36; the current month and 12 when left out. */
export const commitmentQuerySchema = z.strictObject({
  from: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, says(financeMessages.from))
    .optional(),
  months: z
    .string()
    .regex(/^([1-9]|[12][0-9]|3[0-6])$/, says(financeMessages.months))
    .optional(),
  /** Only the grants of this programme. */
  programme: idSchema.optional(),
});

export type CommitmentQuery = z.infer<typeof commitmentQuerySchema>;

/** Payments not yet made, month by month: liabilities and contingent payments apart. */
export const commitmentScheduleSchema = z.object({
  /** The funder's base currency: payments in another are turned into it at today's rate (#144). */
  currency: currencySchema,
  /** Currencies with no rate recorded: their payments are left out until one is. */
  missingRates: z.array(currencySchema),
  months: z.array(
    z.object({
      month: z.string(),
      liabilityMinor: z.int(),
      contingentMinor: z.int(),
      payments: z.int(),
      /** Instalments paid in the month, by the date they were paid. */
      paidMinor: z.int(),
    }),
  ),
  /** Payments due after the last month shown. */
  later: z.object({ liabilityMinor: z.int(), contingentMinor: z.int(), payments: z.int() }),
  /**
   * What is awarded and in no payment yet, which no month above counts: how
   * many awards have some, and how much (#1077).
   */
  unscheduled: z
    .object({ awards: z.int(), amountMinor: z.int() })
    .default({ awards: 0, amountMinor: 0 }),
  /** This month, `2027-04`: months before it are history, from it on a forecast. */
  thisMonth: z.string(),
  /** Payments not yet made that fall due after the current financial year ends. */
  carriedForward: z.object({
    yearEnd: z.iso.date(),
    liabilityMinor: z.int(),
    contingentMinor: z.int(),
    payments: z.int(),
  }),
});

export type CommitmentSchedule = z.infer<typeof commitmentScheduleSchema>;

/**
 * The month to open, and optionally the first month of the schedule shown,
 * where unpaid instalments due earlier count, and a programme.
 */
export const commitmentMonthQuerySchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, says(financeMessages.from)),
  from: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, says(financeMessages.from))
    .optional(),
  programme: idSchema.optional(),
});

export type CommitmentMonthQuery = z.infer<typeof commitmentMonthQuerySchema>;

const named = z.object({ id: idSchema, name: z.string() });

/** Where one instalment stands: not sent yet, waiting or in a run in Payments, or paid. */
export const instalmentStates = ['scheduled', 'waiting', 'in_run', 'paid'] as const;

/** The instalments behind a month of the schedule: those due and not paid, and those paid in it. */
export const commitmentMonthSchema = z.object({
  /** The base currency: instalments in another are turned into it at today's rate (#144). */
  currency: currencySchema,
  month: z.string(),
  instalments: z.array(
    z.object({
      id: idSchema,
      submissionId: idSchema,
      organisation: named,
      programme: named,
      round: named,
      dueOn: z.iso.date(),
      amountMinor: z.int(),
      basis: z.enum(['liability', 'contingent']),
      condition: z.string(),
      state: z.enum(instalmentStates),
      paidOn: z.iso.date().nullable(),
    }),
  ),
});

export type CommitmentMonth = z.infer<typeof commitmentMonthSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.decisions.record' } as const;

const submission = z.strictObject({ submissionId: idSchema });

export const getBudget = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/budget',
  summary: "Read a submission's project budget and its totals",
  params: submission,
  responses: { 200: budgetSchema },
});

export const setBudget = defineRoute({
  ...change,
  method: 'PUT',
  refusesStale: true,
  path: '/console/submissions/:submissionId/budget',
  summary: "Replace a submission's project budget",
  params: submission,
  body: budgetInputSchema,
  responses: { 200: budgetSchema },
});

export const getPayments = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/payments',
  summary: "Read a submission's payment schedule and its award",
  params: submission,
  responses: { 200: paymentScheduleSchema },
});

export const setPayments = defineRoute({
  ...change,
  method: 'PUT',
  refusesStale: true,
  path: '/console/submissions/:submissionId/payments',
  summary: "Replace an award's payment schedule",
  params: submission,
  body: paymentsInputSchema,
  responses: { 200: paymentScheduleSchema },
});

const request = { ...read, permission: 'grants.payments.request' } as const;
const instalment = z.strictObject({ submissionId: idSchema, paymentId: idSchema });

export const sendPayment = defineRoute({
  ...request,
  method: 'POST',
  path: '/console/submissions/:submissionId/payments/:paymentId/send',
  summary: 'Send an instalment of an award to Payments to be paid',
  params: instalment,
  /** Said where the organisation usually asks for several signatures and no agreement is written. */
  query: z.strictObject({ withoutAgreement: z.literal('yes').optional() }),
  responses: { 200: paymentScheduleSchema },
});

export const takeBackPayment = defineRoute({
  ...request,
  method: 'POST',
  path: '/console/submissions/:submissionId/payments/:paymentId/take-back',
  summary: 'Take back an instalment sent to Payments, before it is in a payment run',
  params: instalment,
  responses: { 200: paymentScheduleSchema },
});

export const getCommitments = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/commitments',
  outside: { carries: 'internal', tool: 'list_commitments' },
  summary: 'Add up the payments not yet made, month by month',
  query: commitmentQuerySchema,
  responses: { 200: commitmentScheduleSchema },
});

export const getCommitmentMonth = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/commitments/month',
  summary: 'List the instalments behind one month of the commitment schedule',
  query: commitmentMonthQuerySchema,
  responses: { 200: commitmentMonthSchema },
});

const own = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
  params: z.strictObject({ applicationId: idSchema }),
} as const;

export const getApplicantBudget = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/applications/:applicationId/budget',
  summary: "Read the project budget of one of the caller's applications",
  responses: { 200: applicantBudgetSchema },
});

export const setApplicantBudget = defineRoute({
  ...own,
  method: 'PUT',
  path: '/portal/applications/:applicationId/budget',
  refusesStale: true,
  summary: "Replace a draft application's project budget, where its round asks for one",
  body: applicantBudgetInputSchema,
  responses: { 200: applicantBudgetSchema },
});

export const financeRoutes = {
  getBudget,
  setBudget,
  getPayments,
  setPayments,
  sendPayment,
  takeBackPayment,
  getCommitments,
  getCommitmentMonth,
  listGrants,
  getProgrammeFigures,
  getGrantYears,
  getGrantOverview,
  getGrantProgress,
  getApplicationsUnderWay,
  getRoundDashboard,
  getProgrammeDashboard,
  getApplicantBudget,
  setApplicantBudget,
  // The countries of an award sit with its budget, as the same staff keep them.
  getSubmissionCountries,
  setSubmissionCountries,
  getApplicantCountries,
  setApplicantCountries,
} as const;
