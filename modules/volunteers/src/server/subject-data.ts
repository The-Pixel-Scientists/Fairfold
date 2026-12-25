// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers module's contribution to subject access (ADR 0016, ADR
// 0027): the person's volunteer row and everything under it. The lists below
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

const VOLUNTEER = 'volunteers.volunteer';

/** Each table under a person, parents before the rows that name them. */
export const subjectTables: Readonly<Record<string, SubjectTable>> = {
  [VOLUNTEER]: {
    through: 'person_id',
    parent: null,
    internal: [
      'tenant_id',
      'id',
      'person_id',
      'since_on',
      'left_on',
      'back_on',
      'leaving_reason_id',
      ...changed,
    ],
    personal: ['note'],
  },
  'volunteers.involvement': {
    through: 'volunteer_id',
    parent: VOLUNTEER,
    internal: [
      'tenant_id',
      'id',
      'volunteer_id',
      'role_id',
      'stage_id',
      'source',
      'response_id',
      'started_on',
      'ended_on',
      ...changed,
    ],
    personal: ['message'],
  },
  'volunteers.stage_move': {
    through: 'involvement_id',
    parent: 'volunteers.involvement',
    internal: [
      'tenant_id',
      'id',
      'involvement_id',
      'from_stage_id',
      'to_stage_id',
      'missing',
      'created_at',
      'created_by',
    ],
    personal: ['note'],
  },
  'volunteers.evidence': {
    through: 'volunteer_id',
    parent: VOLUNTEER,
    internal: [
      'tenant_id',
      'id',
      'volunteer_id',
      'requirement_id',
      'status',
      'level',
      'seen_on',
      'seen_by',
      'expires_on',
      'soon_told_at',
      'lapsed_told_at',
      ...changed,
    ],
    personal: ['detail'],
  },
  'volunteers.thanks': {
    through: 'volunteer_id',
    parent: VOLUNTEER,
    internal: ['tenant_id', 'id', 'volunteer_id', 'kind_id', 'given_on', 'shown', ...changed],
    personal: ['message'],
  },
  'volunteers.booking': {
    through: 'volunteer_id',
    parent: VOLUNTEER,
    internal: ['tenant_id', 'id', 'shift_id', 'volunteer_id', 'status', 'source', ...changed],
    personal: [],
  },
  'volunteers.hours': {
    through: 'volunteer_id',
    parent: VOLUNTEER,
    internal: [
      'tenant_id',
      'id',
      'volunteer_id',
      'role_id',
      'booking_id',
      'worked_on',
      'minutes',
      'status',
      'decided_at',
      'decided_by',
      ...changed,
    ],
    personal: ['note', 'return_note'],
  },
  'volunteers.expense_claim': {
    through: 'volunteer_id',
    parent: VOLUNTEER,
    internal: [
      'tenant_id',
      'id',
      'volunteer_id',
      'status',
      'currency',
      'total_minor',
      'approval_request_id',
      'definition_key',
      'step_id',
      'paid_on',
      'paid_by',
      'paid_reference',
      ...changed,
    ],
    personal: ['note', 'return_note'],
  },
  'volunteers.expense_item': {
    through: 'claim_id',
    parent: 'volunteers.expense_claim',
    internal: [
      'tenant_id',
      'id',
      'claim_id',
      'kind_id',
      'position',
      'spent_on',
      'quantity',
      'amount_minor',
      'receipt_seen',
      'created_at',
      'created_by',
    ],
    personal: ['detail'],
  },
  'volunteers.receipt': {
    through: 'claim_id',
    parent: 'volunteers.expense_claim',
    internal: ['tenant_id', 'id', 'claim_id', 'file_id', 'created_at', 'created_by'],
    personal: [],
  },
  'volunteers.notice': {
    through: 'volunteer_id',
    parent: VOLUNTEER,
    internal: [
      'tenant_id',
      'id',
      'volunteer_id',
      'kind',
      'shift_id',
      'shifts',
      'status',
      'outcome_code',
      'created_at',
      'updated_at',
    ],
    personal: [],
  },
};

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

/** Rows read in one statement when a person has many. */
const BATCH = 1000;

export const volunteersSubjectData: SubjectDataContribution<'volunteers', Tx> = {
  module: 'volunteers',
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
