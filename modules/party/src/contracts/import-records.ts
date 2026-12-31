// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records an import finds again (ADR 0067): what crm compares a file's row
// with, and the staff change it makes of the ones that differ, in the
// caller's tenant transaction. A change stands under `crm.imports.run`,
// which party asks the database about again, as a staff create does. It never
// changes an email address or an identifier a record already holds,
// and never verifies one. The answers hold personal data and go to no log.

import type { Id } from '@pixel-scientists/domain';
import type { CustomValues } from '@pixel-scientists/domain/platform';

import type { IdentifierInput } from './identifiers.ts';
import type { OrganisationInput, PersonChange } from './inputs.ts';
import type { PartyKind } from './lists.ts';
import type { OrganisationDetailsInput } from './records.ts';

export interface ExistingOrganisation {
  readonly kind: 'organisation';
  readonly id: Id;
  /** Whether the record can change: false once merged or erased. */
  readonly open: boolean;
  readonly details: Omit<OrganisationInput, 'identifiers' | 'website'> & {
    readonly website: string;
  };
  readonly identifiers: readonly IdentifierInput[];
  /** The stored values of the funder's own fields. */
  readonly own: CustomValues;
}

export interface ExistingPerson {
  readonly kind: 'person';
  readonly id: Id;
  readonly open: boolean;
  readonly details: {
    readonly givenName: string;
    readonly familyName: string;
    readonly email: string | null;
    readonly phone: string;
  };
  readonly own: CustomValues;
}

export type ExistingParty = ExistingOrganisation | ExistingPerson;

/** What an import changes of a record; what is left out stays as it is. */
export type PartyImportChange = {
  readonly id: Id;
  /** The funder's own fields, already read as their kinds. */
  readonly own?: CustomValues;
} & (
  | {
      readonly kind: 'organisation';
      /** Every detail, as it should read after the change. */
      readonly details?: OrganisationDetailsInput;
      /** An identifier of a type the organisation does not hold yet, added unverified. */
      readonly identifier?: IdentifierInput;
    }
  | { readonly kind: 'person'; readonly details?: PersonChange }
);

/** The columns a change touched, for the caller's audit events; `closed` for a merged or erased record. */
export type PartyImportOutcome =
  | 'closed'
  | {
      /** Columns such as `organisation.name`, for party's `updated` action. */
      readonly updated: readonly string[];
      /** Whether an identifier was added, for `party.identifier.added`. */
      readonly identifierAdded: boolean;
    };

export interface PartyImportRecords<Tx> {
  /** The records of one kind among `ids`; one of the other kind, or not in the tenant, is left out. */
  existing(tx: Tx, kind: PartyKind, ids: readonly Id[]): Promise<readonly ExistingParty[]>;
  /**
   * When each value was last changed other than by an import, by record and
   * then by column, as `phone` or `custom.region`. A value an import wrote
   * last, or that has never changed, is left out.
   */
  changedByHand(
    tx: Tx,
    kind: PartyKind,
    ids: readonly Id[],
  ): Promise<ReadonlyMap<Id, ReadonlyMap<string, string>>>;
  /**
   * One record, locked until the transaction ends, so what the caller compared is still what it
   * changes. Undefined for a record of the other kind, or not in the tenant.
   */
  held(tx: Tx, kind: PartyKind, id: Id): Promise<ExistingParty | undefined>;
  /** Changes the record and keeps its value history. It writes no audit event; the caller does. */
  change(
    tx: Tx,
    change: PartyImportChange,
    by: { readonly membershipId: Id },
  ): Promise<PartyImportOutcome>;
}
