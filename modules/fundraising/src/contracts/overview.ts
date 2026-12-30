// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the Fundraising landing page shows first: what came in, and what
// someone should look at. Each count is the length of a list the member
// can open.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { campaignRowSchema } from './campaigns.ts';
import { keyedSchema } from './gifts.ts';
import { dateSchema } from './schemas.ts';
import { yearSchema } from './years.ts';

export const comingKinds = ['next_step', 'decision', 'pledge', 'legacy', 'campaign_end'] as const;

export type ComingKind = (typeof comingKinds)[number];

export const comingKindLabels: Readonly<Record<ComingKind, string>> = {
  next_step: 'Next step on an ask',
  decision: 'Decision on an ask',
  pledge: 'Pledge due',
  legacy: 'Legacy expected',
  campaign_end: 'Campaign ends',
};

/** Something with a day to it, late or coming up. */
export const comingSchema = z.object({
  kind: z.enum(comingKinds),
  /** The ask, promise, legacy or campaign it is about. */
  recordId: idSchema,
  title: z.string(),
  about: z.string(),
  on: dateSchema,
  late: z.boolean(),
  amountMinor: z.int().nullable(),
  currency: currencySchema.nullable(),
});

export type Coming = z.infer<typeof comingSchema>;

/** Every amount is in the organisation's own currency. */
export const fundraisingOverviewSchema = z.object({
  currency: currencySchema,
  today: dateSchema,
  year: yearSchema,
  /** What came in this financial year, less what was given back in it. */
  raisedMinor: z.int(),
  /** Raised by the same day of the financial year before. */
  lastYearToDateMinor: z.int(),
  gifts: z.int(),
  donors: z.int(),
  newDonors: z.int(),
  /** The same sum for each month of this financial year, with the same month of the year before. */
  months: z.array(z.object({ month: z.string(), amountMinor: z.int(), yearBeforeMinor: z.int() })),
  methods: z.array(z.object({ method: keyedSchema, amountMinor: z.int(), gifts: z.int() })),
  regular: z.object({ givers: z.int(), yearlyMinor: z.int() }),
  pipeline: z.object({ asks: z.int(), amountMinor: z.int(), likelyMinor: z.int() }),
  legacies: z.object({ open: z.int(), toComeMinor: z.int() }),
  giftAid: z.object({ readyGifts: z.int(), readyTaxMinor: z.int() }),
  campaigns: z.array(campaignRowSchema),
  todo: z.object({
    toThank: z.int(),
    thanksLate: z.int(),
    unnamed: z.int(),
    missed: z.int(),
    asksLate: z.int(),
    legaciesLate: z.int(),
    campaignsOver: z.int(),
    unconfirmed: z.int(),
    undeclared: z.int(),
    /** Emails to supporters that did not go. */
    lettersFailed: z.int(),
    /** Payments from a service or a giving site that somebody has to check. */
    paymentsToCheck: z.int(),
    /** Connections to payment services that no longer work. */
    sourcesStopped: z.int(),
  }),
  /** Late first, then what falls in the next `warnDays` days, soonest first; up to 12. */
  coming: z.array(comingSchema),
  warnDays: z.int(),
});

export type FundraisingOverview = z.infer<typeof fundraisingOverviewSchema>;
