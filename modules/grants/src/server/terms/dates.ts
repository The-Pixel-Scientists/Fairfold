// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's start and end as they are read: agreed and actual, from the
// grant's own row or, for a fellowship, agreed on the fellowship.

import type { Tx } from '../programme/tables.ts';
import { termsDb } from './tables.ts';

export interface GrantDates {
  readonly heldBy: 'grant' | 'fellowship';
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  readonly startedOn: string | null;
  readonly endedOn: string | null;
  /** A fellowship's own first dates; null for any other grant, whose first dates are kept with its first terms. */
  readonly first: { readonly startsOn: string; readonly endsOn: string } | null;
  readonly updatedAt: Date | null;
}

export async function grantDates(tx: Tx, applicationId: string): Promise<GrantDates> {
  const db = termsDb(tx);
  const row = await db
    .selectFrom('grants.grant_dates')
    .select((eb) => [
      eb.cast<string | null>('starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('ends_on', 'text').as('ends_on'),
      eb.cast<string | null>('started_on', 'text').as('started_on'),
      eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      'updated_at',
    ])
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  const fellowship = await db
    .selectFrom('grants.fellowship')
    .select((eb) => [
      eb.cast<string>('starts_on', 'text').as('starts_on'),
      eb.cast<string>('first_ends_on', 'text').as('first_ends_on'),
      eb.cast<string>('ends_on', 'text').as('ends_on'),
    ])
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  const actual = {
    startedOn: row?.started_on ?? null,
    endedOn: row?.ended_on ?? null,
    updatedAt: row?.updated_at ?? null,
  };
  return fellowship === undefined
    ? {
        heldBy: 'grant',
        startsOn: row?.starts_on ?? null,
        endsOn: row?.ends_on ?? null,
        ...actual,
        first: null,
      }
    : {
        heldBy: 'fellowship',
        startsOn: fellowship.starts_on,
        endsOn: fellowship.ends_on,
        ...actual,
        first: { startsOn: fellowship.starts_on, endsOn: fellowship.first_ends_on },
      };
}

/** Writes a grant's dates whole, as a save or an approved change leaves them. */
export async function writeGrantDates(
  tx: Tx,
  applicationId: string,
  membershipId: string,
  dates: Pick<GrantDates, 'startsOn' | 'endsOn' | 'startedOn' | 'endedOn'>,
): Promise<void> {
  const values = {
    starts_on: dates.startsOn,
    ends_on: dates.endsOn,
    started_on: dates.startedOn,
    ended_on: dates.endedOn,
    updated_by: membershipId,
  };
  await termsDb(tx)
    .insertInto('grants.grant_dates')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      application_id: applicationId,
      created_by: membershipId,
      ...values,
    }))
    .onConflict((conflict) => conflict.columns(['tenant_id', 'application_id']).doUpdateSet(values))
    .execute();
}
