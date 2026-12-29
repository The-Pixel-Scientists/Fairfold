// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The first page, and the figures (ADR 0081). The first page counts only
// cases the member can open. The figures count every case and carry numbers
// alone, for whoever may see totals; they open nothing.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { appointmentSchema, caseSummarySchema, outcomeResults } from './cases.ts';
import { codeSchema, dateSchema, personSchema } from './schemas.ts';

const count = z.int().min(0);

const ofCase = z.strictObject({ id: idSchema, reference: z.string(), clientName: z.string() });

export const caseOverviewSchema = z.strictObject({
  /** Referrals nobody has decided about, and people waiting to start. */
  toDecide: z.array(caseSummarySchema),
  toDecideCount: count,
  waitingCount: count,
  openCount: count,
  mineCount: count,
  lateCount: count,
  seriousCount: count,
  /** Referrals from a form that no one has taken in, for a member who may read them. */
  formCount: count,
  copiesWaiting: z.array(ofCase.extend({ dueOn: dateSchema })),
  /** The member's own actions, those due soonest first. */
  actions: z.array(
    z.strictObject({
      id: idSchema,
      title: z.string(),
      dueOn: dateSchema.nullable(),
      case: ofCase,
    }),
  ),
  actionCount: count,
  /** The member's own appointments in the next 7 days, and any earlier ones nobody has settled. */
  appointments: z.array(appointmentSchema.omit({ reminder: true }).extend({ case: ofCase })),
  /** Cases in the member's caseload past a limit their service sets. */
  late: z.array(caseSummarySchema),
});

export type CaseOverview = z.infer<typeof caseOverviewSchema>;

export const figureMonths = [12, 24, 36] as const;

export const caseFiguresQuerySchema = z.strictObject({
  months: z.enum(['12', '24', '36']).optional(),
  serviceId: idSchema.optional(),
});

export type CaseFiguresQuery = z.infer<typeof caseFiguresQuerySchema>;

const monthSchema = z.string().regex(/^\d{4}-\d{2}$/);

export const caseFiguresSchema = z.strictObject({
  services: z.array(personSchema),
  months: z.array(
    z.strictObject({
      month: monthSchema,
      referred: count,
      opened: count,
      closed: count,
      declined: count,
      /** As they stood at the end of the month, or today for this one. */
      waiting: count,
      open: count,
      /** The middle wait from referral to opening, in days, of those opened; null with none. */
      waitDays: z.number().min(0).nullable(),
    }),
  ),
  /** Open cases at the end of each month in each caseload, the fullest first. */
  caseloads: z.array(
    z.strictObject({
      id: idSchema,
      kind: z.enum(['member', 'team']),
      name: z.string().nullable(),
      byMonth: z.array(count),
    }),
  ),
  sources: z.array(z.strictObject({ code: codeSchema, count })),
  endReasons: z.array(z.strictObject({ code: codeSchema, count })),
  outcomes: z.array(
    z.strictObject({
      id: idSchema,
      name: z.string(),
      results: z.strictObject(
        Object.fromEntries(outcomeResults.map((result) => [result, count])) as Record<
          (typeof outcomeResults)[number],
          typeof count
        >,
      ),
    }),
  ),
});

export type CaseFigures = z.infer<typeof caseFiguresSchema>;
