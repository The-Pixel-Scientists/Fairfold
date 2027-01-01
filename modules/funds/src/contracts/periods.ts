// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The periods an organisation plans in: financial years, or whatever it
// uses. Two never share a day, so a payment falls in one at most. Closing a
// period keeps its budgets as they were.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { fundsMessages, says } from './messages.ts';
import { dateSchema, line, timestampSchema } from './schemas.ts';

const day = (message: (typeof fundsMessages)[keyof typeof fundsMessages]) =>
  z
    .string()
    .refine((value) => dateSchema.safeParse(value).success, says(message))
    .refine((value) => value >= '2000-01-01' && value < '2101-01-01', says(message));

export const periodInputSchema = z
  .strictObject({
    name: line(80, fundsMessages.periodName),
    startsOn: day(fundsMessages.periodStart),
    endsOn: day(fundsMessages.periodEnd),
  })
  .refine((period) => period.endsOn >= period.startsOn, {
    ...says(fundsMessages.periodEnd),
    path: ['endsOn'],
  });

export type PeriodInput = z.infer<typeof periodInputSchema>;

export const periodSchema = z.object({
  id: idSchema,
  name: z.string(),
  startsOn: dateSchema,
  endsOn: dateSchema,
  closedAt: timestampSchema.nullable(),
  updatedAt: timestampSchema,
  /** Whether the funder's today falls in it. */
  current: z.boolean(),
});

export type Period = z.infer<typeof periodSchema>;

/** Latest first. */
export const periodListSchema = z.object({ periods: z.array(periodSchema) });

export type PeriodList = z.infer<typeof periodListSchema>;
