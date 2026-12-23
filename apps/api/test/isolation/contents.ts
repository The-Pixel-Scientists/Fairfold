// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a funder's tables hold, read as migrator with the funder set, so the
// tenant walk can tell whether a request changed them, and whether one of the
// first funder's ids has reached the second funder's rows.

import { committedIn, quoteTable, type TestTenant } from '../../../../packages/db/test/tenants.ts';

type Client = Parameters<typeof committedIn>[0];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

export const uuidsIn = (text: string): string[] => text.toLowerCase().match(UUID) ?? [];

/** Every table that holds rows by funder. */
export async function tenantTables(client: Client): Promise<readonly string[]> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT n.nspname || '.' || c.relname AS name
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
      WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
        AND n.nspname NOT LIKE 'pg\\_%'
      ORDER BY 1`,
  );
  return rows.map(({ name }) => name);
}

/** A digest of each table's rows for a funder. */
export async function digests(
  client: Client,
  tenant: TestTenant,
  tables: readonly string[],
): Promise<Map<string, string>> {
  return committedIn(client, tenant.id, async (inTenant) => {
    const found = new Map<string, string>();
    for (const table of tables) {
      const { rows } = await inTenant.query<{ digest: string | null }>(
        `SELECT md5(string_agg(row_digest, '' ORDER BY row_digest)) AS digest
           FROM (SELECT md5(t::text) AS row_digest FROM ${quoteTable(inTenant, table)} t
                  WHERE t.tenant_id = $1) AS digests`,
        [tenant.id],
      );
      found.set(table, rows[0]?.digest ?? 'empty');
    }
    return found;
  });
}

/** Every uuid in a funder's rows, by table. */
export async function uuidsOf(
  client: Client,
  tenant: TestTenant,
  tables: readonly string[],
): Promise<Map<string, ReadonlySet<string>>> {
  return committedIn(client, tenant.id, async (inTenant) => {
    const found = new Map<string, ReadonlySet<string>>();
    for (const table of tables) {
      const { rows } = await inTenant.query<{ uuid: string }>(
        `SELECT DISTINCT m[1] AS uuid
           FROM ${quoteTable(inTenant, table)} t,
                regexp_matches(t::text, '${UUID.source}', 'g') AS m
          WHERE t.tenant_id = $1`,
        [tenant.id],
      );
      found.set(table, new Set(rows.map(({ uuid }) => uuid)));
    }
    return found;
  });
}
