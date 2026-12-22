// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' contribution to subject access (ADR 0016, ADR 0027, ADR 0043):
// the payee's bank details versions, with who approved and how each was
// checked, the payments asked for them, the run items that paid them, the
// finance tasks on those payments and the references the funder's finance
// system uses for them. Runs and their approvals name no payee, so none is
// included. The column lists copy the classification map, which a module
// may not import; a test keeps them in step. Read in the caller's
// transaction, so row-level security leaves out any other tenant, and
// whether or not the tenant has the module switched on.
//
// The sealed bank details stay sealed (migration 0391): each sealed value
// and the fingerprint is given as `SEALED`, or null where there is none,
// and a member who may manage bank details can show them in Payments. Only
// the reveal route and the payment file open them.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];
type Columns = readonly (readonly [string, Cell['sensitivity']])[];

const internal = (...names: string[]): Columns => names.map((name) => [name, 'internal']);
const personal = (...names: string[]): Columns => names.map((name) => [name, 'personal']);

/** What a sealed value or the fingerprint shows in the export. */
export const SEALED = 'Held sealed. Payments can show it to a member who may manage bank details.';

/** Columns held sealed or hashed, which the export never shows. */
const sealedColumns: ReadonlySet<string> = new Set([
  'account_name',
  'sort_code',
  'account_number',
  'roll_number',
  'bank_code',
  'cop_name',
  'fingerprint',
]);

const approvalLink = internal(
  'tenant_id',
  'id',
  'approval_request_id',
  'definition_key',
  'step_id',
);

/**
 * Each table, its classified columns, and its subject path: the column that
 * holds the payee's party id or, with a `parent`, the column that joins to
 * the parent's rows. Parents come before the tables joined to them.
 */
export const subjectTables: Readonly<
  Record<string, { column: string; parent?: string; columns: Columns }>
> = {
  'finance.bank_account_version': {
    column: 'payee_party_id',
    columns: [
      ...internal('tenant_id', 'id', 'payee_party_id', 'kind', 'country', 'bic'),
      ...personal('bank_code', 'account_name', 'sort_code', 'account_number', 'roll_number'),
      ...internal('key_version'),
      ...personal('account_last4', 'fingerprint'),
      ...internal('cop_result'),
      ...personal('cop_name'),
      ...internal(
        'status',
        'proposed_by',
        'proposed_at',
        'approved_at',
        'active_from',
        'closed_by',
        'closed_at',
        'close_reason',
        'details_deleted_at',
      ),
    ],
  },
  'finance.bank_account_version_approval': {
    column: 'version_id',
    parent: 'finance.bank_account_version',
    columns: [...approvalLink, ...internal('version_id')],
  },
  'finance.bank_account_verification': {
    column: 'version_id',
    parent: 'finance.bank_account_version',
    columns: internal(
      'tenant_id',
      'id',
      'version_id',
      'verified_by',
      'method',
      'result_seen',
      'verified_at',
    ),
  },
  'finance.payment_request': {
    column: 'payee_party_id',
    columns: internal(
      'tenant_id',
      'id',
      'payee_party_id',
      'amount_minor',
      'currency',
      'due_on',
      'source_module',
      'source_kind',
      'source_id',
      'status',
      'requested_by',
      'requested_at',
      'paid_on',
      'cancelled_by',
      'cancelled_at',
      'base_currency',
      'rate',
      'base_amount_minor',
      'returned_on',
      'returned_reason',
      'returned_note',
      'returned_by',
      'returned_at',
      'again_of',
    ),
  },
  'finance.payment_run_item': {
    column: 'payee_party_id',
    columns: internal(
      'tenant_id',
      'id',
      'run_id',
      'request_id',
      'bank_account_version_id',
      'payee_party_id',
      'amount_minor',
      'currency',
      'new_account',
    ),
  },
  'finance.payment_task': {
    column: 'payment_request_id',
    parent: 'finance.payment_request',
    columns: internal('tenant_id', 'id', 'task_id', 'payment_request_id'),
  },
  'finance.reference': {
    column: 'payee_party_id',
    columns: internal(
      'tenant_id',
      'id',
      'payee_party_id',
      'payment_request_id',
      'reference',
      'created_at',
      'updated_at',
      'updated_by',
    ),
  },
};

type Tables = Record<string, Record<string, unknown>>;
type StoredRow = Record<string, unknown>;

/** The cell for a stored value: a timestamp is its ISO text, a sealed value only that it is held. */
function cellValue(column: string, value: unknown): Cell['value'] {
  if (value === null || value === undefined) return null;
  if (sealedColumns.has(column)) return SEALED;
  if (value instanceof Date) return value.toISOString();
  return value as Cell['value'];
}

function rowsOf(
  tx: Tx,
  table: string,
  matching: string,
  columns: Columns,
  values: readonly string[],
): Promise<StoredRow[]> {
  if (values.length === 0) return Promise.resolve([]);
  return tx
    .$extendTables<Tables>()
    .selectFrom(table)
    .select((eb) =>
      columns.map(([name]) =>
        // A date is read as text so no time zone touches it.
        name.endsWith('_on') ? eb.cast<string>(name, 'text').as(name) : eb.ref(name).as(name),
      ),
    )
    .where(matching, 'in', values)
    .orderBy('id')
    .execute();
}

export const financeSubjectData: SubjectDataContribution<'finance', Tx> = {
  module: 'finance',
  async subjectData(tx, subjectPartyId) {
    const data: SubjectData = {};
    const read: Record<string, StoredRow[]> = {};
    for (const [table, { column, parent, columns }] of Object.entries(subjectTables)) {
      const rows = await rowsOf(
        tx,
        table,
        column,
        columns,
        parent === undefined
          ? [subjectPartyId]
          : (read[parent] ?? []).map((row) => String(row['id'])),
      );
      read[table] = rows;
      data[table] = rows.map((row) =>
        Object.fromEntries(
          columns.map(([name, sensitivity]) => [
            `${table}.${name}`,
            { value: cellValue(name, row[name]), sensitivity },
          ]),
        ),
      );
    }
    return data;
  },
};
