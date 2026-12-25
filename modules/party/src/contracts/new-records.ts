// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records staff add that do not exist yet, for crm's import and for adding
// one by hand (ADR 0025): party's duplicate check for such a record and its
// staff create, in the caller's tenant transaction. An import stands under
// `crm.imports.run`, which crm's routes check, as did the request that
// queued its parse job; a record added by hand stands under
// `crm.records.manage`. The party server re-validates every record with the
// schema below.

import type { Id } from '@pixel-scientists/domain';
import { emailSchema } from '@pixel-scientists/domain/auth';
import { z } from 'zod';

import { organisationInputSchema, profileInputSchema } from './inputs.ts';
import type { DuplicateCandidate } from './merge.ts';
import type { ReadTerms } from './reads.ts';

/**
 * A person staff add: their names, and an email and a phone if they have them.
 * An email left out is said to be null, so nobody is added without one by accident.
 */
export const staffPersonInputSchema = profileInputSchema.extend({ email: emailSchema.nullable() });

export type StaffPersonInput = z.infer<typeof staffPersonInputSchema>;

export const newPartySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('organisation'), input: organisationInputSchema }),
  z.strictObject({ kind: z.literal('person'), input: staffPersonInputSchema }),
]);

export type NewParty = z.infer<typeof newPartySchema>;

export const newPartyTerms = {
  duplicates: {
    permission: 'crm.imports.run',
    classification: { partyId: 'internal', signals: 'internal' },
  },
  create: { permission: 'crm.imports.run', classification: { id: 'internal' } },
} as const satisfies {
  duplicates: ReadTerms<DuplicateCandidate>;
  create: ReadTerms<{ id: Id }>;
};

/** The permissions a staff create may stand under: an import's, or changing records by hand. */
export const newPartyPermissions = [
  'crm.imports.run',
  'crm.records.manage',
  'passport.profile.manage',
  'finder.bids.manage',
] as const;

export type NewPartyPermission = (typeof newPartyPermissions)[number];

export interface PartyNewRecords<Tx> {
  /**
   * Candidates like a record that does not exist yet, strongest first, by
   * the signals of ADR 0025. A suggestion only: nothing is stored, linked
   * or flagged. Merged and erased parties are never candidates.
   */
  duplicates(tx: Tx, party: NewParty): Promise<readonly DuplicateCandidate[]>;
  /**
   * Creates the record as staff's own and answers its id: identifiers
   * unverified, and no contact link, consent, preference or account. `by`
   * is the session's membership, never a request value, and the permission
   * the caller checked, `crm.imports.run` when left out; the member must
   * still hold it. It writes no audit event; the caller writes party's
   * created action for the new record.
   */
  create(
    tx: Tx,
    party: NewParty,
    by: {
      readonly membershipId: Id;
      readonly permission?: NewPartyPermission;
      /**
       * Set for an API client (ADR 0066), whose own permissions the policy has
       * checked for this request. `membershipId` is then the member who
       * approved its changes, who answers for the record.
       */
      readonly clientId?: Id;
    },
  ): Promise<Id>;
}
