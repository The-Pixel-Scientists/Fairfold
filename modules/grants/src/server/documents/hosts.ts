// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The hosts a funder's document links must be on. They are one list, saved as
// a whole: each change writes every row again, so its newest row is when it
// last changed (ADR 0089). An empty list has no row, and takes the time the
// organisation was made, which no row can have.

import type { DB } from '@pixel-scientists/db/generated/grants';

import type { Tx } from '../programme/tables.ts';

type Tables = Pick<DB, 'grants.document_host'> & { 'app.tenant': { id: string; created_at: Date } };

const db = (tx: Tx) => tx.$extendTables<Tables>();

export async function hostsOf(tx: Tx): Promise<string[]> {
  const rows = await db(tx)
    .selectFrom('grants.document_host')
    .select('host')
    .orderBy('host')
    .execute();
  return rows.map((row) => row.host);
}

export async function hostsChanged(tx: Tx): Promise<Date> {
  const newest = await db(tx)
    .selectFrom('grants.document_host')
    .select('created_at')
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (newest !== undefined) return newest.created_at;
  // The session's tenant is the one row the transaction sees.
  const tenant = await db(tx)
    .selectFrom('app.tenant')
    .select('created_at')
    .executeTakeFirstOrThrow();
  return tenant.created_at;
}

/** Holds the list for a save. It may have no row to hold, so the organisation stands for it. */
export async function lockHosts(tx: Tx): Promise<void> {
  await db(tx).selectFrom('app.tenant').select('id').forNoKeyUpdate().execute();
}

/** When the list last changed, held for the save about to be made. */
export async function documentHostsChange(tx: Tx): Promise<Date> {
  await lockHosts(tx);
  return hostsChanged(tx);
}
