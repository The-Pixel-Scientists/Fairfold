// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Legal holds (#398, ADR 0070). A member of staff holds everything about one
// person because a claim, an investigation or a regulator needs it. While a
// hold is open nobody can erase the person and the retention sweep leaves
// their requests and form responses alone. Each hold has a date to look at
// it again. Passing that date ends nothing: somebody lifts the hold, and a
// lifted one stays lifted. `privacy.holds.manage` does all of it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import { privacyMessages as m } from './messages.ts';
import { choice, cursorSchema, dateSchema, paragraphs, timestampSchema } from './schemas.ts';

export const holdReasons = [
  'legal_claim',
  'investigation',
  'regulator',
  'safeguarding',
  'other',
] as const;

export const holdStates = ['open', 'review_due', 'lifted'] as const;

const shape = {
  reason: choice(holdReasons, m.holdReason),
  /** What it is about, for the next person to read; may be empty. */
  details: paragraphs(2000),
  /** The day to look at it again, after today in the tenant's time zone. */
  reviewOn: dateSchema,
};

export const legalHoldInputSchema = z.strictObject({ personId: idSchema, ...shape });

export type LegalHoldInput = z.infer<typeof legalHoldInputSchema>;

/** A hold keeps its person; lift it and place another to change them. */
export const legalHoldUpdateSchema = z.strictObject(shape);

export type LegalHoldUpdate = z.infer<typeof legalHoldUpdateSchema>;

export const legalHoldSchema = z.strictObject({
  id: idSchema,
  personId: idSchema,
  /** Null where the record gives none. */
  personName: z.string().nullable(),
  reason: z.enum(holdReasons),
  details: z.string(),
  reviewOn: dateSchema,
  /** Open, open with its review date reached, or lifted. */
  state: z.enum(holdStates),
  placedAt: timestampSchema,
  placedBy: idSchema,
  liftedAt: timestampSchema.nullable(),
  liftedBy: idSchema.nullable(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type LegalHold = z.infer<typeof legalHoldSchema>;

export const legalHoldQuerySchema = z.strictObject({
  /** `open` includes those due a review. */
  state: z.enum(holdStates).optional(),
  personId: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type LegalHoldQuery = z.infer<typeof legalHoldQuerySchema>;

/** The soonest review first; lifted ones last. */
export const legalHoldPageSchema = z.strictObject({
  holds: z.array(
    legalHoldSchema.omit({ details: true, placedBy: true, liftedBy: true, updatedAt: true }),
  ),
  nextCursor: cursorSchema.nullable(),
});

const manage = {
  audience: 'console',
  module: 'privacy',
  permission: 'privacy.holds.manage',
  scope: 'tenant',
} as const;

const hold = { params: z.strictObject({ holdId: idSchema }) } as const;

export const listLegalHolds = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/legal-holds',
  summary: 'List legal holds, the soonest review first, a page at a time',
  query: legalHoldQuerySchema,
  responses: { 200: legalHoldPageSchema },
});

export const placeLegalHold = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/legal-holds',
  summary: 'Hold everything about a person until somebody lifts it',
  body: legalHoldInputSchema,
  responses: { 201: legalHoldSchema },
});

export const getLegalHold = defineRoute({
  ...manage,
  ...hold,
  method: 'GET',
  path: '/console/legal-holds/:holdId',
  summary: 'Read a legal hold',
  responses: { 200: legalHoldSchema },
});

export const getLegalHoldHistory = defineRoute({
  ...manage,
  ...hold,
  method: 'GET',
  path: '/console/legal-holds/:holdId/history',
  summary: 'Read the changes to a legal hold, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const updateLegalHold = defineRoute({
  ...manage,
  ...hold,
  method: 'PUT',
  refusesStale: true,
  path: '/console/legal-holds/:holdId',
  summary: "Change an open hold's reason, details or review date",
  body: legalHoldUpdateSchema,
  responses: { 200: legalHoldSchema },
});

export const liftLegalHold = defineRoute({
  ...manage,
  ...hold,
  method: 'POST',
  idempotent: true,
  path: '/console/legal-holds/:holdId/lifting',
  summary: 'Lift a legal hold, so the person can be erased and their records age again',
  responses: { 200: legalHoldSchema },
});

export const legalHoldRoutes = {
  listLegalHolds,
  placeLegalHold,
  getLegalHold,
  getLegalHoldHistory,
  updateLegalHold,
  liftLegalHold,
} as const;
