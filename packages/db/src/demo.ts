// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The mark of a demo database (ADR 0051): a fixed comment on the database,
// which only the demo seed (seed/demo.ts) writes, and only into a database
// that has never held a tenant. The API's persona sign-in and the demo reset
// both refuse a database without it. Any role may read a database's comment.

import { sql, type Kysely } from 'kysely';

/** The comment the demo seed sets on its database. Changing it unmarks every demo. */
export const DEMO_MARK =
  'Fairfold demo: synthetic data only, wiped and seeded again on a schedule.';

/** Whether the connected database carries the demo mark. */
export async function isDemoDatabase<DB>(db: Kysely<DB>): Promise<boolean> {
  const { rows } = await sql<{ demo: boolean }>`
    SELECT pg_catalog.shobj_description(d.oid, 'pg_database') IS NOT DISTINCT FROM ${DEMO_MARK} AS demo
      FROM pg_catalog.pg_database d
     WHERE d.datname = pg_catalog.current_database()
  `.execute(db);
  return rows[0]?.demo === true;
}
