// SPDX-License-Identifier: AGPL-3.0-or-later
//
// For Organisation Profile (#364): the organisation an application is for
// and the programme and round it is made to, a draft included, since an applicant sends a
// profile while they are still writing. The caller has checked that the
// application is the applicant's own. Row-level security keeps the read
// inside the caller's tenant.

import type { Tx } from '../programme/tables.ts';
import { submissionsDb } from '../submissions/tables.ts';

/** Null for an application in somebody's own name, a withdrawn one and an id that exists nowhere. */
export async function applicationForProfile(
  tx: Tx,
  applicationId: string,
): Promise<{ readonly organisationId: string; readonly title: string } | null> {
  const row = await submissionsDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select(['a.organisation_id', 'r.title', 'p.title as programme'])
    .where('a.id', '=', applicationId)
    .where('a.status', '<>', 'withdrawn')
    .executeTakeFirst();
  return row === undefined || row.organisation_id === null
    ? null
    : { organisationId: row.organisation_id, title: `${row.programme}, ${row.title}` };
}
