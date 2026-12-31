// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How many records hold each choice of a funder's own list fields (#1153).

import { sql, type Transaction } from 'kysely';

export interface ChoiceHeld {
  readonly field: string;
  readonly option: string;
  readonly records: number;
}

/**
 * Counted over every kind of record that has the funder's own fields, and
 * kept to the tenant by row-level security. Records merged into another are
 * not counted.
 */
export async function customChoicesHeld<DB>(
  trx: Transaction<DB>,
  fields: readonly string[],
): Promise<ChoiceHeld[]> {
  const { rows } = await sql<ChoiceHeld>`
    WITH held AS (
      SELECT o.custom FROM party.organisation o JOIN party.party p ON p.id = o.id
       WHERE p.merged_into IS NULL AND o.custom <> '{}'
      UNION ALL
      SELECT o.custom FROM party.person o JOIN party.party p ON p.id = o.id
       WHERE p.merged_into IS NULL AND o.custom <> '{}'
      UNION ALL SELECT custom FROM grants.application WHERE custom <> '{}'
      UNION ALL SELECT custom FROM grants.programme WHERE custom <> '{}'
    )
    SELECT f.key AS field, v.option, count(*)::int AS records
      FROM held, jsonb_each(held.custom) f,
        jsonb_array_elements_text(
          CASE jsonb_typeof(f.value) WHEN 'array' THEN f.value ELSE jsonb_build_array(f.value) END
        ) v (option)
     WHERE f.key = ANY(${[...fields]}) AND v.option IS NOT NULL
     GROUP BY 1, 2 ORDER BY 1, 2
  `.execute(trx);
  return rows;
}
