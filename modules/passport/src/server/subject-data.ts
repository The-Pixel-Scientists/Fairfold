// SPDX-License-Identifier: AGPL-3.0-or-later
//
// passport's contribution to subject access (ADR 0016, ADR 0027): the
// person's places in the organisation's profile, where they went in a
// share, and the copies a member has matched to them. The list below copies the
// classification map, which a module may not import; a test keeps them in
// step, and the platform checks every cell against the map again before
// writing it. Read in the caller's transaction, so row-level security
// leaves out any other tenant, and whether or not the tool is switched on.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];

/** What is not internal: a name kept as it was that day. */
const personal: ReadonlySet<string> = new Set([
  'passport.share_person.name',
  'passport.received_person.name',
]);

const entry = [
  'position',
  'name',
  'role',
  'is_trustee',
  'is_main_contact',
  'is_signatory',
  'started_on',
  'person_id',
] as const;

/** Each table, the column that holds the subject's party id, and its columns. */
export const subjectTables: Readonly<
  Record<string, { subjectColumn: string; columns: readonly string[] }>
> = {
  'passport.profile_person': {
    subjectColumn: 'person_id',
    columns: [
      'tenant_id',
      'id',
      'person_id',
      'role',
      'is_trustee',
      'is_main_contact',
      'is_signatory',
      'started_on',
      'ended_on',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
    ],
  },
  'passport.share_person': {
    subjectColumn: 'person_id',
    columns: ['tenant_id', 'id', 'share_id', ...entry],
  },
  'passport.received_person': {
    subjectColumn: 'person_id',
    columns: ['tenant_id', 'id', 'received_id', ...entry, 'matched_by', 'updated_at'],
  },
};

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

export const passportSubjectData: SubjectDataContribution<'passport', Tx> = {
  module: 'passport',
  async subjectData(tx, subjectPartyId) {
    const db = tx.$extendTables<Tables>();
    const data: SubjectData = {};
    for (const [table, { subjectColumn, columns }] of Object.entries(subjectTables)) {
      const rows = await db
        .selectFrom(table)
        .select([...columns])
        .where(subjectColumn, '=', subjectPartyId)
        .orderBy('id')
        .execute();
      data[table] = rows.map((row) =>
        Object.fromEntries(
          columns.map((column) => [
            `${table}.${column}`,
            {
              value: cellValue(row[column]),
              sensitivity: personal.has(`${table}.${column}`)
                ? ('personal' as const)
                : ('internal' as const),
            },
          ]),
        ),
      );
    }
    return data;
  },
};
