// SPDX-License-Identifier: AGPL-3.0-or-later
//
// finder's part of a subject access request (architecture rule 5): which
// funders a person is listed at, and what they do there. Their name and
// address are the shared record's own.

import type {
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];

const TABLE = 'finder.funder_contact';
const columns = [
  'tenant_id',
  'id',
  'funder_id',
  'person_id',
  'role',
  'is_main',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
] as const;

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

export const finderSubjectData: SubjectDataContribution<'finder', Tx> = {
  module: 'finder',
  async subjectData(tx, subjectPartyId) {
    const rows = await tx
      .$extendTables<Tables>()
      .selectFrom(TABLE)
      .select([...columns])
      .where('person_id', '=', subjectPartyId)
      .orderBy('id')
      .execute();
    return {
      [TABLE]: rows.map((row) =>
        Object.fromEntries(
          columns.map((column) => [
            `${TABLE}.${column}`,
            { value: cellValue(row[column]), sensitivity: 'internal' as const },
          ]),
        ),
      ),
    };
  },
};
