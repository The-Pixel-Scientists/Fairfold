// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants an erasure would leave with nobody to write to (#1127), for
// the platform's erasure page (ADR 0016): each one awarded and released, not
// closed and its offer not withdrawn, whose applicant is this person. Nothing while grants is switched
// off, as nobody could open them.

import type { DB } from '@pixel-scientists/db/generated/grants';
import { currencyOf } from '@pixel-scientists/domain/platform';
import type { ContactGrants } from '@pixel-scientists/domain/platform/subject-access';
import { organisationNames } from '@pixel-scientists/party/server';

import { withdrawnOffers } from './award/status.ts';
import type { Tx } from './programme/tables.ts';
import { grantsIsOn } from './timeline-reads.ts';

type Tables = Pick<
  DB,
  | 'grants.application'
  | 'grants.application_colleague'
  | 'grants.closeout'
  | 'grants.decision'
  | 'grants.payment'
  | 'grants.round'
>;

/** The first awarded comes first. */
export async function contactGrants(tx: Tx, personId: string): Promise<ContactGrants> {
  if (!(await grantsIsOn(tx))) return { grants: [] };
  const found = await tx
    .$extendTables<Tables>()
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .leftJoin('grants.closeout as c', 'c.application_id', 'a.id')
    .select((eb) => [
      'a.id',
      'a.organisation_id',
      'r.title as round',
      'r.currency',
      eb
        .selectFrom('grants.payment as p')
        .whereRef('p.application_id', '=', 'a.id')
        .where('p.paid_on', 'is', null)
        .select((inner) => inner.fn.sum<string>('p.amount_minor').as('unpaid'))
        .as('unpaid'),
      eb
        .exists(
          eb
            .selectFrom('grants.application_colleague as w')
            .select('w.id')
            .whereRef('w.application_id', '=', 'a.id')
            .where('w.person_id', 'is not', null)
            .where('w.ending', 'is', null),
        )
        .as('has_colleague'),
    ])
    .where('a.applicant_person_id', '=', personId)
    .where('d.outcome', '=', 'accepted')
    .where('d.amount_minor', 'is not', null)
    .where('d.released_at', 'is not', null)
    .where('c.closed_at', 'is', null)
    .orderBy('d.recorded_at')
    .orderBy('a.id')
    .execute();
  // Nothing more is due on an offer withdrawn, so nobody has to take it over (#1207).
  const takenBack = await withdrawnOffers(
    tx,
    found.map((row) => row.id),
  );
  const rows = found.filter((row) => !takenBack.has(row.id));
  const organisations = await organisationNames(
    tx,
    rows.flatMap((row) => row.organisation_id ?? []),
  );
  return {
    grants: rows.map((row) => ({
      id: row.id,
      grantee: row.organisation_id === null ? '' : (organisations.get(row.organisation_id) ?? ''),
      individual: row.organisation_id === null,
      round: row.round,
      currency: currencyOf(row.currency),
      unpaidMinor: Number(row.unpaid ?? 0),
      hasColleague: Boolean(row.has_colleague),
    })),
  };
}
