// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The awards a funder's public page lists, for staff to look over before
// anyone else can (#400, ADR 0071). The rule is the one in
// engage.public_funding(), which answers the public: accepted, released, the
// offer not taken back, and an organisation still on record or a person when
// the funder lists those. Communications keeps its own list of the awards
// staff hold back, and passes their ids in.

import { searchPattern, todayIn } from '@pixel-scientists/domain/platform';
import type { Tx } from '../programme/tables.ts';
import { variedAwards, withVariations } from './awards.ts';
import { exportDb } from './tables.ts';

export interface PublicAwardFilter {
  /** Whether awards to people are listed at all. */
  readonly individuals: boolean;
  /** The first day that counts, in the tenant's time zone, as YYYY-MM-DD. Null for every one. */
  readonly from: string | null;
  readonly only?: readonly string[];
  readonly except?: readonly string[];
  readonly search?: string;
}

export interface PublicAward {
  readonly applicationId: string;
  /** Null for an award to a person. */
  readonly recipient: string | null;
  readonly programme: string;
  readonly round: string;
  /** YYYY-MM-DD, in the tenant's time zone. */
  readonly awardedOn: string;
  readonly amountMinor: number | null;
  readonly currency: string | null;
}

type Extra = {
  'app.tenant': { timezone: string };
  'party.party': { id: string; status: string };
  'party.organisation': { id: string; name: string };
  'grants.grant_status': {
    id: string;
    application_id: string;
    status: string;
    effective_on: Date;
    created_at: Date;
  };
};

async function matching(tx: Tx, filter: PublicAwardFilter) {
  const { timezone } = await exportDb(tx)
    .$extendTables<Extra>()
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirstOrThrow();
  let query = exportDb(tx)
    .$extendTables<Extra>()
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .leftJoin('party.party as q', (join) =>
      join.onRef('q.id', '=', 'a.organisation_id').on('q.status', '<>', 'erased'),
    )
    .leftJoin('party.organisation as o', 'o.id', 'q.id')
    .where('d.outcome', '=', 'accepted')
    .where('d.released_at', 'is not', null)
    .where((eb) =>
      eb.or([
        eb('o.id', 'is not', null),
        ...(filter.individuals ? [eb('a.applicant_kind', '=', 'individual')] : []),
      ]),
    )
    .where((eb) =>
      eb(
        eb
          .selectFrom('grants.grant_status as s')
          .select('s.status')
          .whereRef('s.application_id', '=', 'a.id')
          // A withdrawal still to come has not taken the offer back yet.
          .where('s.effective_on', '<=', eb.cast<Date>(eb.val(todayIn(timezone)), 'date'))
          .orderBy('s.effective_on', 'desc')
          .orderBy('s.created_at', 'desc')
          .orderBy('s.id', 'desc')
          .limit(1),
        'is distinct from',
        'offer_withdrawn',
      ),
    );
  if (filter.from !== null) {
    const { from } = filter;
    query = query.where((eb) =>
      eb(
        eb.cast<string>(eb.fn('timezone', [eb.val(timezone), eb.ref('d.released_at')]), 'date'),
        '>=',
        eb.cast<string>(eb.val(from), 'date'),
      ),
    );
  }
  if (filter.only !== undefined) query = query.where('a.id', 'in', [...filter.only]);
  if (filter.except !== undefined && filter.except.length > 0) {
    query = query.where('a.id', 'not in', [...filter.except]);
  }
  if (filter.search !== undefined) {
    const { search } = filter;
    query = query.where((eb) => eb('o.name', '~*', searchPattern(search)));
  }
  return { query, timezone };
}

/** How many awards the filter finds. */
export async function countPublicAwards(tx: Tx, filter: PublicAwardFilter): Promise<number> {
  if (filter.only?.length === 0) return 0;
  const { query } = await matching(tx, filter);
  const { awards } = await query
    .select((eb) => eb.fn.countAll<string>().as('awards'))
    .executeTakeFirstOrThrow();
  return Number(awards);
}

/** The awards the filter finds, newest first. */
export async function listPublicAwards(
  tx: Tx,
  filter: PublicAwardFilter,
  { skip, limit }: { readonly skip: number; readonly limit: number },
): Promise<PublicAward[]> {
  if (filter.only?.length === 0) return [];
  const { query, timezone } = await matching(tx, filter);
  const rows = await query
    .select((eb) => [
      'a.id as application_id',
      'a.applicant_kind',
      'o.name as recipient',
      'p.title as programme',
      'r.title as round',
      'd.amount_minor',
      'd.currency',
      eb
        .cast<string>(
          eb.cast(eb.fn('timezone', [eb.val(timezone), eb.ref('d.released_at')]), 'date'),
          'text',
        )
        .as('awarded_on'),
    ])
    .orderBy('d.released_at', 'desc')
    .orderBy('d.id')
    .offset(skip)
    .limit(limit)
    .execute();
  const awards = withVariations(
    rows,
    await variedAwards(
      tx,
      rows.map((row) => row.application_id),
    ),
  );
  return awards.map((row) => ({
    applicationId: row.application_id,
    recipient: row.applicant_kind === 'individual' ? null : row.recipient,
    programme: row.programme,
    round: row.round,
    awardedOn: row.awarded_on,
    amountMinor: row.amount_minor === null ? null : Number(row.amount_minor),
    currency: row.currency,
  }));
}
