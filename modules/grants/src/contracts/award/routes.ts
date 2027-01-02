// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What happens to an award after it is made (v0.5.0, migration 0215): its
// agreement and conditions, changes to it through variations, and closing
// it. Staff who view applications read it; staff who record decisions change
// it; staff who approve variations approve them.
//
// - An agreement is the funder's terms, written for each award. Staff offer
//   it once the decision is released, and may take an offer back while the
//   grantee has not answered. The grantee accepts it in the portal, with as
//   many signatures as it asks for (ADR 0121, signatures.ts). While an award
//   has an agreement that is not accepted, none of its instalments is sent
//   to be paid. An award with no agreement is paid as before.
// - A condition is something that must happen before money moves: about one
//   instalment, or, with none named, every instalment. Staff mark it met, or
//   waive it, and may reopen it. An instalment is not sent to Payments while
//   a condition on it, or on the whole award, is open.
// - Once the grantee has accepted, the schedule changes only through a
//   variation: a new award amount and the instalments not yet sent, with a
//   reason, approved under the organisation's approval rules (ADR 0038). It
//   is applied as soon as its last approval is given through these routes;
//   one approved from the approvals inbox is applied here by whoever asked.
// - A variation is one of three kinds (issue 207): a change of the award, a
//   move of money between the instalments not yet sent, keeping the award,
//   or a writeback, which lowers the award by money the grantee will not
//   need, so the funder's commitment falls with it.
// - New dates for the grant are a variation of a fourth kind (ADR 0098),
//   asked for through the terms routes and settled through these. One of
//   those may wait beside one of the money.
// - A repayment is money the grantee paid back, recorded on the day it
//   arrived, before or after the award closes. One recorded in error is
//   voided, never deleted. No more can come back than was paid.
// - An award is closed once every progress report is accepted and no
//   payment is still with Payments. Instalments not sent are removed and
//   their amount released; the underspend the grantee reported is kept.
//   Nothing about a closed award changes.
//
// Each change records a `grants.application.*` audit event with ids and
// states, never the terms, a reason or a note. Amounts are in pence.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { rejectionSchema } from '@pixel-scientists/domain/workflow';
import { z } from 'zod';

import { askedInSchema } from '../variation-requests/kinds.ts';
import { currencySchema, enteredDay } from '@pixel-scientists/domain/platform';
import { budgetSchema, MAX_BUDGET_LINES, paymentsInputSchema } from '../finance/routes.ts';
import { MAX_AMOUNT_MINOR } from '../programme/inputs.ts';
import { reportStateSchema } from '../reports/routes.ts';
import { awardMessages, says, type AwardMessage } from './messages.ts';
import {
  getSigningSetting,
  setSigningSetting,
  signaturesNeededSchema,
  signedConditionSchema,
  signerRoleSchema,
  signingShape,
} from './signatures.ts';

/** The most conditions one award holds. */
export const MAX_CONDITIONS = 40;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** Writing of up to `max` characters, line breaks allowed, trimmed, free of hidden characters. */
const writing = (max: number, empty: AwardMessage | null, tooLong: AwardMessage) =>
  z
    .string()
    .trim()
    .refine((value) => empty === null || value !== '', {
      ...says(empty ?? awardMessages.terms),
      abort: true,
    })
    .refine((value) => value.length <= max, { ...says(tooLong), abort: true })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(awardMessages.hiddenCharacters));

/** An agreement's state, with the words the console and portal show. */
export const agreementStates = {
  draft: 'Not offered yet',
  offered: 'Waiting for the grantee',
  accepted: 'Accepted',
} as const;

export type AgreementState = keyof typeof agreementStates;

export const agreementStateSchema = z.enum(
  Object.keys(agreementStates) as [AgreementState, ...AgreementState[]],
);

/** A condition's state, with the words the console and portal show. */
export const conditionStates = {
  open: 'Not met yet',
  met: 'Met',
  waived: 'Waived',
} as const;

export type ConditionState = keyof typeof conditionStates;

export const conditionStateSchema = z.enum(
  Object.keys(conditionStates) as [ConditionState, ...ConditionState[]],
);

/** Where a variation stands, with the words the console shows. */
export const variationStatuses = {
  waiting: 'Waiting for approval',
  approved: 'Approved, not applied yet',
  applied: 'Applied',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
} as const;

export type VariationStatus = keyof typeof variationStatuses;

export const variationStatusSchema = z.enum(
  Object.keys(variationStatuses) as [VariationStatus, ...VariationStatus[]],
);

/**
 * What a variation does, with the wording key that names each in the
 * funder's own words and what the console says it does.
 */
export const variationKinds = {
  change: { word: 'award.variation', about: 'Change the award and its payments.' },
  move: {
    word: 'award.move',
    about: 'Move money between the payments not yet sent. The award stays as it is.',
  },
  writeback: {
    word: 'award.writeback',
    about:
      'Lower the award by money the grantee will not need, taken off payments not yet sent. Your commitments fall with it.',
  },
  dates: {
    word: 'award.dates',
    about: 'Change when the grant starts and ends. The award and its payments stay as they are.',
  },
} as const;

export type VariationKind = keyof typeof variationKinds;

export const variationKindSchema = z.enum(
  Object.keys(variationKinds) as [VariationKind, ...VariationKind[]],
);

/** The kinds that change the award or its payments; new dates are asked for on their own. */
export const moneyVariationKinds = ['change', 'move', 'writeback'] as const satisfies readonly [
  VariationKind,
  ...VariationKind[],
];

export type MoneyVariationKind = (typeof moneyVariationKinds)[number];

/** Where a repayment stands, with the words the console shows. */
export const repaymentStatuses = { recorded: 'Received', voided: 'Voided' } as const;

export type RepaymentStatus = keyof typeof repaymentStatuses;

/** The longest an agreement's terms may be. */
export const MAX_TERMS = 20_000;

/** A programme's standard terms, which an agreement starts from; empty is none. */
export const standardTermsText = writing(MAX_TERMS, null, awardMessages.termsTooLong);

export const agreementInputSchema = z.strictObject({
  terms: writing(MAX_TERMS, awardMessages.terms, awardMessages.termsTooLong),
  /** Left out, it stays as it is, or is the organisation's own number for a new agreement. */
  signaturesNeeded: signaturesNeededSchema.optional(),
});

export type AgreementInput = z.input<typeof agreementInputSchema>;

const conditionInputSchema = z.strictObject({
  /** The condition this row already is. Left out, the row is a new condition. */
  id: idSchema.optional(),
  title: z
    .string()
    .trim()
    .refine((value) => value !== '', { ...says(awardMessages.conditionTitle), abort: true })
    .refine((value) => value.length <= 200, {
      ...says(awardMessages.conditionTooLong),
      abort: true,
    })
    .refine((value) => !HIDDEN.test(value), says(awardMessages.lineBreaks)),
  /** The instalment it holds back; null for every instalment of the award. */
  paymentId: idSchema.nullable(),
  /** A progress report of the award whose acceptance meets it; null for one staff decide themselves. */
  reportId: idSchema.nullable().default(null),
});

/** The award's whole list of conditions, in the order staff see them. */
export const conditionsInputSchema = z.strictObject({
  conditions: z.array(conditionInputSchema).max(MAX_CONDITIONS),
});

export type ConditionsInput = z.input<typeof conditionsInputSchema>;

export const conditionDecisionSchema = z.strictObject({
  outcome: z.enum(['met', 'waived']),
});

export type ConditionDecision = z.infer<typeof conditionDecisionSchema>;

const awardAmount = z
  .int(says(awardMessages.underspend))
  .refine((value) => value >= 1 && value <= MAX_AMOUNT_MINOR, says(awardMessages.underspend));

/** A variation: why, the award it leaves, and the whole schedule it leaves, as the payments route takes one. */
export const variationInputSchema = z.strictObject({
  /** Left out, a change of the award, as before there were kinds. */
  kind: z.enum(moneyVariationKinds).default('change'),
  reason: writing(2000, awardMessages.reason, awardMessages.reasonTooLong),
  awardMinor: awardAmount,
  payments: paymentsInputSchema.shape.payments,
});

export type VariationInput = z.input<typeof variationInputSchema>;

export const closeInputSchema = z.strictObject({
  underspendMinor: z
    .int(says(awardMessages.underspend))
    .refine((value) => value >= 0 && value <= MAX_AMOUNT_MINOR, says(awardMessages.underspend)),
  note: writing(2000, null, awardMessages.noteTooLong).default(''),
});

export type CloseInput = z.input<typeof closeInputSchema>;

/** Money the grantee paid back, on the day it arrived. */
export const repaymentInputSchema = z.strictObject({
  amountMinor: z
    .int(says(awardMessages.repaymentAmount))
    .refine(
      (value) => value >= 1 && value <= MAX_AMOUNT_MINOR,
      says(awardMessages.repaymentAmount),
    ),
  // The column that keeps it takes no day before 2000.
  receivedOn: enteredDay(awardMessages.receivedOn, '2000-01-01'),
  /** The funder's own reference for the money, such as a bank or ledger reference. */
  reference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$/, says(awardMessages.repaymentReference))
    .nullable()
    .default(null),
  note: writing(2000, null, awardMessages.noteTooLong).default(''),
  /** Set once somebody has said this is more money, not one recorded already with the same amount, day and reference. */
  another: z.boolean().optional(),
});

export type RepaymentInput = z.input<typeof repaymentInputSchema>;

/**
 * The code the funder's finance system knows the grant by (issue 206). It
 * starts with a letter or digit, so no spreadsheet reads it as a formula.
 */
export const grantFinanceReferenceSchema = z.strictObject({
  /** Null takes the reference away. */
  reference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$/, says(awardMessages.financeReference))
    .nullable(),
});

export type GrantFinanceReference = z.input<typeof grantFinanceReferenceSchema>;

/** Where a variation's approval request stands, and whether the member reading may decide it now. */
export const approvalSummarySchema = z.object({
  requestId: idSchema,
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']),
  approvals: z.int(),
  requiredApprovals: z.int(),
  canDecide: z.boolean(),
});

export type ApprovalSummary = z.infer<typeof approvalSummarySchema>;

/** A variation's amount may be governed by the organisation's delegated authority as well (#1187). */
const variationApprovalSchema = approvalSummarySchema.extend({
  /** Whether all that stops the member deciding is that authority, which they do not hold. */
  needsAuthority: z.boolean(),
});

export type VariationApproval = z.infer<typeof variationApprovalSchema>;

export const conditionSchema = z.object({
  id: idSchema,
  title: z.string(),
  paymentId: idSchema.nullable(),
  /** The progress report whose acceptance meets it, if any. */
  reportId: idSchema.nullable(),
  state: conditionStateSchema,
  decidedAt: z.iso.datetime().nullable(),
});

export type Condition = z.infer<typeof conditionSchema>;

export const agreementSchema = z.object({
  id: idSchema,
  terms: z.string(),
  state: agreementStateSchema,
  offeredAt: z.iso.datetime().nullable(),
  acceptedAt: z.iso.datetime().nullable(),
  ...signingShape,
});

export type Agreement = z.infer<typeof agreementSchema>;

/** One instalment a variation leaves, as it asked. */
const variationPaymentSchema = z.object({
  id: idSchema.optional(),
  dueOn: z.iso.date(),
  amountMinor: z.int(),
  basis: z.enum(['liability', 'contingent']),
  condition: z.string(),
  paidOn: z.iso.date().nullable(),
});

export const variationSchema = z.object({
  id: idSchema,
  kind: variationKindSchema,
  reason: z.string(),
  awardBeforeMinor: z.int(),
  awardAfterMinor: z.int(),
  payments: z.array(variationPaymentSchema),
  /** The grant's dates before and after it; null for a variation of the money. */
  dates: z
    .object({
      startsBefore: z.iso.date().nullable(),
      startsAfter: z.iso.date().nullable(),
      endsBefore: z.iso.date().nullable(),
      endsAfter: z.iso.date(),
    })
    .nullable()
    .default(null),
  status: variationStatusSchema,
  createdAt: z.iso.datetime(),
  /** Whether the caller asked for it, and so may withdraw or apply it. */
  mine: z.boolean(),
  approval: variationApprovalSchema.nullable(),
  /** The message it was asked for in, where one led to it. */
  askedIn: askedInSchema.nullable().default(null),
  /**
   * What a raise that waits for approval would go past (#1074): the round's
   * largest award, its budget with every award counted, and the reader's own
   * authority, where awards have rules and variations none. Left out where it
   * goes past nothing.
   */
  past: z
    .object({
      maximumMinor: z.int().nullable(),
      budget: z.object({ budgetMinor: z.int(), awardedMinor: z.int() }).nullable(),
      authority: z.boolean(),
    })
    .optional(),
});

export type Variation = z.infer<typeof variationSchema>;

export const repaymentSchema = z.object({
  id: idSchema,
  amountMinor: z.int(),
  receivedOn: z.iso.date(),
  reference: z.string().nullable(),
  note: z.string(),
  status: z.enum(Object.keys(repaymentStatuses) as [RepaymentStatus, ...RepaymentStatus[]]),
  createdAt: z.iso.datetime(),
  voidedAt: z.iso.datetime().nullable(),
});

export type Repayment = z.infer<typeof repaymentSchema>;

export const closeoutSchema = z.object({
  closedAt: z.iso.datetime(),
  awardMinor: z.int(),
  paidMinor: z.int(),
  releasedMinor: z.int(),
  underspendMinor: z.int(),
  note: z.string(),
});

export type Closeout = z.infer<typeof closeoutSchema>;

/** What stands in the way of closing an award, with the words the console shows. */
export const closeBlockers = {
  reports_open: 'A progress report is not accepted yet.',
  payments_on_their_way: 'A payment is still with Payments.',
  variation_waiting: 'A variation is waiting.',
} as const;

export type CloseBlocker = keyof typeof closeBlockers;

/** An award after it is made: its amount, agreement, conditions, variations and closeout. */
export const awardSchema = z.object({
  currency: currencySchema,
  /** The award the grantee holds now: the last variation applied, or the decision. Null with no award. */
  awardMinor: z.int().nullable(),
  /** The amount the decision recorded. */
  decidedMinor: z.int().nullable(),
  /** The code the funder's finance system knows the grant by, if set. */
  financeReference: z.string().nullable(),
  /** Whether the decision has been released to the applicant. */
  released: z.boolean(),
  /** Whether its status today says that the offer has been withdrawn (#1129). */
  offerWithdrawn: z.boolean().default(false),
  paidMinor: z.int(),
  /** What the grantee has paid back, voided repayments left out. */
  repaidMinor: z.int(),
  /**
   * What is still recorded as owed back on it in Payments, which a repayment pays off first. Only
   * for somebody who may record one.
   */
  owedMinor: z.int().optional(),
  /** What the funder no longer owes: applied writebacks, and what closing released. */
  writtenBackMinor: z.int(),
  /**
   * What is still to pay: the award less what was paid. Once closed, or its
   * offer withdrawn, only what is still with Payments (#1132).
   */
  stillToPayMinor: z.int(),
  /** The underspend the budget shows, to start a closeout from. */
  budgetUnderspendMinor: z.int(),
  agreement: agreementSchema.nullable(),
  /** The programme's standard terms, for a new agreement to start from; empty where it has none, or one is written. */
  standardTerms: z.string().default(''),
  /** Who signs its agreement for the grantee (ADR 0121). */
  signing: z
    .object({
      /** How many people could sign it now. */
      maySign: z.int(),
      /** How many sign a new one: the organisation's own number. */
      usual: z.int(),
      /** Whether the grant is to one person, who signs alone. */
      alone: z.boolean(),
      /** Who could sign it now, and any other organisation each applies for here. */
      who: z
        .array(
          z.object({
            /** Their name, or their email address where they have none; null once erased. */
            name: z.string().nullable(),
            signed: z.boolean(),
            elsewhere: z.array(z.string()),
          }),
        )
        .default([]),
      /** The addresses of colleagues invited to sign who have not accepted the invitation. */
      invited: z.array(z.string()).default([]),
    })
    .default({ maySign: 1, usual: 1, alone: false, who: [], invited: [] }),
  conditions: z.array(conditionSchema),
  /** The progress reports the award owes, which a condition may wait for. */
  reports: z.array(
    z.object({ id: idSchema, title: z.string(), dueOn: z.iso.date(), state: reportStateSchema }),
  ),
  variations: z.array(variationSchema),
  /** Money paid back, the latest first. */
  repayments: z.array(repaymentSchema),
  closeout: closeoutSchema.nullable(),
  /** What stands in the way of closing it now; empty when it can be closed. */
  closeBlockers: z.array(z.enum(Object.keys(closeBlockers) as [CloseBlocker, ...CloseBlocker[]])),
  /** Follow-ups from visits not done yet. They do not stop it closing: whoever closes it is told. */
  visitFollowUps: z.int().min(0).default(0),
  /** When each part that is saved on its own last changed (ADR 0089). Absent from an older server. */
  changed: z
    .object({
      agreement: z.iso.datetime(),
      conditions: z.iso.datetime(),
      financeReference: z.iso.datetime(),
    })
    .optional(),
});

export type Award = z.infer<typeof awardSchema>;

/** An award's agreement as its grantee sees it, once offered. */
export const applicantAgreementSchema = z.object({
  currency: currencySchema,
  awardMinor: z.int(),
  /** Whether the funder has withdrawn the offer of the grant (#1129). */
  offerWithdrawn: z.boolean().default(false),
  /** What the grantee has paid back, voided repayments left out. */
  repaidMinor: z.int().default(0),
  agreement: agreementSchema.omit({ id: true }).nullable(),
  /** How the caller stands on it: whether they may sign, have signed, and have given their name. */
  you: z
    .object({
      maySign: z.boolean(),
      signed: z.boolean(),
      named: z.boolean().default(true),
      /** Whether they are the applicant, who invites the others. */
      applicant: z.boolean().default(false),
    })
    .default({ maySign: true, signed: false, named: true, applicant: false }),
  /** How many people at the organisation could sign it now. */
  maySign: z.int().default(1),
  /** What the agreement says now, as a hash. Send it back to sign what was read, and nothing newer. */
  reads: z.string().nullable().default(null),
  conditions: z.array(
    conditionSchema
      .omit({ paymentId: true, decidedAt: true })
      // What signing covers besides its title. Left out by the API's previous version.
      .extend(
        signedConditionSchema.pick({ payment: true, report: true, reportDueOn: true }).partial()
          .shape,
      ),
  ),
  payments: z.array(
    z.object({
      dueOn: z.iso.date(),
      amountMinor: z.int(),
      /** What it depends on; empty where the funder is bound to pay it. */
      condition: z.string().default(''),
      paid: z.boolean(),
      /** The day it was paid, or null while it is to come. */
      paidOn: z.iso.date().nullable().default(null),
      /** The day the grantee's bank sent an earlier payment of it back, while it is paid again (#285). */
      cameBackOn: z.iso.date().nullable().default(null),
    }),
  ),
  /** When the grant starts and ends as agreed now, and as first agreed where that is known. */
  dates: z
    .object({
      startsOn: z.iso.date().nullable(),
      endsOn: z.iso.date().nullable(),
      firstStartsOn: z.iso.date().nullable(),
      firstEndsOn: z.iso.date().nullable(),
    })
    .nullable()
    .default(null),
  closed: z.boolean(),
});

export type ApplicantAgreement = z.infer<typeof applicantAgreementSchema>;

export const acceptAgreementSchema = z.strictObject({
  /** The grantee's confirmation that their organisation accepts the terms. */
  confirm: z.literal(true, says(awardMessages.accept)),
  /** What the signer read, as `reads` gave it. Needed where more than one person signs. */
  reads: z
    .string()
    .regex(/^[0-9a-f]{64}$/, says(awardMessages.agreementChanged))
    .optional(),
  /** Their role at the organisation. Needed where more than one person signs. */
  role: signerRoleSchema.optional(),
});

export type AcceptAgreement = z.infer<typeof acceptAgreementSchema>;

/** What a grantee has spent on each line of its budget; null for a line with nothing spent yet. */
export const spendInputSchema = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        id: idSchema,
        actualMinor: z
          .int(says(awardMessages.spendAmount))
          .refine(
            (value) => value >= 0 && value <= MAX_AMOUNT_MINOR,
            says(awardMessages.spendAmount),
          )
          .nullable(),
      }),
    )
    .max(MAX_BUDGET_LINES),
  /**
   * The date the spending is up to. Left out, it is today. Saving again for
   * a date already reported replaces that date's figures.
   */
  periodEnd: z.iso.date(says(awardMessages.spendDate)).optional(),
});

export type SpendInput = z.input<typeof spendInputSchema>;

/** One budget line as a spending report recorded it: what was committed, and spent by then. */
export const spendReportLineSchema = z.object({
  category: z.string(),
  year: z.int(),
  quarter: z.int().nullable(),
  committedMinor: z.int(),
  actualMinor: z.int().nullable(),
});

export type SpendReportLine = z.infer<typeof spendReportLineSchema>;

/**
 * What had been spent up to a date, in all and by line, as the grantee
 * reported it (migration 0230). The lines are copies, so a report outlives
 * a budget that staff later replace.
 */
export const spendReportSchema = z.object({
  periodEnd: z.iso.date(),
  reportedAt: z.iso.datetime(),
  /** When the first report for this date was sent, if a later one has replaced it. Otherwise null. */
  replacedFrom: z.iso.datetime().nullable(),
  actualMinor: z.int(),
  committedMinor: z.int(),
  lines: z.array(spendReportLineSchema),
});

export type SpendReport = z.infer<typeof spendReportSchema>;

/** The days the work runs, which a plan for spending is spread over. Null where that is not known. */
export const workDatesSchema = z.object({
  startsOn: z.iso.date().nullable(),
  endsOn: z.iso.date().nullable(),
});

export type WorkDates = z.infer<typeof workDatesSchema>;

/** An award's spending reports, earliest first. */
export const spendHistorySchema = z.object({
  work: workDatesSchema,
  currency: currencySchema,
  reports: z.array(spendReportSchema),
});

export type SpendHistory = z.infer<typeof spendHistorySchema>;

/**
 * A grantee's budget as it reports spending against it, whether the award
 * is closed, and every spending report so far, earliest first.
 */
export const applicantSpendSchema = budgetSchema.extend({
  /** When a budget line or a spending report last changed (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
  closed: z.boolean(),
  work: workDatesSchema,
  /** The day the grant was agreed to start, before which no spending is taken. Null for no such day. */
  agreedStart: z.iso.date().nullable(),
  history: z.array(spendReportSchema),
});

export type ApplicantSpend = z.infer<typeof applicantSpendSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.decisions.record' } as const;
const approve = { ...read, permission: 'grants.variations.approve', stepUp: true } as const;

const submission = z.strictObject({ submissionId: idSchema });
const condition = z.strictObject({ submissionId: idSchema, conditionId: idSchema });
const variation = z.strictObject({ submissionId: idSchema, variationId: idSchema });
const repayment = z.strictObject({ submissionId: idSchema, repaymentId: idSchema });

const responses = { 200: awardSchema } as const;

export const getAward = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/award',
  summary: "Read an award's agreement, conditions, variations and closeout",
  params: submission,
  responses,
});

export const setAgreement = defineRoute({
  ...change,
  method: 'PUT',
  path: '/console/submissions/:submissionId/agreement',
  refusesStale: true,
  summary: "Write or change an award's agreement while it is not offered",
  params: submission,
  body: agreementInputSchema,
  responses,
});

export const offerAgreement = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/agreement/offer',
  summary: 'Offer the agreement to the grantee to accept in the portal',
  params: submission,
  responses,
});

export const takeBackAgreement = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/agreement/take-back',
  summary: 'Take back an offered agreement the grantee has not accepted',
  params: submission,
  responses,
});

export const setConditions = defineRoute({
  ...change,
  method: 'PUT',
  path: '/console/submissions/:submissionId/conditions',
  refusesStale: true,
  summary: "Replace an award's conditions",
  params: submission,
  body: conditionsInputSchema,
  responses,
});

export const decideCondition = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/conditions/:conditionId/decide',
  summary: 'Mark a condition met, or waive it',
  params: condition,
  body: conditionDecisionSchema,
  responses,
});

export const reopenCondition = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/conditions/:conditionId/reopen',
  summary: 'Open a condition that was met or waived again',
  params: condition,
  responses,
});

export const requestVariation = defineRoute({
  ...change,
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/variations',
  summary: 'Ask for a variation of an agreed award',
  params: submission,
  body: variationInputSchema,
  responses,
});

export const approveVariation = defineRoute({
  ...approve,
  method: 'POST',
  path: '/console/submissions/:submissionId/variations/:variationId/approve',
  summary: 'Approve a variation someone else asked for, and apply it once approved',
  params: variation,
  responses,
});

export const rejectVariation = defineRoute({
  ...approve,
  method: 'POST',
  path: '/console/submissions/:submissionId/variations/:variationId/reject',
  summary: 'Reject a variation someone else asked for',
  params: variation,
  body: rejectionSchema,
  responses,
});

export const withdrawVariation = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/variations/:variationId/withdraw',
  summary: 'Withdraw a variation you asked for while it waits',
  params: variation,
  responses,
});

export const applyVariation = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/variations/:variationId/apply',
  summary: 'Apply a variation approved from the approvals inbox',
  params: variation,
  responses,
});

export const closeAward = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/close',
  summary: 'Close an award, releasing what was never paid',
  params: submission,
  body: closeInputSchema,
  responses,
});

export const recordRepayment = defineRoute({
  ...change,
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/repayments',
  summary: 'Record money a grantee paid back on an award',
  params: submission,
  body: repaymentInputSchema,
  responses,
});

export const voidRepayment = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/repayments/:repaymentId/void',
  summary: 'Void a repayment recorded in error',
  params: repayment,
  responses,
});

export const setGrantFinanceReference = defineRoute({
  ...change,
  method: 'PUT',
  path: '/console/submissions/:submissionId/finance-reference',
  refusesStale: true,
  summary: "Set or take away the code the funder's finance system knows a grant by",
  params: submission,
  body: grantFinanceReferenceSchema,
  responses,
});

const own = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
  params: z.strictObject({ applicationId: idSchema }),
} as const;

export const getSpendHistory = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/spend-history',
  summary: "Read the spending reports a grantee has sent against an award's budget, earliest first",
  params: submission,
  responses: { 200: spendHistorySchema },
});

export const getApplicantAgreement = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/applications/:applicationId/agreement',
  summary: "Read the agreement offered with one of the caller's awards, and its conditions",
  responses: { 200: applicantAgreementSchema },
});

export const acceptApplicantAgreement = defineRoute({
  ...own,
  method: 'POST',
  path: '/portal/applications/:applicationId/agreement/accept',
  summary:
    "Sign the agreement offered with one of the caller's awards. It is accepted once enough have",
  body: acceptAgreementSchema,
  responses: { 200: applicantAgreementSchema },
});

export const getApplicantSpend = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/applications/:applicationId/spend',
  summary: "Read the budget of one of the caller's awards, with what has been spent",
  responses: { 200: applicantSpendSchema },
});

export const reportApplicantSpend = defineRoute({
  ...own,
  method: 'PUT',
  path: '/portal/applications/:applicationId/spend',
  refusesStale: true,
  summary: "Report what has been spent on each line of one of the caller's awards",
  body: spendInputSchema,
  responses: { 200: applicantSpendSchema },
});

export const awardRoutes = {
  getAward,
  getSigningSetting,
  setSigningSetting,
  setAgreement,
  offerAgreement,
  takeBackAgreement,
  setConditions,
  decideCondition,
  reopenCondition,
  requestVariation,
  approveVariation,
  rejectVariation,
  withdrawVariation,
  applyVariation,
  closeAward,
  recordRepayment,
  voidRepayment,
  setGrantFinanceReference,
  getSpendHistory,
  getApplicantAgreement,
  acceptApplicantAgreement,
  getApplicantSpend,
  reportApplicantSpend,
} as const;
