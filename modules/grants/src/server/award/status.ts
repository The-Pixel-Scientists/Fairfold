// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The status a grant has today (#205). A status is given from a day, which
// may be still to come, so the one in force is the latest whose day has come
// where the funder is, and never one that waits for its day (#1134).

import { funderToday } from '@pixel-scientists/db';

import type { LifecycleStatus } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

type StatusTables = {
  'grants.grant_status': {
    id: string;
    application_id: string;
    status: LifecycleStatus;
    effective_on: Date;
    created_at: Date;
  };
};

/** The status in force on each of these grants, or on every grant; one with none is left out. */
export async function statusesNow(
  tx: Tx,
  applicationIds?: readonly string[],
): Promise<ReadonlyMap<string, LifecycleStatus>> {
  if (applicationIds?.length === 0) return new Map();
  const today = await funderToday(tx);
  let statuses = tx
    .$extendTables<StatusTables>()
    .selectFrom('grants.grant_status')
    .distinctOn('application_id')
    .select(['application_id', 'status'])
    .where('effective_on', '<=', (eb) => eb.cast<Date>(eb.val(today), 'date'));
  if (applicationIds !== undefined) {
    statuses = statuses.where('application_id', 'in', [...applicationIds]);
  }
  const rows = await statuses
    .orderBy('application_id')
    .orderBy('effective_on', 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return new Map(rows.map((row) => [row.application_id, row.status]));
}

/** The grants whose offer has been taken back: of these, or of every grant. */
export async function withdrawnOffers(
  tx: Tx,
  applicationIds?: readonly string[],
): Promise<ReadonlySet<string>> {
  const statuses = await statusesNow(tx, applicationIds);
  return new Set(
    [...statuses].flatMap(([id, status]) => (status === 'offer_withdrawn' ? [id] : [])),
  );
}
