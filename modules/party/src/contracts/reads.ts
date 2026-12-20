// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reads of party's records for one other module each (ADR 0016, ADR 0017),
// in the caller's tenant transaction, so row-level security keeps every
// answer in the tenant. Each states the permission it stands under, which the
// caller's route checks (or, for a job, the request that queued it held), and
// each returned field's class in the classification map's levels. None writes
// an audit event: the caller writes its own.

import { idSchema, type Id } from '@pixel-scientists/domain';
import type { Classification } from '@pixel-scientists/domain/forms';
import type { Permission } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { consentSchema } from './answers.ts';
import { partyKindSchema } from './lists.ts';

/** The permission a read stands under, and the class of each field it returns. */
export interface ReadTerms<T> {
  readonly permission: Permission;
  readonly classification: { readonly [K in keyof T]-?: Classification };
}

/** One consent choice as it was recorded, with the funder's name for its purpose now. */
export const consentHistoryEntrySchema = z.strictObject({
  ...consentSchema.shape,
  purposeLabel: z.string(),
});

export type ConsentHistoryEntry = z.infer<typeof consentHistoryEntrySchema>;

/** For privacy's consent history route, whose handler writes `privacy.consent_history.viewed`. */
export const consentHistoryTerms = {
  permission: 'privacy.requests.manage',
  classification: {
    purpose: 'personal',
    purposeLabel: 'personal',
    channel: 'personal',
    state: 'personal',
    privacyNoticeVersion: 'personal',
    recordedAt: 'personal',
  },
} as const satisfies ReadTerms<ConsentHistoryEntry>;

/** `Ctx` is the caller's request context: its tenant transaction and session. */
export interface PartyConsentHistory<Ctx> {
  /** Every choice the person made, oldest first. Null for an id that is not a person in the tenant. */
  consentHistory(ctx: Ctx, personId: Id): Promise<ConsentHistoryEntry[] | null>;
}

/** A party's name: an organisation's name, or a person's given and family names joined by a space. */
export const partyNameSchema = z.strictObject({
  partyId: idSchema,
  kind: partyKindSchema,
  name: z.string().min(1),
});

export type PartyName = z.infer<typeof partyNameSchema>;

/** For assure's screening, run by a member with `assure.screening.run` or by the job they queued. */
export const partyNamesTerms = {
  permission: 'assure.screening.run',
  classification: { partyId: 'internal', kind: 'internal', name: 'personal' },
} as const satisfies ReadTerms<PartyName>;

/**
 * Names only, readable by the worker: ids in, names out. Names never reach a
 * job payload, a log line, an audit value or an error.
 */
export interface PartyNames<Tx> {
  /**
   * The party's own name and, for an organisation, the names of its current
   * `contact_for` people. A person with no name yet gives no entry. Null
   * when the tenant has no such party.
   */
  names(tx: Tx, partyId: Id): Promise<readonly PartyName[] | null>;
}
