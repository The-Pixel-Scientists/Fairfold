// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people module's contribution to subject access (ADR 0016, ADR 0027):
// the person's applications and everything under them, what the panel wrote
// included. Their equality answers are left out, because the monitoring
// output carries those under its own permission (ADR 0032). The lists below
// copy the classification map, which a module may not import; a test keeps
// them in step, and the platform checks every cell against the map again
// before writing it. Read in the caller's transaction, so row-level security
// leaves out any other tenant, and whether or not the tool is switched on.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];

interface SubjectTable {
  /** The column that names the row this one belongs to. */
  readonly through: string;
  /** The table that row is in, or null for the person's own row. */
  readonly parent: string | null;
  readonly internal: readonly string[];
  readonly personal: readonly string[];
}

const changed = ['created_at', 'created_by', 'updated_at', 'updated_by'] as const;

const CANDIDATE = 'people.candidate';

/** Each table under a person, parents before the rows that name them. */
export const subjectTables: Readonly<Record<string, SubjectTable>> = {
  [CANDIDATE]: {
    through: 'person_id',
    parent: null,
    internal: [
      'tenant_id',
      'id',
      'vacancy_id',
      'number',
      'person_id',
      'source',
      'heard_id',
      'response_id',
      'stage_id',
      'applied_at',
      'ended_at',
      'cleared_at',
      ...changed,
    ],
    personal: ['message', 'note'],
  },
  'people.stage_move': {
    through: 'candidate_id',
    parent: CANDIDATE,
    internal: [
      'tenant_id',
      'id',
      'candidate_id',
      'from_stage_id',
      'to_stage_id',
      'reason_id',
      'created_at',
      'created_by',
    ],
    personal: ['note'],
  },
  'people.sheet': {
    through: 'candidate_id',
    parent: CANDIDATE,
    internal: [
      'tenant_id',
      'id',
      'candidate_id',
      'panel_member_id',
      'step',
      'submitted_at',
      ...changed,
    ],
    personal: ['comment'],
  },
  'people.score': {
    through: 'sheet_id',
    parent: 'people.sheet',
    internal: ['tenant_id', 'id', 'sheet_id', 'criterion_id', 'score', 'created_at', 'updated_at'],
    personal: ['note'],
  },
  'people.slot': {
    through: 'candidate_id',
    parent: CANDIDATE,
    internal: [
      'tenant_id',
      'id',
      'vacancy_id',
      'stage_id',
      'starts_at',
      'ends_at',
      'place',
      'candidate_id',
      'booked_at',
      'outcome',
      ...changed,
    ],
    personal: [],
  },
  'people.offer': {
    through: 'candidate_id',
    parent: CANDIDATE,
    internal: [
      'tenant_id',
      'id',
      'candidate_id',
      'status',
      'salary_minor',
      'currency',
      'salary_per',
      'starts_on',
      'reply_by',
      'answered_at',
      ...changed,
    ],
    personal: ['terms', 'answer_note'],
  },
  'people.offer_check': {
    through: 'candidate_id',
    parent: CANDIDATE,
    internal: [
      'tenant_id',
      'id',
      'candidate_id',
      'item_id',
      'level',
      'seen_on',
      'seen_by',
      ...changed,
    ],
    personal: [],
  },
  'people.document': {
    through: 'candidate_id',
    parent: CANDIDATE,
    internal: ['tenant_id', 'id', 'candidate_id', 'item_id', 'file_id', 'created_at', 'created_by'],
    personal: [],
  },
  'people.named_referee': {
    through: 'candidate_id',
    parent: CANDIDATE,
    internal: ['tenant_id', 'id', 'candidate_id', 'ask_first', 'created_at', 'created_by'],
    personal: ['name', 'email', 'capacity'],
  },
  'people.notice': {
    through: 'candidate_id',
    parent: CANDIDATE,
    internal: [
      'tenant_id',
      'id',
      'candidate_id',
      'kind',
      'status',
      'outcome_code',
      'created_at',
      'updated_at',
    ],
    personal: [],
  },
};

/** Tables about the person that are not in this output, each with why. */
export const withheldTables: Readonly<Record<string, string>> = {
  'people.monitoring_response':
    'Equality answers are a separate output (ADR 0032), not part of this export.',
  'people.reference':
    'A reference is given in confidence and names someone else, so a member reads it first (ADR 0095).',
  'people.reference_answer':
    'A reference is given in confidence and names someone else, so a member reads it first (ADR 0095).',
};

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

/** Rows read in one statement when a person has many. */
const BATCH = 1000;

export const peopleSubjectData: SubjectDataContribution<'people', Tx> = {
  module: 'people',
  async subjectData(tx, subjectPartyId) {
    const db = tx.$extendTables<Tables>();
    const data: SubjectData = {};
    const ids = new Map<string, string[]>();
    for (const [table, { through, parent, internal, personal }] of Object.entries(subjectTables)) {
      const parents = parent === null ? [subjectPartyId] : (ids.get(parent) ?? []);
      const rows: Record<string, unknown>[] = [];
      for (let start = 0; start < parents.length; start += BATCH) {
        rows.push(
          ...(await db
            .selectFrom(table)
            .select([...internal, ...personal])
            .where(through, 'in', parents.slice(start, start + BATCH))
            .orderBy('id')
            .execute()),
        );
      }
      ids.set(
        table,
        rows.map((row) => row['id'] as string),
      );
      const cells = (
        row: Record<string, unknown>,
        columns: readonly string[],
        sensitivity: Cell['sensitivity'],
      ) =>
        columns.map((column): [string, Cell] => [
          `${table}.${column}`,
          { value: cellValue(row[column]), sensitivity },
        ]);
      data[table] = rows.map((row) =>
        Object.fromEntries([
          ...cells(row, internal, 'internal'),
          ...cells(row, personal, 'personal'),
        ]),
      );
    }
    return data;
  },
};
