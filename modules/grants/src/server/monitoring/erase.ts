// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The erasure step for equality monitoring answers (ADR 0032, ADR 0027):
// deletes the answers given on the applications it is handed, in the worker,
// and returns how many it deleted. It reads the row ids and nothing else, so
// no one sees an answer. The caller passes only the applications of an
// erased applicant.

import type { Tx } from '../programme/tables.ts';
import { monitoringDb } from './tables.ts';

export async function eraseMonitoringAnswers(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<number> {
  if (applicationIds.length === 0) return 0;
  const deleted = await monitoringDb(tx)
    .deleteFrom('grants.monitoring_response')
    .where('application_id', 'in', applicationIds)
    .returning('id')
    .execute();
  return deleted.length;
}
