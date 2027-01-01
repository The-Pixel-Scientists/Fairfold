// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables fellowships use (migration 0403), and what they read of an
// application and its award. Inserts take `tenant_id` from
// `app.current_tenant_id()`, never from a value. Dates are read as text.

import type { FellowshipChangeKind } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type FellowshipTables = {
  'grants.fellowship': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    host_organisation_id: string | null;
    title: string;
    starts_on: string;
    first_ends_on: string;
    ends_on: string;
    time_percent: number;
    cohort: string;
    created_by: string;
    updated_by: string;
  };
  'grants.fellowship_person': {
    id: Generated<string>;
    tenant_id: string;
    fellowship_id: string;
    person_id: string;
    role: string;
    starts_on: string;
    ends_on: string | null;
    created_by: string;
    updated_at: Generated<Date>;
    updated_by: string;
  };
  'grants.fellowship_review': {
    id: Generated<string>;
    tenant_id: string;
    fellowship_id: string;
    title: string;
    due_on: string;
    held_on: string | null;
    outcome: string | null;
    note: Generated<string>;
    recorded_by: string | null;
    recorded_at: Date | null;
    created_by: string;
    created_at: Generated<Date>;
  };
  'grants.fellowship_change': {
    id: Generated<string>;
    tenant_id: string;
    fellowship_id: string;
    position: number;
    kind: FellowshipChangeKind;
    reason: string;
    effective_on: string;
    expected_back_on: string | null;
    ends_on_before: string;
    ends_on_after: string;
    created_by: string;
    created_at: Generated<Date>;
  };
  'grants.application': {
    id: string;
    applicant_person_id: string;
    organisation_id: string | null;
    host_organisation_id: string | null;
    round_id: string;
    status: string;
  };
  'grants.round': { id: string; title: string; programme_id: string };
  'grants.programme': { id: string; title: string; kind: string };
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    released_at: Date | null;
  };
};

export const fellowshipDb = (tx: Tx) => tx.$extendTables<FellowshipTables>();

export interface FellowshipRecord {
  readonly id: string;
  readonly application_id: string;
  readonly host_organisation_id: string | null;
  readonly title: string;
  readonly starts_on: string;
  readonly first_ends_on: string;
  readonly ends_on: string;
  readonly time_percent: number;
  readonly cohort: string;
}

/** The fellowships of these applications, or every one of the tenant's. */
export async function fellowshipsOf(
  tx: Tx,
  applicationIds?: readonly string[],
): Promise<FellowshipRecord[]> {
  if (applicationIds?.length === 0) return [];
  let query = fellowshipDb(tx)
    .selectFrom('grants.fellowship')
    .select((eb) => [
      'id',
      'application_id',
      'host_organisation_id',
      'title',
      eb.cast<string>('starts_on', 'text').as('starts_on'),
      eb.cast<string>('first_ends_on', 'text').as('first_ends_on'),
      eb.cast<string>('ends_on', 'text').as('ends_on'),
      'time_percent',
      'cohort',
    ]);
  if (applicationIds !== undefined) query = query.where('application_id', 'in', applicationIds);
  return query.execute();
}

/** These fellowships' changes, oldest first. */
export async function changesOf(tx: Tx, fellowshipIds: readonly string[]) {
  if (fellowshipIds.length === 0) return [];
  return fellowshipDb(tx)
    .selectFrom('grants.fellowship_change')
    .select((eb) => [
      'id',
      'fellowship_id',
      'position',
      'kind',
      'reason',
      eb.cast<string>('effective_on', 'text').as('effectiveOn'),
      eb.cast<string | null>('expected_back_on', 'text').as('expectedBackOn'),
      eb.cast<string>('ends_on_before', 'text').as('endsOnBefore'),
      eb.cast<string>('ends_on_after', 'text').as('endsOnAfter'),
      'created_by',
      'created_at',
    ])
    .where('fellowship_id', 'in', fellowshipIds)
    .orderBy('fellowship_id')
    .orderBy('position')
    .execute();
}

/** These fellowships' reviews, by due date. */
export async function reviewsOf(tx: Tx, fellowshipIds: readonly string[]) {
  if (fellowshipIds.length === 0) return [];
  return fellowshipDb(tx)
    .selectFrom('grants.fellowship_review')
    .select((eb) => [
      'id',
      'fellowship_id',
      'title',
      eb.cast<string>('due_on', 'text').as('due_on'),
      eb.cast<string | null>('held_on', 'text').as('held_on'),
      'outcome',
      'note',
      'recorded_by',
      'created_at',
    ])
    .where('fellowship_id', 'in', fellowshipIds)
    .orderBy('due_on')
    .orderBy('id')
    .execute();
}

/**
 * Whether an early end called this review off: it was planned before the end was recorded, for a
 * day after the new last day. One planned since is meant, and one held stays as it was held.
 */
export function isCalledOff(
  review: { readonly due_on: string; readonly held_on: string | null; readonly created_at: Date },
  changes: Awaited<ReturnType<typeof changesOf>>,
): boolean {
  const last = changes.at(-1);
  return (
    last?.kind === 'early_end' &&
    review.held_on === null &&
    review.due_on > last.endsOnAfter &&
    review.created_at < last.created_at
  );
}

/** These fellowships' supporters, in the order they started. */
export async function supportersOf(tx: Tx, fellowshipIds: readonly string[]) {
  if (fellowshipIds.length === 0) return [];
  return fellowshipDb(tx)
    .selectFrom('grants.fellowship_person')
    .select((eb) => [
      'id',
      'fellowship_id',
      'person_id',
      'role',
      eb.cast<string>('starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('ends_on', 'text').as('ends_on'),
      'updated_at',
    ])
    .where('fellowship_id', 'in', fellowshipIds)
    .orderBy('starts_on')
    .orderBy('id')
    .execute();
}
