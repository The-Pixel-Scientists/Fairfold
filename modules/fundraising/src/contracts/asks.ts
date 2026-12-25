// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The pipeline: money asked of a trust, a company or a major donor, from
// first finding out about them to a yes or a no. Its stages are the
// organisation's own. The likely amount is what is asked for, times how
// likely someone here thinks it is; it is a figure to plan by, not money.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { keyedSchema, namedSchema, staffSchema, supporterNameSchema } from './gifts.ts';
import { fundraisingMessages } from './messages.ts';
import {
  amount,
  dateSchema,
  day,
  keyOf,
  line,
  optionalLine,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
  whole,
} from './schemas.ts';
import { askOutcomes } from './settings.ts';

export const ASKS_PAGE_SIZE = 25;

export const askInputSchema = z.strictObject({
  partyId: idSchema,
  name: line(200, fundraisingMessages.askName),
  kindKey: keyOf(fundraisingMessages.kind),
  stageKey: keyOf(fundraisingMessages.stage),
  /** Null until someone knows how much. */
  amountMinor: amount(fundraisingMessages.amount).nullable(),
  currency: currencySchema,
  likelihood: whole(0, 100, fundraisingMessages.likelihood),
  decisionOn: day(fundraisingMessages.decisionOn).nullable(),
  ownerId: idSchema,
  nextStep: optionalLine(200),
  nextOn: day(fundraisingMessages.nextOn).nullable(),
  campaignId: idSchema.nullable(),
  fundId: idSchema.nullable(),
  note: paragraphs(4000),
});

export type AskInput = z.infer<typeof askInputSchema>;

/** Moves an ask on, from the board or its page. */
export const moveAskSchema = z.strictObject({ stageKey: keyOf(fundraisingMessages.stage) });

export type MoveAsk = z.infer<typeof moveAskSchema>;

export const askRowSchema = z.object({
  id: idSchema,
  name: z.string(),
  party: supporterNameSchema,
  kind: keyedSchema,
  stage: keyedSchema.extend({ outcome: z.enum(askOutcomes) }),
  stageSince: dateSchema,
  amountMinor: z.int().nullable(),
  currency: currencySchema,
  likelihood: z.int(),
  decisionOn: dateSchema.nullable(),
  owner: staffSchema,
  nextStep: z.string(),
  nextOn: dateSchema.nullable(),
  /** Its next step or its decision is past its day. */
  late: z.boolean(),
  receivedMinor: z.int(),
});

export type AskRow = z.infer<typeof askRowSchema>;

export const askSchema = askRowSchema.extend({
  campaign: namedSchema.nullable(),
  fund: namedSchema.nullable(),
  note: z.string(),
  gifts: z.int(),
  promises: z.array(namedSchema),
  /** Its currency is fixed, because money is recorded against it. */
  counted: z.boolean(),
  closedOn: dateSchema.nullable(),
  createdBy: staffSchema,
  createdAt: timestampSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Ask = z.infer<typeof askSchema>;

export const askShows = ['open', 'mine', 'late', 'soon', 'won', 'lost', 'all'] as const;

export type AskShow = (typeof askShows)[number];

export const askShowLabels: Readonly<Record<AskShow, string>> = {
  open: 'Open asks',
  mine: 'Mine, still open',
  late: 'Something is late',
  soon: 'Decided soon',
  won: 'Said yes',
  lost: 'Did not happen',
  all: 'Every ask',
};

export const askQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(askShows).default('open'),
  kind: z.string().max(40).default(''),
  stage: z.string().max(40).default(''),
  owner: idSchema.optional(),
  party: idSchema.optional(),
  campaign: idSchema.optional(),
  page: pageSchema,
});

export type AskQuery = z.input<typeof askQuerySchema>;

/** The same with every default filled in. */
export type AskFilter = z.output<typeof askQuerySchema>;

/** One stage's open asks in the organisation's own currency. */
export const stageTotalSchema = z.object({
  stage: keyedSchema,
  asks: z.int(),
  amountMinor: z.int(),
  /** Each amount times how likely it is. */
  likelyMinor: z.int(),
});

export type StageTotal = z.infer<typeof stageTotalSchema>;

export const askListSchema = z.object({
  asks: z.array(askRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  /** Every open ask the filter found, by stage, in the organisation's own currency. */
  stages: z.array(stageTotalSchema),
  currency: currencySchema,
});

export type AskList = z.infer<typeof askListSchema>;

/** The likely amount of one ask. */
export const likelyOf = (amountMinor: number | null, likelihood: number): number =>
  Math.round(((amountMinor ?? 0) * likelihood) / 100);
