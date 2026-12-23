// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's contribution to subject access (ADR 0016, ADR 0027, ADR 0082):
// each change an agent proposed to the person's or organisation's own
// record, with the values it held and proposed. The column list copies the
// classification map, which a module may not import; a test keeps them in
// step. Read in the caller's transaction, so row-level security leaves out
// any other tenant, and whether or not the tenant has the module on.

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
  'connect.agent_proposal': [
    ...internal(
      'tenant_id',
      'id',
      'connection_id',
      'membership_id',
      'tool',
      'record_id',
      'subject_party_id',
    ),
    ['label', 'personal'],
    ...internal('path', 'params'),
    ['change', 'personal'],
    ['was', 'personal'],
    ['becomes', 'personal'],
    ['agent_reason', 'personal'],
    ...internal('state'),
    ['note', 'personal'],
    ...internal('settled_by', 'settled_at', 'expires_at', 'created_at'),
  ],
};

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

export const connectSubjectData: SubjectDataContribution<'connect', Tx> = {
  module: 'connect',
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
