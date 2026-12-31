// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee asking to change their grant from the portal (#242, migration
// 0381). From Your grant, the applicant, or a colleague they let submit, asks
// for more time, to move money between budget lines, for a different award
// or for another change, says what and why, and proposes a date or an amount
// where the kind has one. The ask goes onto the grant's messages, and staff
// see it on the grant in the console. Staff answer it with a reply the
// grantee reads: accepted, usually by making a variation of the award, which
// goes through the organisation's approval as any variation does, or
// declined. The grantee may withdraw an ask staff have not answered. One ask
// of each kind waits at a time, and only while the award is released and not
// closed.
//
// What a grantee asks for in a message instead, a member writes down from it
// (ADR 0097): one or more asks saved together, each linked to that message
// and answered on its own. The grantee is not shown those, only the reply.
// Accepting an ask of either sort can make the change then and there: a
// report moves at once, money moves between budget lines at once, and new
// dates or a new award are asked for as a variation. The ask keeps which.
//
// Each change records a `grants.application.*` audit event with ids, kinds
// and states, never the words of an ask or reply.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  catalogueParams,
  currencySchema,
  inOurWords,
  LANGUAGE,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { MAX_AMOUNT_MINOR } from '../programme/inputs.ts';
import {
  askedInSchema,
  changeKindSchema,
  changeKindsInputSchema,
  savedChangeKindsSchema,
  variationRequestKinds,
  variationRequestKindSchema,
} from './kinds.ts';

export const variationRequestStates = {
  waiting: 'Waiting for the funder',
  accepted: 'Accepted',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
} as const;

export type VariationRequestState = keyof typeof variationRequestStates;

const stateSchema = z.enum(
  Object.keys(variationRequestStates) as [VariationRequestState, ...VariationRequestState[]],
);

export const variationRequestMessages = {
  details: 'Say what you want to change and why.',
  detailsTooLong: 'Keep this to 4,000 characters or fewer.',
  reply: 'Write a reply the grantee will read.',
  replyTooLong: 'Keep the reply to 2,000 characters or fewer.',
  endOn: 'Enter the date you would now finish by.',
  endPassed: 'That date has passed. Enter the date you would now finish by.',
  report: 'Choose the report.',
  dueOn: 'Enter the new date for the report.',
  amount: 'Enter the award you are asking for.',
  hidden: 'Remove hidden characters.',
  waiting:
    'You have already asked for this kind of change. Wait for the funder to answer, or withdraw that ask first.',
  notOpen:
    'This grant cannot take an ask to change it: it has no released award yet, or it is closed.',
  gone: 'That ask is no longer waiting. Reload the page.',
  variationGone: 'That variation is not on this grant. Choose another, or none.',
  kindOff: 'Your organisation no longer uses that kind of change. Reload the page.',
  kindNotTaken: 'The funder does not take asks of that kind here. Choose another.',
  reportNotOpen: 'That report has been sent or taken off the grant. Choose another.',
  moveOnce: 'Choose two different budget lines.',
  moveAmount: 'Enter how much moves.',
  moveLine: 'Choose a budget line.',
  moves: 'Say which budget lines the money moves between.',
  summary: 'Say what they asked for, in a sentence.',
  summaryTooLong: 'Keep this to 1,000 characters or fewer.',
  nothingLogged: 'Tick at least one thing they asked for.',
  finishOn: 'Enter the date they would now finish by.',
  newAward: 'Enter the award they asked for.',
  notFromThem: 'Only a message from the grantee can lead to a change. Choose one of theirs.',
  lineGone: 'The budget has changed since this was asked for. Move the money on the grant instead.',
  lineShort:
    'There is not enough left on that budget line, counting what has been spent. Agree a smaller amount, or decline this.',
  nothingToMake:
    'There is nothing here to change by itself. Make the change on the grant, or only record that you agree.',
  makeOrLink: 'Make the change now or choose one already made, not both.',
  paymentsOverAward:
    'The payments planned come to more than that award. Change the award with its payments on the grant, then choose that variation here.',
  sameAward: 'That is the award already.',
  sameAmountAsked: 'That is the award you have already. Enter the award you are asking for.',
} as const;

const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const writing = (max: number, empty: string, tooLong: string) =>
  z
    .string()
    .trim()
    .refine((value) => value !== '', { ...inOurWords(empty), abort: true })
    .refine((value) => value.length <= max, { ...inOurWords(tooLong), abort: true })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), inOurWords(variationRequestMessages.hidden));

/** A day within the years the database keeps. */
const day = (error: string) =>
  z.iso
    .date(inOurWords(error))
    .refine((value) => value >= '1900-01-01' && value <= '2200-12-31', inOurWords(error));

/** A budget line named by what makes it one of a kind, since a saved budget's lines get new ids. */
const budgetLineNameSchema = z.strictObject({
  category: z.string().min(1, inOurWords(variationRequestMessages.moveLine)).max(60),
  year: z.int().min(2000).max(2100),
  quarter: z.int().min(1).max(4).nullable(),
});

export type BudgetLineName = z.infer<typeof budgetLineNameSchema>;

export const sameBudgetLine = (a: BudgetLineName, b: BudgetLineName): boolean =>
  a.category.toLocaleLowerCase(LANGUAGE) === b.category.toLocaleLowerCase(LANGUAGE) &&
  a.year === b.year &&
  a.quarter === b.quarter;

/** Money moving from one budget line to another. */
export const budgetMoveSchema = z
  .strictObject({
    from: budgetLineNameSchema,
    to: budgetLineNameSchema,
    amountMinor: z
      .int(inOurWords(variationRequestMessages.moveAmount))
      .min(1, inOurWords(variationRequestMessages.moveAmount))
      .max(MAX_AMOUNT_MINOR, inOurWords(variationRequestMessages.moveAmount)),
  })
  .refine(({ from, to }) => !sameBudgetLine(from, to), {
    ...inOurWords(variationRequestMessages.moveOnce),
    path: ['to'],
  });

export type BudgetMove = z.infer<typeof budgetMoveSchema>;

export const MAX_BUDGET_MOVES = 20;

export const variationRequestInputSchema = z
  .strictObject({
    kind: variationRequestKindSchema,
    details: writing(
      4000,
      variationRequestMessages.details,
      variationRequestMessages.detailsTooLong,
    ),
    /** For a report's date: which report, and when it would now come. */
    reportId: idSchema.nullable().default(null),
    proposedDueOn: day(variationRequestMessages.dueOn).nullable().default(null),
    /** For more time: the date the grantee would now finish by. */
    proposedEndOn: day(variationRequestMessages.endOn).nullable().default(null),
    /** For a different award: the award asked for, in minor units of the award's currency. */
    proposedAwardMinor: z
      .int(inOurWords(variationRequestMessages.amount))
      .min(1, inOurWords(variationRequestMessages.amount))
      .max(MAX_AMOUNT_MINOR, inOurWords(variationRequestMessages.amount))
      .nullable()
      .default(null),
  })
  .superRefine((input, ctx) => {
    const { kind } = input;
    const refuse = (path: string, message: string) => {
      ctx.addIssue({ code: 'custom', path: [path], message, params: catalogueParams });
    };
    if ((kind === 'time') !== (input.proposedEndOn !== null)) {
      refuse('proposedEndOn', variationRequestMessages.endOn);
    }
    if ((kind === 'report') !== (input.reportId !== null)) {
      refuse('reportId', variationRequestMessages.report);
    }
    if ((kind === 'report') !== (input.proposedDueOn !== null)) {
      refuse('proposedDueOn', variationRequestMessages.dueOn);
    }
    if (kind !== 'amount' && input.proposedAwardMinor !== null) {
      refuse('proposedAwardMinor', variationRequestMessages.amount);
    }
  });

export type VariationRequestInput = z.input<typeof variationRequestInputSchema>;

/**
 * The change an accepted ask led to: a variation of the award, a report's new date or money moved
 * between budget lines. A variation waits until somebody approves it, and may be refused.
 */
export const changeMadeSchema = z.object({
  kind: z.enum(['variation', 'report_date', 'budget']),
  state: z.enum(['waiting', 'made', 'refused']),
});

export type ChangeMade = z.infer<typeof changeMadeSchema>;

/** An ask, as the grantee and staff both read it. */
export const variationRequestSchema = z.object({
  id: idSchema,
  kind: variationRequestKindSchema,
  /** What the organisation calls its kind now. */
  label: z.string(),
  state: stateSchema,
  /** The grantee's words, or what a member wrote down for them. */
  details: z.string(),
  /** The report it is about; null for any other kind, and once the report is taken off the grant. */
  report: z.object({ id: idSchema, title: z.string() }).nullable(),
  proposedDueOn: z.iso.date().nullable(),
  proposedEndOn: z.iso.date().nullable(),
  proposedAwardMinor: z.int().nullable(),
  moves: z.array(budgetMoveSchema),
  /** Written down by a member from a message; the grantee never sees one of these. */
  logged: z.boolean(),
  /** Who asked: a name for staff; for the grantee, null where it was the caller. For a logged one, the member who wrote it down. */
  by: z.string().nullable(),
  requestedAt: z.iso.datetime(),
  /** The funder's answer, once there is one. */
  reply: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  /** The variation of the award made from it, for staff; always null for the grantee. */
  variationId: idSchema.nullable(),
  /** The change it led to, for staff; always null for the grantee. */
  change: changeMadeSchema.nullable(),
  /** The message it was asked in, for staff; always null for the grantee. */
  askedIn: askedInSchema.nullable(),
});

export type VariationRequest = z.infer<typeof variationRequestSchema>;

/** The asks one message made, the first first, and those saved together in the order of their kinds. */
export function inOrder(asks: readonly VariationRequest[]): VariationRequest[] {
  const kinds = Object.keys(variationRequestKinds);
  return [...asks].sort(
    (a, b) =>
      a.requestedAt.localeCompare(b.requestedAt) || kinds.indexOf(a.kind) - kinds.indexOf(b.kind),
  );
}

const openReportSchema = z.object({ id: idSchema, title: z.string(), dueOn: z.iso.date() });

export const variationRequestListSchema = z.object({
  /** Whether a new ask can be made now: a released award that is not closed. */
  open: z.boolean(),
  /** Whether the caller may ask (the applicant or a colleague who may submit); staff see true. */
  mayAsk: z.boolean(),
  /** The award now and its currency, for the amount field; null with no released award. */
  award: z.object({ amountMinor: z.int(), currency: currencySchema }).nullable(),
  /** The kinds of change the organisation takes asks for. */
  kinds: z.array(changeKindSchema),
  /** The reports not sent yet, whose date can still move. */
  reports: z.array(openReportSchema),
  requests: z.array(variationRequestSchema),
});

export type VariationRequestList = z.infer<typeof variationRequestListSchema>;

export const answerVariationRequestSchema = z
  .strictObject({
    outcome: z.enum(['accepted', 'declined']),
    /** What the grantee reads. One they asked for on the form always gets a reply; one logged from a message may go without. */
    reply: writing(2000, variationRequestMessages.reply, variationRequestMessages.replyTooLong)
      .nullable()
      .default(null),
    /** Whether accepting it makes the change now: the report's date, the budget, or a variation for approval. */
    make: z.boolean().default(false),
    /** The variation of the award already made for it, if staff made one. */
    variationId: idSchema.nullable().default(null),
  })
  .refine(({ make, variationId }) => !make || variationId === null, {
    ...inOurWords(variationRequestMessages.makeOrLink),
    path: ['variationId'],
  });

export type AnswerVariationRequest = z.input<typeof answerVariationRequestSchema>;

const summary = writing(
  1000,
  variationRequestMessages.summary,
  variationRequestMessages.summaryTooLong,
);

/** One thing a message asks for, as a member writes it down. */
export const loggedChangeInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('report'),
    reportId: idSchema,
    dueOn: day(variationRequestMessages.dueOn),
  }),
  z.strictObject({ kind: z.literal('time'), endsOn: day(variationRequestMessages.finishOn) }),
  z
    .strictObject({
      kind: z.literal('budget'),
      moves: z.array(budgetMoveSchema).max(MAX_BUDGET_MOVES),
      /** In words, for a grant whose budget has no lines to choose from. */
      summary: summary.nullable().default(null),
    })
    .refine(({ moves, summary: words }) => moves.length > 0 || words !== null, {
      ...inOurWords(variationRequestMessages.moves),
      path: ['moves'],
    }),
  z.strictObject({
    kind: z.literal('amount'),
    awardMinor: z
      .int(inOurWords(variationRequestMessages.newAward))
      .min(1, inOurWords(variationRequestMessages.newAward))
      .max(MAX_AMOUNT_MINOR, inOurWords(variationRequestMessages.newAward)),
  }),
  z.strictObject({ kind: z.literal('other'), summary }),
]);

export type LoggedChangeInput = z.input<typeof loggedChangeInputSchema>;

/** One as it is once checked, with what was left out filled in. */
export type LoggedChange = z.output<typeof loggedChangeInputSchema>;

/** Everything a message asks for, saved together and answered one by one. */
export const logChangesInputSchema = z.strictObject({
  changes: z
    .array(loggedChangeInputSchema)
    .min(1, inOurWords(variationRequestMessages.nothingLogged))
    .max(10),
});

export type LogChangesInput = z.input<typeof logChangesInputSchema>;

/** What a member chooses from as they write down what a message asks for. */
export const changeOptionsSchema = z.object({
  /** Whether the grant can change: a released award that is not closed. */
  open: z.boolean(),
  kinds: z.array(changeKindSchema),
  currency: currencySchema,
  awardMinor: z.int().nullable(),
  /** The day the grant ends as agreed now. */
  endsOn: z.iso.date().nullable(),
  reports: z.array(openReportSchema),
  budgetLines: z.array(
    budgetLineNameSchema.extend({
      amountMinor: z.int(),
      /** What has not been spent, as far as anybody has recorded. */
      leftMinor: z.int(),
    }),
  ),
});

export type ChangeOptions = z.infer<typeof changeOptionsSchema>;

/** An ask waiting for staff, across the funder's grants. */
export const variationRequestQueueSchema = z.object({
  requests: z.array(
    z.object({
      id: idSchema,
      submissionId: idSchema,
      grant: z.string(),
      kind: variationRequestKindSchema,
      label: z.string(),
      requestedAt: z.iso.datetime(),
    }),
  ),
});

export type VariationRequestQueue = z.infer<typeof variationRequestQueueSchema>;

const apply = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
} as const;

const mine = z.strictObject({ applicationId: idSchema });

export const listApplicantVariationRequests = defineRoute({
  ...apply,
  method: 'GET',
  path: '/portal/applications/:applicationId/variation-requests',
  summary: "List a grant's asks to change it, and whether the caller may ask",
  params: mine,
  responses: { 200: variationRequestListSchema },
});

export const askForVariation = defineRoute({
  ...apply,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/variation-requests',
  summary: 'Ask the funder to change a grant: more time, moving money, the award or another change',
  params: mine,
  body: variationRequestInputSchema,
  responses: { 200: variationRequestListSchema },
});

export const withdrawVariationRequest = defineRoute({
  ...apply,
  method: 'DELETE',
  path: '/portal/applications/:applicationId/variation-requests/:requestId',
  summary: 'Withdraw an ask to change a grant that the funder has not answered',
  params: z.strictObject({ applicationId: idSchema, requestId: idSchema }),
  responses: { 200: variationRequestListSchema },
});

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

export const listVariationRequests = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/variation-requests',
  summary: "List a grant's asks from the grantee to change it",
  params: z.strictObject({ submissionId: idSchema }),
  responses: { 200: variationRequestListSchema },
});

export const answerVariationRequest = defineRoute({
  ...read,
  permission: 'grants.decisions.record',
  method: 'POST',
  path: '/console/submissions/:submissionId/variation-requests/:requestId',
  summary: "Accept or decline a grantee's ask to change their grant, with a reply they read",
  params: z.strictObject({ submissionId: idSchema, requestId: idSchema }),
  body: answerVariationRequestSchema,
  responses: { 200: variationRequestListSchema },
});

export const withdrawLoggedChange = defineRoute({
  ...read,
  permission: 'grants.decisions.record',
  method: 'DELETE',
  path: '/console/submissions/:submissionId/variation-requests/:requestId',
  summary: 'Take back a change logged from a message by mistake, before it is answered',
  params: z.strictObject({ submissionId: idSchema, requestId: idSchema }),
  responses: { 200: variationRequestListSchema },
});

export const getChangeOptions = defineRoute({
  ...read,
  permission: 'grants.decisions.record',
  method: 'GET',
  path: '/console/submissions/:submissionId/change-options',
  summary: 'Read the kinds of change a grant can have, with its open reports and budget lines',
  params: z.strictObject({ submissionId: idSchema }),
  responses: { 200: changeOptionsSchema },
});

export const logChanges = defineRoute({
  ...read,
  permission: 'grants.decisions.record',
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/messages/:messageId/changes',
  summary: 'Write down what a message from a grantee asks to change, one or more things at once',
  params: z.strictObject({ submissionId: idSchema, messageId: idSchema }),
  body: logChangesInputSchema,
  responses: { 200: variationRequestListSchema },
});

export const getChangeKinds = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/change-kinds',
  summary: 'Read what the organisation calls each kind of change to a grant, and which it uses',
  responses: { 200: savedChangeKindsSchema },
});

export const setChangeKinds = defineRoute({
  ...read,
  permission: 'grants.programmes.manage',
  method: 'PUT',
  refusesStale: true,
  path: '/console/change-kinds',
  summary: 'Rename the kinds of change to a grant, or stop using some',
  body: changeKindsInputSchema,
  responses: { 200: savedChangeKindsSchema },
});

export const listWaitingVariationRequests = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/variation-requests',
  summary: "List grantees' asks to change their grants that wait for an answer",
  responses: { 200: variationRequestQueueSchema },
});

export const variationRequestRoutes = {
  listApplicantVariationRequests,
  askForVariation,
  withdrawVariationRequest,
  listVariationRequests,
  answerVariationRequest,
  withdrawLoggedChange,
  getChangeOptions,
  logChanges,
  getChangeKinds,
  setChangeKinds,
  listWaitingVariationRequests,
};
