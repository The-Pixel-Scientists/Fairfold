// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the Fund Accounting landing page shows first: where the budgets
// stand in the period, and what someone should look at.

import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { currencyFiguresSchema } from './funds.ts';
import { periodSchema } from './periods.ts';

export const fundsOverviewSchema = z.object({
  /** The period today falls in, or the latest one. Null until one is set up. */
  period: periodSchema.nullable(),
  /** Every open fund's figures in the period, one for each currency. */
  totals: z.array(currencyFiguresSchema),
  openFunds: z.int(),
  todo: z.object({
    /** Awards with no fund, and those whose funds do not add up. */
    awardsUnfunded: z.int(),
    awardsUneven: z.int(),
    fundsOver: z.int(),
    /** More is promised from them than is left. */
    fundsShort: z.int(),
    fundsEnding: z.int(),
    fundsUnbudgeted: z.int(),
    movesWaiting: z.int(),
    /** Charges that are due and not taken. */
    chargesDue: z.int(),
  }),
  /** What came in that no fund has, one for each currency. */
  strayIncome: z.array(
    z.object({ currency: currencySchema, amountMinor: z.int(), gifts: z.int() }),
  ),
  warnDays: z.int(),
});

export type FundsOverview = z.infer<typeof fundsOverviewSchema>;
