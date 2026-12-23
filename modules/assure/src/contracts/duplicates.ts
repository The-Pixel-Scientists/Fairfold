// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Duplicate flags (ADR 0025, ADR 0031). A flag asks staff to look at two
// parties that may be one, by the signal that raised it, under party's
// matching rules. It is advisory: it never blocks a submission, and never
// links, merges or rejects anyone. Applicants never see one. Two payees with
// one bank account raise a flag as well (ADR 0043): Payments compares the
// details by fingerprint, and a flag says only which two records they are.
//
// `assure.duplicates.review` lists flags and dismisses one with a reason
// (`assure.duplicate_flag.dismissed`). A dismissed flag answers 409.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { assureMessages } from './messages.ts';
import { choice, timestampSchema } from './schemas.ts';

export const duplicateSignals = [
  'shared_bank_details',
  'shared_identifier',
  'similar_name',
  'shared_contact_point',
] as const;

export const flagDismissReasons = [
  'different_organisation',
  'different_person',
  'related_but_separate',
  'duplicate_allowed',
  'shared_account',
] as const;

/** The reasons a flag can be dismissed for, by what raised it. */
export const reasonsFor = (
  signal: (typeof duplicateSignals)[number],
): readonly (typeof flagDismissReasons)[number][] =>
  signal === 'shared_bank_details'
    ? ['shared_account', 'related_but_separate', 'duplicate_allowed']
    : flagDismissReasons.filter((reason) => reason !== 'shared_account');

const namedPartySchema = z.strictObject({
  kind: z.enum(['organisation', 'person']),
  name: z.string(),
});

/** `applicationId` and `otherApplicationId` are set when an application raised the flag. */
export const duplicateFlagSchema = z.strictObject({
  id: idSchema,
  partyId: idSchema,
  otherPartyId: idSchema,
  applicationId: idSchema.nullable(),
  otherApplicationId: idSchema.nullable(),
  signal: z.enum(duplicateSignals),
  /** Who the other record is, on a flag for shared bank details, which CRM's own list never shows. */
  otherParty: namedPartySchema.nullable(),
  raisedAt: timestampSchema,
  dismissal: z
    .strictObject({
      reason: z.enum(flagDismissReasons),
      dismissedAt: timestampSchema,
      /** The dismissing membership. */
      dismissedBy: idSchema,
    })
    .nullable(),
});

export type DuplicateFlag = z.infer<typeof duplicateFlagSchema>;

export const duplicateFlagListSchema = z.strictObject({ flags: z.array(duplicateFlagSchema) });

export const flagDismissalInputSchema = z.strictObject({
  reason: choice(flagDismissReasons, assureMessages.flagReason),
});

/** The most pairs the list of shared bank details shows at once. */
export const MAX_SHARED = 500;

const sharerSchema = namedPartySchema.extend({ id: idSchema });

export const sharedBankDetailsSchema = z.strictObject({
  pairs: z.array(
    z.strictObject({
      flag: duplicateFlagSchema,
      party: sharerSchema,
      otherParty: sharerSchema,
      /** When the second of the two came to have the account. */
      since: timestampSchema,
    }),
  ),
  /** Whether more payees share an account than the list shows. */
  truncated: z.boolean(),
});

export type SharedBankDetailsList = z.infer<typeof sharedBankDetailsSchema>;

const review = {
  audience: 'console',
  module: 'assure',
  scope: 'tenant',
  permission: 'assure.duplicates.review',
} as const;

export const listApplicationDuplicateFlags = defineRoute({
  ...review,
  method: 'GET',
  path: '/console/applications/:applicationId/duplicate-flags',
  summary: "List an application's duplicate flags, newest first",
  params: z.strictObject({ applicationId: idSchema }),
  responses: { 200: duplicateFlagListSchema },
});

export const listPartyDuplicateFlags = defineRoute({
  ...review,
  method: 'GET',
  path: '/console/parties/:partyId/duplicate-flags',
  summary: "List an organisation's or person's duplicate flags, newest first",
  params: z.strictObject({ partyId: idSchema }),
  responses: { 200: duplicateFlagListSchema },
});

export const dismissDuplicateFlag = defineRoute({
  ...review,
  method: 'POST',
  path: '/console/duplicate-flags/:flagId/dismissal',
  summary: 'Dismiss a duplicate flag, with a reason from the list',
  params: z.strictObject({ flagId: idSchema }),
  body: flagDismissalInputSchema,
  responses: { 200: duplicateFlagSchema },
});

export const listSharedBankDetails = defineRoute({
  ...review,
  method: 'GET',
  path: '/console/shared-bank-details',
  summary: 'List the payees whose bank details are also held for another payee, newest first',
  responses: { 200: sharedBankDetailsSchema },
});

export const duplicateRoutes = {
  listApplicationDuplicateFlags,
  listPartyDuplicateFlags,
  dismissDuplicateFlag,
  listSharedBankDetails,
} as const;
