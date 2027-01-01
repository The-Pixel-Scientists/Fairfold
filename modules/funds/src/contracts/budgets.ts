// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Budgets: what each fund plans to spend in each period. A budget is what
// was set for it and every approved move in, less every approved move out,
// so how it got to where it is stays on the record.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { figuresSchema, fundRowSchema } from './funds.ts';
import { fundsMessages } from './messages.ts';
import { periodSchema } from './periods.ts';
import { amount, paragraphs, timestampSchema } from './schemas.ts';

export const budgetInputSchema = z.strictObject({
  amountMinor: amount(fundsMessages.budgetAmount, 0),
  note: paragraphs(1000),
});

export type BudgetInput = z.infer<typeof budgetInputSchema>;

const position = {
  /** What was set, before any move. Null where no budget is set. */
  setMinor: z.int().nullable(),
  /** Approved moves in, less those out. */
  movedMinor: z.int(),
  note: z.string(),
  /** When it was last set; the start of 1970 where it never was. */
  updatedAt: timestampSchema,
  figures: figuresSchema,
};

/** One fund's budget in each period, latest first. */
export const fundBudgetsSchema = z.object({
  currency: currencySchema,
  budgets: z.array(z.object({ period: periodSchema, ...position })),
});

export type FundBudgets = z.infer<typeof fundBudgetsSchema>;

/** Every open fund's budget in one period, with the period before it to plan from. */
export const periodBudgetsSchema = z.object({
  period: periodSchema.nullable(),
  previous: periodSchema.nullable(),
  budgets: z.array(
    z.object({
      fund: fundRowSchema.pick({
        id: true,
        name: true,
        code: true,
        type: true,
        currency: true,
        closedAt: true,
      }),
      ...position,
      /** The figures for the period before, to plan from. */
      previousFigures: figuresSchema.nullable(),
    }),
  ),
});

export type PeriodBudgets = z.infer<typeof periodBudgetsSchema>;
export type PeriodBudget = PeriodBudgets['budgets'][number];

export const budgetParams = z.strictObject({ fundId: idSchema, periodId: idSchema });
