// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's contribution to subject access (ADR 0016, ADR 0027): the
// person's deliveries, which say which mailings they were sent or left out
// of and why, their consents to be in stories, and their part in events. The list below copies the classification map, which a module
// may not import; a test keeps them in step, and the platform checks every
// cell against the map again before writing it. Read in the caller's
// transaction, so row-level security leaves out any other tenant, and
// whether or not engage is switched on for it.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];

/** Each table, the column that holds the subject's party id, and its columns, all internal. */
export const subjectTables: Readonly<
  Record<string, { subjectColumn: string; columns: readonly string[] }>
> = {
  'engage.delivery': {
    subjectColumn: 'person_id',
    columns: [
      'tenant_id',
      'id',
      'mailing_id',
      'person_id',
      'state',
      'code',
      'attempted_at',
      'retries',
      'created_at',
      'updated_at',
    ],
  },
  'engage.story_consent': {
    subjectColumn: 'person_id',
    columns: [
      'tenant_id',
      'id',
      'story_id',
      'person_id',
      'given_on',
      'given_how',
      'withdrawn_on',
      'withdrawal_reason',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
    ],
  },
  'engage.event_attendee': {
    subjectColumn: 'person_id',
    columns: [
      'tenant_id',
      'id',
      'event_id',
      'person_id',
      'organisation_id',
      'status',
      'source',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
    ],
  },
};

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

export const engageSubjectData: SubjectDataContribution<'engage', Tx> = {
  module: 'engage',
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
            { value: cellValue(row[column]), sensitivity: 'internal' as const },
          ]),
        ),
      );
    }
    return data;
  },
};
