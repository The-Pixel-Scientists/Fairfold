// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The calls behind browsing before sign-in: the public fields of a tenant's
// open rounds, by slug, from grants.public_open_rounds() (ADR 0035), and what
// each of them checks, from grants.public_round_checks() (ADR 0116). Each
// function resolves the tenant inside itself, so no tenant is set on the
// connection, and returns nothing for every case that must read as not
// found. The slug is a bound parameter and is compared exactly.

import type { Kysely } from '@pixel-scientists/db';

/** The function's columns, as the driver returns them: bigints as text, instants as dates. */
export interface OpenRoundRow {
  round_id: string;
  programme_title: string;
  programme_summary: string;
  round_title: string;
  opens_at: Date;
  closes_at: Date;
  timezone: string;
  award_min_minor: string;
  award_max_minor: string;
  currency: string;
  eligibility: unknown;
}

export const readOpenRounds = (db: Kysely<unknown>, slug: string): Promise<OpenRoundRow[]> =>
  db
    .selectFrom((eb) =>
      eb.fn<OpenRoundRow>('grants.public_open_rounds', [eb.val(slug)]).as('open_round'),
    )
    .selectAll()
    .execute();

/** The columns of `grants.public_round_checks()` (migration 0531, ADR 0116), a row for each open round. */
export interface RoundCheckRow {
  round_id: string;
  applicants: string;
  area_words: string;
  area_postcodes: string[];
  questions: unknown;
}

export const readRoundChecks = (db: Kysely<unknown>, slug: string): Promise<RoundCheckRow[]> =>
  db
    .selectFrom((eb) =>
      eb.fn<RoundCheckRow>('grants.public_round_checks', [eb.val(slug)]).as('round_check'),
    )
    .selectAll()
    .execute();
