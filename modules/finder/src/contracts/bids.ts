// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A bid: what it asks for, the funder's questions and the answers to them,
// its budget, who signed it off, how it went, and the reports due if it was
// won. Its questions, budget and amount are fixed once it has been sent.
// Fairfold sends nothing: somebody sends the bid and says that they have.

import { idSchema } from '@pixel-scientists/domain';
import { fileViewSchema } from '@pixel-scientists/domain/files';
import { rejectionSchema } from '@pixel-scientists/domain/workflow';
import { z } from 'zod';

import { bidSummarySchema } from './bid-parts.ts';
import { finderMessages, says } from './messages.ts';
import {
  choice,
  currencySchema,
  cursorSchema,
  dateSchema,
  line,
  memberSchema,
  minorSchema,
  missingRatesSchema,
  nameSchema,
  optionalLine,
  paragraphs,
  timestampSchema,
  whole,
} from './schemas.ts';
import { stageLabelSchema } from './setup.ts';

const count = z.int().min(0);

export const limitKinds = ['words', 'characters'] as const;
export const MAX_QUESTIONS = 100;
export const MAX_BUDGET_LINES = 200;
export const MAX_ANSWER = 20_000;

const limitSchema = z
  .strictObject({
    kind: choice(limitKinds, finderMessages.choice),
    count: whole(1, 100_000, finderMessages.limit),
  })
  .nullable();
export type Limit = z.infer<typeof limitSchema>;

export const bidQuestionSchema = z.strictObject({
  id: idSchema,
  question: z.string(),
  limit: z.strictObject({ kind: z.enum(limitKinds), count: z.int().min(1) }).nullable(),
  answer: z.string().nullable(),
  ready: z.boolean(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  /** The version of a kept answer it started from, and whether there is a newer one now. */
  from: z
    .strictObject({
      ...nameSchema.shape,
      versionId: idSchema,
      version: z.int().min(1),
      newer: z.boolean(),
    })
    .nullable(),
});
export type BidQuestion = z.infer<typeof bidQuestionSchema>;

const question = paragraphs(1000).refine((value) => value !== '', says(finderMessages.question));
export const newQuestionsSchema = z.strictObject({
  questions: z
    .array(z.strictObject({ question, limit: limitSchema }))
    .min(1)
    .max(MAX_QUESTIONS),
});
export type NewQuestions = z.infer<typeof newQuestionsSchema>;
export const questionUpdateSchema = z
  .strictObject({
    question,
    limit: limitSchema,
    answer: paragraphs(MAX_ANSWER),
    ready: z.boolean(),
    /** The version of a kept answer this one started from. */
    fromVersionId: idSchema.nullable(),
  })
  .refine(({ answer, ready }) => !ready || answer !== '', {
    ...says(finderMessages.readyEmpty),
    path: ['ready'],
  });
export type QuestionUpdate = z.infer<typeof questionUpdateSchema>;

/** Who a line of the budget falls to: this funder, the organisation, or somebody else. */
export const payers = ['funder', 'us', 'others'] as const;
export type Payer = (typeof payers)[number];

export const budgetLineSchema = z.strictObject({
  heading: nameSchema.nullable(),
  what: z.string(),
  year: z.int().min(1).max(10),
  paidBy: z.enum(payers),
  amountMinor: minorSchema,
});
export type BudgetLine = z.infer<typeof budgetLineSchema>;
export const budgetInputSchema = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        headingId: idSchema.nullable(),
        what: line(200, finderMessages.what),
        year: whole(1, 10, finderMessages.year),
        paidBy: choice(payers, finderMessages.choice),
        amountMinor: minorSchema,
      }),
    )
    .max(MAX_BUDGET_LINES),
});
export type BudgetInput = z.infer<typeof budgetInputSchema>;

export const bidNoteSchema = z.strictObject({
  id: idSchema,
  body: z.string(),
  by: z.string().nullable(),
  at: timestampSchema,
});
export type BidNote = z.infer<typeof bidNoteSchema>;
export const bidNoteInputSchema = z.strictObject({
  body: paragraphs(4000).refine((value) => value !== '', says(finderMessages.note)),
});
export type BidNoteInput = z.infer<typeof bidNoteInputSchema>;

export const bidFileSchema = z.strictObject({
  id: idSchema,
  what: z.string(),
  file: fileViewSchema,
  by: z.string().nullable(),
});
export type BidFile = z.infer<typeof bidFileSchema>;
export const bidFileInputSchema = z.strictObject({
  fileId: idSchema,
  what: line(200, finderMessages.fileWhat),
});
export type BidFileInput = z.infer<typeof bidFileInputSchema>;

export const bidReportSchema = z.strictObject({
  id: idSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  name: z.string(),
  dueOn: dateSchema,
  sentOn: dateSchema.nullable(),
  /** Days until it is due, below 0 once that has passed. Null once it is sent. */
  daysLeft: z.int().nullable(),
});
export type BidReport = z.infer<typeof bidReportSchema>;
export const bidReportInputSchema = z.strictObject({
  name: line(200, finderMessages.reportName),
  dueOn: dateSchema,
  sentOn: dateSchema.nullable(),
});
export type BidReportInput = z.infer<typeof bidReportInputSchema>;

/**
 * Where signing off has got to. `changed` is a bid signed off once and
 * altered since, which needs doing again; `turned_back` one an approver
 * sent back.
 */
export const signOffStates = [
  'not_needed',
  'needed',
  'waiting',
  'signed_off',
  'changed',
  'turned_back',
] as const;
export type SignOffState = (typeof signOffStates)[number];

export const signOffSchema = z.strictObject({
  state: z.enum(signOffStates),
  /** Whether the organisation's setting asks for it on this bid. */
  required: z.boolean(),
  /** The newest request there was, whatever became of it. */
  latest: z
    .strictObject({
      askedBy: memberSchema,
      askedAt: timestampSchema,
      askedMinor: minorSchema,
      approvals: count,
      approvalsNeeded: z.int().min(1),
      signedOffBy: z.array(memberSchema),
      closedAt: timestampSchema.nullable(),
    })
    .nullable(),
  /** Whether the reader may sign it off or turn it back now, and take the request back. */
  canDecide: z.boolean(),
  canWithdraw: z.boolean(),
});
export type SignOff = z.infer<typeof signOffSchema>;
export const signOffDecisionSchema = z.discriminatedUnion('outcome', [
  z.strictObject({ outcome: z.literal('sign_off') }),
  z.strictObject({ outcome: z.literal('turn_back'), ...rejectionSchema.shape }),
]);
export type SignOffDecision = z.infer<typeof signOffDecisionSchema>;

/** What stands between a bid and being sent, worked out for whoever is writing it. */
export const bidGaps = [
  'no_amount',
  'over_fund_limit',
  'after_fund_closes',
  'questions_not_ready',
  'answer_too_long',
  'budget_differs',
  'sign_off',
] as const;
export type BidGap = (typeof bidGaps)[number];

export const bidSchema = z.strictObject({
  ...bidSummarySchema.shape,
  summary: z.string().nullable(),
  startsOn: dateSchema.nullable(),
  endsOn: dateSchema.nullable(),
  createdAt: timestampSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  questions: z.array(bidQuestionSchema),
  /** When a question was last added, moved or taken out, which putting them in order sends back. */
  questionsUpdatedAt: timestampSchema,
  budget: z.array(budgetLineSchema),
  /** When the budget was last written, which writing it again sends back. */
  budgetUpdatedAt: timestampSchema,
  signOff: signOffSchema,
  gaps: z.array(z.enum(bidGaps)),
  reason: nameSchema.nullable(),
  feedback: z.string().nullable(),
  learned: z.string().nullable(),
  reports: z.array(bidReportSchema),
  files: z.array(bidFileSchema),
  notes: z.array(bidNoteSchema),
});
export type Bid = z.infer<typeof bidSchema>;

const bidFields = {
  title: line(200, finderMessages.bidTitle),
  // A form sent with no funder chosen sends an empty id, which is refused in words about the funder.
  funderId: z.uuid(says(finderMessages.funder)),
  fundId: idSchema.nullable(),
  ownerId: idSchema,
  summary: paragraphs(4000),
  currency: currencySchema,
  askedMinor: z.int().min(1, says(finderMessages.amountAsked)).nullable(),
  startsOn: dateSchema.nullable(),
  endsOn: dateSchema.nullable(),
  deadlineOn: dateSchema.nullable(),
  expectedOn: dateSchema.nullable(),
} as const;
export const bidInputSchema = z
  .strictObject(bidFields)
  .refine(({ startsOn, endsOn }) => startsOn === null || endsOn === null || startsOn <= endsOn, {
    ...says(finderMessages.projectDates),
    path: ['endsOn'],
  });
export type BidInput = z.infer<typeof bidInputSchema>;

/** How a bid went. Only one that is over has any of it. */
const resultFields = {
  decidedOn: dateSchema.nullable(),
  awardedMinor: minorSchema.nullable(),
  reasonId: idSchema.nullable(),
  feedback: paragraphs(8000),
  learned: paragraphs(4000),
} as const;
export const bidResultSchema = z.strictObject(resultFields);
export type BidResult = z.infer<typeof bidResultSchema>;

/** Moving a bid. The dates and amount a stage needs come with it; the rest are left alone. */
export const bidMoveSchema = z.strictObject({
  stageId: idSchema,
  sentOn: dateSchema.nullable(),
  expectedOn: dateSchema.nullable(),
  ...resultFields,
});
export type BidMove = z.infer<typeof bidMoveSchema>;

/** Which bids to list: open ones by default, being prepared or with the funder. */
export const bidShows = ['open', 'preparing', 'sent', 'won', 'lost', 'dropped', 'all'] as const;
export const bidSorts = ['deadline', 'newest', 'asked'] as const;
export const bidsQuerySchema = z.strictObject({
  search: optionalLine(100).optional(),
  show: choice(bidShows, finderMessages.choice).optional(),
  stage: idSchema.optional(),
  funder: idSchema.optional(),
  owner: idSchema.optional(),
  sort: choice(bidSorts, finderMessages.choice).optional(),
  cursor: cursorSchema.optional(),
});
export type BidsQuery = z.infer<typeof bidsQuerySchema>;
export const bidListSchema = z.strictObject({
  items: z.array(bidSummarySchema),
  total: count,
  nextCursor: cursorSchema.nullable(),
});
export type BidList = z.infer<typeof bidListSchema>;

/** Open bids in columns, one for each stage in use, with the first few of each. */
export const BOARD_COLUMN = 25;
export const boardQuerySchema = z.strictObject({ owner: idSchema.optional() });
export type BoardQuery = z.infer<typeof boardQuerySchema>;
export const boardSchema = z.strictObject({
  columns: z.array(
    z.strictObject({
      stage: stageLabelSchema,
      total: count,
      askedMinor: minorSchema,
      bids: z.array(bidSummarySchema),
    }),
  ),
  currency: currencySchema,
  missingRates: missingRatesSchema,
});
export type Board = z.infer<typeof boardSchema>;

/** The members a bid or a funder can be given to. */
export const ownersSchema = z.strictObject({ owners: z.array(memberSchema) });
