// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance module's contribution to subject access (ADR 0016, ADR
// 0027): the person's seats on boards, the interests they declared, how
// they voted, which meetings they attended, when they confirmed their
// interests, their access to the trustees' pages, and how they answered a
// proposal and what they said about it, each classified column keyed by its
// field id with its sensitivity. Minutes, agenda notes and a decision's wording link to no
// party, so none is included: the module's README says to search those by
// hand. The column lists copy the classification map, which a module may
// not import; a test keeps them in step. Read in the caller's transaction,
// so row-level security leaves out any other tenant, and whether or not the
// tenant has the module switched on.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];
type Columns = readonly (readonly [string, Cell['sensitivity']])[];

const internal = (...names: string[]): Columns => names.map((name) => [name, 'internal']);
const stamps = internal('created_at', 'created_by', 'updated_at', 'updated_by');

/** Classified columns the export leaves out, each with why. */
export const withheldColumns: Readonly<Record<string, string>> = {
  'governance.trustee_access.token_hash': 'A credential digest, not data about the person.',
};

/** Each table and its classified columns. Every one names the person in `person_id`. */
export const subjectTables: Readonly<Record<string, Columns>> = {
  'governance.board_member': [
    ...internal(
      'tenant_id',
      'id',
      'board_id',
      'person_id',
      'role',
      'started_on',
      'ended_on',
      'term_ends_on',
    ),
    ...stamps,
  ],
  'governance.declared_interest': [
    ...internal('tenant_id', 'id', 'person_id'),
    ['nature', 'personal'],
    ['summary', 'personal'],
    ...internal('declared_on', 'ended_on', 'organisation_id'),
    ...stamps,
  ],
  'governance.vote': internal(
    'tenant_id',
    'id',
    'decision_id',
    'person_id',
    'choice',
    'created_at',
    'conflict_interest_id',
  ),
  'governance.meeting_attendance': internal(
    'tenant_id',
    'id',
    'meeting_id',
    'person_id',
    'status',
    'recorded_by',
    'created_at',
  ),
  'governance.interest_confirmation': internal(
    'tenant_id',
    'id',
    'person_id',
    'confirmed_on',
    'created_at',
    'confirmed_by',
  ),
  'governance.trustee_access': [
    ...internal('tenant_id', 'id', 'person_id', 'status'),
    ['email', 'personal'],
    ...internal('expires_at', 'membership_id', 'accepted_at', 'ended_at'),
    ...stamps,
  ],
  'governance.proposal_answer': internal(
    'tenant_id',
    'id',
    'proposal_id',
    'person_id',
    'choice',
    'conflict_interest_id',
    'created_at',
    'updated_at',
  ),
  'governance.proposal_comment': [
    ...internal('tenant_id', 'id', 'proposal_id', 'person_id'),
    ['body', 'personal'],
    ...internal('created_at', 'created_by'),
  ],
  'governance.meeting_comment': [
    ...internal('tenant_id', 'id', 'meeting_id', 'person_id'),
    ['body', 'personal'],
    ...internal('created_at', 'created_by'),
  ],
};

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

export const governanceSubjectData: SubjectDataContribution<'governance', Tx> = {
  module: 'governance',
  async subjectData(tx, subjectPartyId) {
    const data: SubjectData = {};
    for (const [table, columns] of Object.entries(subjectTables)) {
      const rows = await tx
        .$extendTables<Tables>()
        .selectFrom(table)
        .select((eb) =>
          columns.map(([name]) =>
            // A date is read as text so no time zone touches it.
            name.endsWith('_on') ? eb.cast<string>(name, 'text').as(name) : eb.ref(name).as(name),
          ),
        )
        .where('person_id', '=', subjectPartyId)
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
