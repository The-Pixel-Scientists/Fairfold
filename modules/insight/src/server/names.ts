// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Names for the record ids a report groups by, so a result reads "Young
// Makers Fund" rather than an id. Only records whose names are public or
// internal by their data contract are named: programmes, rounds,
// organisations, Governance's boards and meetings, Due Diligence's
// checklists and Communications' mailings and events. A person is never
// named here: the warehouse keeps no person's name for a report to read
// (ADR 0016).

import { namedRecords } from '../contracts/index.ts';
import type { InsightDependencies, Reader, Tx } from './context.ts';

/**
 * The names of `ids` in `column`, by id. A table the funder has switched
 * off or the reader's role does not open, or a name its data contract keeps
 * back, leaves the ids unnamed.
 */
export async function namesOf(
  deps: Pick<InsightDependencies, 'warehouseRows'>,
  tx: Tx,
  reader: Reader,
  column: string,
  ids: ReadonlySet<string>,
): Promise<Record<string, string>> {
  const found = namedRecords[column];
  if (found === undefined || ids.size === 0) return {};
  const [table, name] = found;
  const read = await deps.warehouseRows(tx, table, reader);
  if (read.status !== 'rows' || !read.columns.includes(name)) return {};
  const names: Record<string, string> = {};
  for (const row of read.rows) {
    const id = row['id'];
    const label = row[name];
    if (typeof id === 'string' && ids.has(id) && typeof label === 'string' && label !== '') {
      names[id] = label;
    }
  }
  return names;
}
