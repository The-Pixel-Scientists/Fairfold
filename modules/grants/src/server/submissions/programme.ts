// SPDX-License-Identifier: AGPL-3.0-or-later
//
// For a module that keeps an application's id, such as impact: whether the
// tenant has it as a submission, and the programme it was made to. A draft
// is the applicant's own unsent work, so it answers as if it were not there,
// as it does to staff. Row-level security keeps the read inside the
// caller's tenant.

import type { Tx } from '../programme/tables.ts';
import { submissionsDb } from './tables.ts';

/** The programme of a submitted or withdrawn application, or null when the caller's tenant has none with this id. */
export async function submissionProgramme(tx: Tx, applicationId: string): Promise<string | null> {
  const row = await submissionsDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select('r.programme_id')
    .where('a.id', '=', applicationId)
    .where('a.status', '<>', 'draft')
    .executeTakeFirst();
  return row?.programme_id ?? null;
}
