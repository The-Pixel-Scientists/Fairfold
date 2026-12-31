// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the Activities landing page shows first: how the work stands, and
// what someone should look at. Each count is the length of a list the
// member can open.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { currencyTotalsSchema } from './figures.ts';
import { projectMonthSchema } from './projects.ts';
import { dateSchema } from './schemas.ts';

export const comingKinds = ['milestone', 'payment', 'contract'] as const;

export type ComingKind = (typeof comingKinds)[number];

export const comingKindLabels: Readonly<Record<ComingKind, string>> = {
  milestone: 'Milestone',
  payment: 'Payment to a supplier',
  contract: 'Contract ends',
};

/** Something with a day to it, late or coming up. */
export const comingSchema = z.object({
  kind: z.enum(comingKinds),
  id: idSchema,
  /** The project's id for a milestone, and the contract's for the others. */
  recordId: idSchema,
  title: z.string(),
  about: z.string(),
  on: dateSchema,
  late: z.boolean(),
  amountMinor: z.int().nullable(),
  currency: currencySchema.nullable(),
});

export type Coming = z.infer<typeof comingSchema>;

export const dcaOverviewSchema = z.object({
  openProjects: z.int(),
  /** Every open project's figures, one for each currency. */
  totals: z.array(currencyTotalsSchema),
  /** Spent and falling due on open projects, the organisation's own currency only. */
  currency: currencySchema,
  months: z.array(projectMonthSchema),
  todo: z.object({
    projectsLate: z.int(),
    projectsOver: z.int(),
    projectsUnbudgeted: z.int(),
    projectsUnreported: z.int(),
    purchasesQuoting: z.int(),
    purchasesWaiting: z.int(),
    /** With a supplier approved and no contract recorded. */
    purchasesApproved: z.int(),
    contractsEnding: z.int(),
    contractsOver: z.int(),
    contractsLate: z.int(),
    /** With less approval than the buying rules ask for at their value now. */
    contractsUnapproved: z.int(),
  }),
  /** Late first, then what falls in the next `warnDays` days, soonest first; up to 12. */
  coming: z.array(comingSchema),
  warnDays: z.int(),
});

export type DcaOverview = z.infer<typeof dcaOverviewSchema>;
