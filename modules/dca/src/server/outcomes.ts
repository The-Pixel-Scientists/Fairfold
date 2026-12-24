// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Impact is told about the projects here (ADR 0074): what each is
// called, and the frameworks its outcomes are reported against.

import { dcaDb, type Tx } from './context.ts';

/** Those of `projectIds` the tenant has. */
export async function projectFrameworks(
  tx: Tx,
  projectIds: readonly string[],
): Promise<Map<string, { name: string; frameworkIds: readonly string[] }>> {
  if (projectIds.length === 0) return new Map();
  const rows = await dcaDb(tx)
    .selectFrom('dca.project')
    .select(['id', 'name', 'framework_ids'])
    .where('id', 'in', projectIds)
    .execute();
  return new Map(rows.map((row) => [row.id, { name: row.name, frameworkIds: row.framework_ids }]));
}
