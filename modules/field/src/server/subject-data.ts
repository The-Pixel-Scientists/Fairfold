// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's contribution to subject access (ADR 0016, ADR 0027): each
// time a record about the person or organisation went on a phone, and what
// came back, with any answers still waiting for a person to choose. The
// column lists copy the classification map, which a module may not import;
// a test keeps them in step. Read in the caller's transaction, so row-level
// security leaves out any other tenant, and whether or not the tenant has
// the module switched on.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];
type Columns = readonly (readonly [string, Cell['sensitivity']])[];

const internal = (...names: string[]): Columns => names.map((name) => [name, 'internal']);

/** Each table and its classified columns. Every one names the party in `subject_party_id`. */
export const subjectTables: Readonly<Record<string, Columns>> = {
  'field.packet': [
    ...internal(
      'tenant_id',
      'id',
      'device_id',
      'membership_id',
      'record_kind',
      'record_id',
      'subject_party_id',
    ),
    ['base', 'personal'],
    ...internal('expires_at', 'closed_at', 'created_at'),
  ],
  'field.submission': [
    ...internal(
      'tenant_id',
      'id',
      'packet_id',
      'device_id',
      'membership_id',
      'send_id',
      'record_kind',
      'record_id',
      'subject_party_id',
      'status',
    ),
    ['answers', 'personal'],
    ...internal(
      'changed',
      'clashed',
      'kept_phone',
      'rewritten',
      'photo_count',
      'captured_at',
      'created_at',
      'settled_at',
      'settled_by',
    ),
  ],
};

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

export const fieldSubjectData: SubjectDataContribution<'field', Tx> = {
  module: 'field',
  async subjectData(tx, subjectPartyId) {
    const data: SubjectData = {};
    for (const [table, columns] of Object.entries(subjectTables)) {
      const rows = await tx
        .$extendTables<Tables>()
        .selectFrom(table)
        .select(columns.map(([name]) => name))
        .where('subject_party_id', '=', subjectPartyId)
        .orderBy('id')
        .execute();
      data[table] = rows.map((row) =>
        Object.fromEntries(
          columns.map(([name, sensitivity]) => [
            `${table}.${name}`,
            { value: cellValue(row[name]), sensitivity },
          ]),
        ),
      );
    }
    return data;
  },
};
