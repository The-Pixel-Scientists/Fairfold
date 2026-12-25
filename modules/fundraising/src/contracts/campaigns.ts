// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Campaigns, and the appeals inside them. What a campaign raised is the sum
// of the gifts recorded for it and its appeals, worked out each time.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { keyedSchema, namedSchema, staffSchema } from './gifts.ts';
import { fundraisingMessages, says } from './messages.ts';
import {
  amount,
  dateSchema,
  day,
  inOrder,
  keyOf,
  line,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
} from './schemas.ts';

export const CAMPAIGNS_PAGE_SIZE = 25;

export const campaignInputSchema = z
  .strictObject({
    name: line(200, fundraisingMessages.campaignName),
    /** The campaign an appeal is part of. */
    parentId: idSchema.nullable(),
    kindKey: keyOf(fundraisingMessages.kind),
    summary: paragraphs(4000),
    startsOn: day(fundraisingMessages.firstDay).nullable(),
    endsOn: day(fundraisingMessages.endsOn).nullable(),
    targetMinor: amount(fundraisingMessages.amount).nullable(),
    currency: currencySchema,
    /** The fund its gifts go to unless a gift says otherwise. */
    fundId: idSchema.nullable(),
    leadId: idSchema.nullable(),
  })
  .refine(({ startsOn, endsOn }) => inOrder(startsOn, endsOn), {
    ...says(fundraisingMessages.endsOn),
    path: ['endsOn'],
  });

export type CampaignInput = z.infer<typeof campaignInputSchema>;

export const closeCampaignSchema = z.strictObject({ note: paragraphs(4000) });

export type CloseCampaign = z.infer<typeof closeCampaignSchema>;

export const campaignRowSchema = z.object({
  id: idSchema,
  name: z.string(),
  parent: namedSchema.nullable(),
  kind: keyedSchema,
  startsOn: dateSchema.nullable(),
  endsOn: dateSchema.nullable(),
  currency: currencySchema,
  targetMinor: z.int().nullable(),
  raisedMinor: z.int(),
  /** Pledged or promised, and not yet in. */
  promisedMinor: z.int(),
  gifts: z.int(),
  donors: z.int(),
  lead: staffSchema.nullable(),
  appeals: z.int(),
  /** Its last day has passed and nobody has closed it. */
  over: z.boolean(),
  closedAt: timestampSchema.nullable(),
});

export type CampaignRow = z.infer<typeof campaignRowSchema>;

export const raisedMonthSchema = z.object({ month: z.string(), amountMinor: z.int() });

export const campaignSchema = campaignRowSchema.extend({
  summary: z.string(),
  fund: namedSchema.nullable(),
  closeNote: z.string(),
  children: z.array(campaignRowSchema),
  months: z.array(raisedMonthSchema),
  /** Asked for and still open, at their full amount. */
  asksOpen: z.int(),
  asksMinor: z.int(),
  /** Its currency is fixed, because money is counted under it. */
  counted: z.boolean(),
  createdBy: staffSchema,
  createdAt: timestampSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Campaign = z.infer<typeof campaignSchema>;

export const campaignShows = ['open', 'mine', 'over', 'closed', 'all'] as const;

export type CampaignShow = (typeof campaignShows)[number];

export const campaignShowLabels: Readonly<Record<CampaignShow, string>> = {
  open: 'Open campaigns',
  mine: 'Campaigns I lead',
  over: 'Past their last day',
  closed: 'Closed campaigns',
  all: 'Every campaign',
};

export const campaignQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(campaignShows).default('open'),
  kind: z.string().max(40).default(''),
  page: pageSchema,
});

export type CampaignQuery = z.input<typeof campaignQuerySchema>;

/** The same with every default filled in. */
export type CampaignFilter = z.output<typeof campaignQuerySchema>;

/** Campaigns by first day, latest first, each followed by its appeals. */
export const campaignListSchema = z.object({
  campaigns: z.array(campaignRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type CampaignList = z.infer<typeof campaignListSchema>;
