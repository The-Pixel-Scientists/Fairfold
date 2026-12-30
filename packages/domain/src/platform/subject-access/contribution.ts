// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each module's `server` exports, beside its warehouse contribution, so
// that subject access and erasure reach every table that holds a person's
// data (ADR 0016, ADR 0027). The platform calls every registered module's,
// including a module switched off for the tenant, since it keeps its data.
// Each runs in the caller's transaction, which carries the tenant: no
// contribution takes a tenant id.

import type { ModuleId } from '../modules.ts';
import type { ErasureCounts } from './erasure.ts';
import type { ErasureKept } from './keep.ts';
import type { SubjectData } from './schemas.ts';

/**
 * Yields the party's rows in each table the module owns, every value with its
 * field's sensitivity: columns from the classification map, reached through
 * its subject paths, and form answers by stable field id with the class the
 * pinned form version gives them.
 */
export interface SubjectDataContribution<M extends ModuleId, Tx> {
  readonly module: M;
  readonly subjectData: (tx: Tx, subjectPartyId: string) => Promise<SubjectData>;
}

/**
 * A party being erased: one of the named party's merge set, with the values
 * the engine read through the party contract as they stood, for matching
 * rows that hold no party id. The values stay in memory: never written to a
 * table, job, log, audit event or result. They are null for an organisation.
 */
export interface ErasureSubject {
  readonly partyId: string;
  readonly givenName: string | null;
  readonly familyName: string | null;
  readonly email: string | null;
  /** The person's account (`auth.user` id), for rows keyed by account. */
  readonly accountId: string | null;
}

/**
 * Anonymises the subjects' personal data in the module's own schema, in
 * place, through the module's approved functions, and never deletes a party
 * another row refers to. It answers how many rows of each table it changed
 * and nothing else; any other result rolls the whole erasure back.
 */
export interface ErasureContribution<M extends ModuleId, Tx> {
  readonly module: M;
  /**
   * Runs before any of the subjects is erased, while a row may still be linked to them: ties to them
   * what only their values show is about them, for `erase` to find.
   */
  readonly link?: (tx: Tx, subjects: readonly ErasureSubject[]) => Promise<void>;
  readonly erase: (tx: Tx, subjects: readonly ErasureSubject[]) => Promise<ErasureCounts>;
  /**
   * What `erase` leaves about these parties because the law says to keep it
   * (ADR 0070): counts and dates by basis, read before or after the erasure
   * as the API's own role, for staff to see before they start one.
   * Left out by a module that keeps nothing.
   */
  readonly kept?: (tx: Tx, partyIds: readonly string[]) => Promise<readonly ErasureKept[]>;
}

/**
 * Whether anything stops these parties being erased today, such as a legal
 * hold (ADR 0070). It also makes anyone placing a hold wait until the
 * caller's transaction ends, so a hold and an erasure never cross.
 */
export type ErasureHold<Tx> = (tx: Tx, partyIds: readonly string[]) => Promise<boolean>;
