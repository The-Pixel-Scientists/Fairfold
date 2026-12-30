// SPDX-License-Identifier: AGPL-3.0-or-later
//
// crm's contribution to subject access (ADR 0016, ADR 0027): the subject's
// rows in every crm table whose subject path is a party column, each
// classified column keyed by its field id with its sensitivity. Segment
// membership is worked out when read and stores nothing, so it has no rows.
// The lists below copy the classification map, which a module may not
// import; a test keeps them in step, and the platform checks every cell
// against the map again before writing it. Read in the caller's transaction,
// so row-level security leaves out any other tenant, and whether or not crm
// is switched on for it.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';
import { addressInEmails } from '@pixel-scientists/party/server';

import type { Tx } from './context.ts';
import { emailsNaming } from './emails-naming.ts';

type Cell = SubjectDataRow[string];
type Sensitivity = Cell['sensitivity'];

const internal = (...names: string[]) => names.map((name) => [name, 'internal'] as const);
const personal = (...names: string[]) => names.map((name) => [name, 'personal'] as const);

/** Each table, the column or columns that hold the subject's party id, and its classified columns. */
export const subjectTables: Readonly<
  Record<
    string,
    {
      subjectColumn: string | readonly [string, string, ...string[]];
      columns: readonly (readonly [string, Sensitivity])[];
    }
  >
> = {
  'crm.relationship': {
    subjectColumn: ['from_party_id', 'to_party_id'],
    columns: internal(
      'tenant_id',
      'id',
      'kind',
      'custom_kind_id',
      'from_party_id',
      'from_kind',
      'to_party_id',
      'to_kind',
      'starts_on',
      'ends_on',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
    ),
  },
  'crm.list_member': {
    subjectColumn: 'party_id',
    columns: internal(
      'tenant_id',
      'id',
      'list_id',
      'party_id',
      'added_by',
      'created_at',
      'updated_at',
    ),
  },
  'crm.interaction': {
    subjectColumn: 'party_id',
    columns: [
      ...internal(
        'tenant_id',
        'id',
        'party_id',
        'kind',
        'occurred_at',
        'source_module',
        'source_entity_type',
        'source_entity_id',
        'recorded_by',
        'logged_email_id',
        'created_at',
        'updated_at',
      ),
      ...personal('summary'),
    ],
  },
  'crm.merge_record': {
    subjectColumn: ['loser_id', 'survivor_id'],
    columns: internal(
      'tenant_id',
      'id',
      'kind',
      'action',
      'loser_id',
      'survivor_id',
      'repointed_counts',
      'preview_hash',
      'loser_prior_status',
      'reverses_id',
      'merged_by',
      'merged_at',
    ),
  },
  'crm.duplicate_dismissal': {
    subjectColumn: ['party_id', 'other_party_id'],
    columns: internal(
      'tenant_id',
      'id',
      'kind',
      'party_id',
      'other_party_id',
      'reason',
      'created_at',
      'updated_at',
      'created_by',
      'updated_by',
    ),
  },
  'crm.import_row': {
    subjectColumn: ['created_party_id', 'duplicate_party_id', 'matched_party_id'],
    columns: [
      ...internal(
        'tenant_id',
        'id',
        'job_id',
        'row_number',
        'errors',
        'duplicate_party_id',
        'created_party_id',
        'matched_party_id',
        'changed_fields',
        'outcome',
        'created_at',
        'updated_at',
      ),
      ...personal('cells', 'compared'),
    ],
  },
  'crm.external_reference': {
    subjectColumn: 'party_id',
    columns: [
      ...internal(
        'tenant_id',
        'id',
        'party_id',
        'system',
        'source_id',
        'added_by',
        'created_at',
        'updated_at',
      ),
      ...personal('external_id', 'url'),
    ],
  },
  'crm.logged_email_party': {
    subjectColumn: 'party_id',
    columns: internal('tenant_id', 'id', 'email_id', 'party_id', 'role'),
  },
};

/**
 * The emails logged against the subject (ADR 0062), reached through
 * crm.logged_email_party, or by their address in one kept before they were in the records: what was
 * written in each is about everyone in it.
 */
export const loggedEmailColumns: readonly (readonly [string, Sensitivity])[] = [
  ...internal(
    'tenant_id',
    'id',
    'logged_by',
    'source',
    'direction',
    'sent_at',
    'body_cut',
    'erased_at',
    'created_at',
  ),
  ...personal(
    'message_id',
    'subject',
    'from_name',
    'from_address',
    'to_addresses',
    'cc_addresses',
    'body',
  ),
];

/** What came attached to them: each file's name can say as much as the email does. */
export const loggedEmailFileColumns: readonly (readonly [string, Sensitivity])[] = [
  ...internal('tenant_id', 'id', 'email_id', 'position'),
  ...personal('name'),
  ...internal('file_id', 'refusal'),
];

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date ? value.toISOString() : ((value ?? null) as Cell['value']);

export const crmSubjectData: SubjectDataContribution<'crm', Tx> = {
  module: 'crm',
  async subjectData(tx, subjectPartyId) {
    const db = tx.$extendTables<Tables>();
    const data: SubjectData = {};
    for (const [table, { subjectColumn, columns }] of Object.entries(subjectTables)) {
      const rows = await db
        .selectFrom(table)
        .select(columns.map(([column]) => column))
        .where((eb) =>
          eb.or([subjectColumn].flat().map((column) => eb(column, '=', subjectPartyId))),
        )
        .orderBy('id')
        .execute();
      data[table] = rows.map((row) =>
        Object.fromEntries(
          columns.map(([column, sensitivity]) => [
            `${table}.${column}`,
            { value: cellValue(row[column]), sensitivity },
          ]),
        ),
      );
    }
    const links = await db
      .selectFrom('crm.logged_email_party')
      .select('email_id')
      .where('party_id', '=', subjectPartyId)
      .execute();
    // Those kept before the person was in the records have no link, only their address.
    const address = await addressInEmails(tx, subjectPartyId);
    const unlinked = address === null ? [] : await emailsNaming(tx, subjectPartyId, address);
    const emailIds = [
      ...links.map((link) => String(link['email_id'])),
      ...unlinked.map(({ id }) => id),
    ];
    for (const [table, key, columns] of [
      ['crm.logged_email', 'id', loggedEmailColumns],
      ['crm.logged_email_file', 'email_id', loggedEmailFileColumns],
    ] as const) {
      const rows =
        emailIds.length === 0
          ? []
          : await db
              .selectFrom(table)
              .select(columns.map(([column]) => column))
              .where(key, 'in', emailIds)
              .orderBy('id')
              .execute();
      data[table] = rows.map((row) =>
        Object.fromEntries(
          columns.map(([column, sensitivity]) => [
            `${table}.${column}`,
            { value: cellValue(row[column]), sensitivity },
          ]),
        ),
      );
    }
    return data;
  },
};
