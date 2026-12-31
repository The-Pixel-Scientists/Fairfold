// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership module's contribution to subject access (ADR 0016, ADR
// 0027): the party's member row and everything under it, with any membership
// they look after for an organisation, places booked in their name and
// emails sent to them. The lists below copy the classification map, which a
// module may not import; a test keeps them in step, and the platform checks
// every cell against the map again before writing it. Read in the caller's
// transaction, so row-level security leaves out any other tenant, and
// whether or not the tool is switched on.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];

interface SubjectTable {
  /** The columns that name the row this one belongs to. */
  readonly through: readonly string[];
  /** The table that row is in, or null for a row that names the party itself. */
  readonly parent: string | null;
  readonly internal: readonly string[];
  readonly personal: readonly string[];
}

const changed = ['created_at', 'created_by', 'updated_at', 'updated_by'] as const;

/** Each table about a party, parents before the rows that name them. */
export const subjectTables: Readonly<Record<string, SubjectTable>> = {
  'membership.member': {
    through: ['person_id', 'organisation_id'],
    parent: null,
    internal: [
      'tenant_id',
      'id',
      'person_id',
      'organisation_id',
      'number',
      'status',
      'grade_id',
      'joined_on',
      'returned_on',
      'ended_on',
      'leaving_reason_id',
      ...changed,
    ],
    personal: ['note'],
  },
  'membership.contact': {
    through: ['person_id'],
    parent: null,
    internal: ['tenant_id', 'id', 'member_id', 'person_id', 'created_at', 'created_by'],
    personal: [],
  },
  'membership.application': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: [
      'tenant_id',
      'id',
      'member_id',
      'kind',
      'grade_id',
      'from_grade_id',
      'source',
      'response_id',
      'status',
      'decided_at',
      'decided_by',
      'approval_request_id',
      'definition_key',
      'step_id',
      ...changed,
    ],
    personal: ['message', 'decision_words'],
  },
  'membership.term': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: ['tenant_id', 'id', 'member_id', 'grade_id', 'starts_on', 'ends_on', ...changed],
    personal: [],
  },
  'membership.charge': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: [
      'tenant_id',
      'id',
      'member_id',
      'kind',
      'amount_minor',
      'currency',
      'due_on',
      'status',
      'settled_on',
      'write_off_reason_id',
      'grade_id',
      'covers_from',
      'covers_to',
      'term_id',
      ...changed,
    ],
    personal: ['words'],
  },
  'membership.payment': {
    through: ['charge_id'],
    parent: 'membership.charge',
    internal: [
      'tenant_id',
      'id',
      'charge_id',
      'amount_minor',
      'kind',
      'paid_on',
      'method_id',
      'corrects_id',
      'created_at',
      'created_by',
      'updated_at',
    ],
    personal: ['reference'],
  },
  'membership.notice': {
    through: ['person_id'],
    parent: null,
    internal: [
      'tenant_id',
      'id',
      'member_id',
      'person_id',
      'kind',
      'term_id',
      'step',
      'moved_from',
      'moved_to',
      'status',
      'outcome_code',
      'created_at',
      'updated_at',
    ],
    personal: [],
  },
  'membership.booking': {
    through: ['person_id'],
    parent: null,
    internal: [
      'tenant_id',
      'id',
      'event_id',
      'member_id',
      'person_id',
      'attendee_id',
      'status',
      'source',
      'charge_id',
      ...changed,
    ],
    personal: [],
  },
  'membership.plan': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: ['tenant_id', 'id', 'member_id', 'starts_on', 'ends_on', ...changed],
    personal: ['aims', 'looking_back'],
  },
  'membership.goal': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: ['tenant_id', 'id', 'member_id', 'plan_id', 'due_on', 'done_on', ...changed],
    personal: ['words', 'how', 'came_of_it'],
  },
  'membership.activity': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: [
      'tenant_id',
      'id',
      'member_id',
      'done_on',
      'kind_id',
      'amount',
      'goal_id',
      'booking_id',
      ...changed,
    ],
    personal: ['title', 'learned'],
  },
  'membership.evidence': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: [
      'tenant_id',
      'id',
      'member_id',
      'activity_id',
      'file_id',
      'created_at',
      'created_by',
    ],
    personal: [],
  },
  'membership.review_member': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: [
      'tenant_id',
      'id',
      'review_id',
      'member_id',
      'rank',
      'status',
      'sent_at',
      'decided_at',
      'decided_by',
      ...changed,
    ],
    personal: ['answer', 'note'],
  },
  'membership.directory_entry': {
    through: ['member_id'],
    parent: 'membership.member',
    internal: [
      'tenant_id',
      'id',
      'member_id',
      'shown',
      'for_anyone',
      'show_email',
      'interest_ids',
      ...changed,
    ],
    personal: ['about', 'place', 'link'],
  },
};

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

/** Rows read in one statement when a person has many. */
const BATCH = 1000;

export const membershipSubjectData: SubjectDataContribution<'membership', Tx> = {
  module: 'membership',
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
            .where((eb) =>
              eb.or(through.map((column) => eb(column, 'in', parents.slice(start, start + BATCH)))),
            )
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
