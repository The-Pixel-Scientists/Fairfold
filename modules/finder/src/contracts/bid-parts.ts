// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The row a bid has in a list, which a funder's page and a fund's page show too.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { currencySchema, dateSchema, memberSchema, minorSchema, nameSchema } from './schemas.ts';
import { stageLabelSchema } from './setup.ts';

export const bidSummarySchema = z.strictObject({
  id: idSchema,
  title: z.string(),
  funder: nameSchema,
  fund: nameSchema.nullable(),
  stage: stageLabelSchema,
  owner: memberSchema,
  currency: currencySchema,
  askedMinor: minorSchema.nullable(),
  awardedMinor: minorSchema.nullable(),
  deadlineOn: dateSchema.nullable(),
  expectedOn: dateSchema.nullable(),
  sentOn: dateSchema.nullable(),
  decidedOn: dateSchema.nullable(),
  /** Days until the funder must have it, below 0 once that has passed. Null unless it is being prepared. */
  daysLeft: z.int().nullable(),
});
export type BidSummary = z.infer<typeof bidSummarySchema>;
