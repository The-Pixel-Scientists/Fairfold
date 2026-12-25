// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gifts in wills, from the first word of one to the last payment. The
// estate has a name of its own, because the person who left it may never
// have been on the shared record. Money that comes in is a gift.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { keyedSchema, namedSchema, staffSchema, sumSchema, supporterNameSchema } from './gifts.ts';
import { fundraisingMessages } from './messages.ts';
import {
  amount,
  choice,
  dateSchema,
  day,
  keyOf,
  line,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
} from './schemas.ts';
import { legacyOutcomes } from './settings.ts';

export const LEGACIES_PAGE_SIZE = 25;

export const legacyShares = ['residue', 'sum', 'item', 'unknown'] as const;

export type LegacyShare = (typeof legacyShares)[number];

export const legacyShareLabels: Readonly<Record<LegacyShare, string>> = {
  residue: 'A share of what is left',
  sum: 'A set sum of money',
  item: 'A particular thing, such as a house',
  unknown: 'Not known yet',
};

/** What an erasure puts in place of an estate's name. The table's own trigger knows it. */
export const ESTATE_REMOVED = 'Name removed';

export const legacyInputSchema = z.strictObject({
  estateName: line(200, fundraisingMessages.estateName),
  /** The person who left it, where they are on the shared record. */
  donorId: idSchema.nullable(),
  /** The executor or solicitor to write to. */
  contactId: idSchema.nullable(),
  share: choice(legacyShares, fundraisingMessages.share),
  stageKey: keyOf(fundraisingMessages.stage),
  toldOn: day(fundraisingMessages.toldOn),
  estimateMinor: amount(fundraisingMessages.amount).nullable(),
  currency: currencySchema,
  expectedOn: day(fundraisingMessages.expectedOn).nullable(),
  campaignId: idSchema.nullable(),
  fundId: idSchema.nullable(),
  note: paragraphs(4000),
});

export type LegacyInput = z.infer<typeof legacyInputSchema>;

export const legacyRowSchema = z.object({
  id: idSchema,
  estateName: z.string(),
  donor: supporterNameSchema.nullable(),
  contact: supporterNameSchema.nullable(),
  share: z.enum(legacyShares),
  stage: keyedSchema.extend({ outcome: z.enum(legacyOutcomes) }),
  toldOn: dateSchema,
  estimateMinor: z.int().nullable(),
  currency: currencySchema,
  receivedMinor: z.int(),
  expectedOn: dateSchema.nullable(),
  /** The day it was expected has passed and it is still open. */
  late: z.boolean(),
});

export type LegacyRow = z.infer<typeof legacyRowSchema>;

export const legacySchema = legacyRowSchema.extend({
  campaign: namedSchema.nullable(),
  fund: namedSchema.nullable(),
  note: z.string(),
  gifts: z.int(),
  closedOn: dateSchema.nullable(),
  recordedBy: staffSchema,
  recordedAt: timestampSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Legacy = z.infer<typeof legacySchema>;

export const legacyShows = ['open', 'late', 'closed', 'all'] as const;

export type LegacyShow = (typeof legacyShows)[number];

export const legacyShowLabels: Readonly<Record<LegacyShow, string>> = {
  open: 'Open legacies',
  late: 'Expected by now',
  closed: 'Finished',
  all: 'Every legacy',
};

export const legacyQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(legacyShows).default('open'),
  stage: z.string().max(40).default(''),
  donor: idSchema.optional(),
  page: pageSchema,
});

export type LegacyQuery = z.input<typeof legacyQuerySchema>;

/** The same with every default filled in. */
export type LegacyFilter = z.output<typeof legacyQuerySchema>;

export const legacyListSchema = z.object({
  legacies: z.array(legacyRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  /** What the open ones found are thought to be worth, less what has come in. */
  toCome: z.array(sumSchema),
});

export type LegacyList = z.infer<typeof legacyListSchema>;
