// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities' contribution to subject access (ADR 0016, ADR 0027): the
// projects a person works on from outside, the quotes and contracts they
// supply under with what was approved and paid, and the help they were
// given. The column lists copy the classification map, which a module may
// not import; a test keeps them in step. Read in the caller's transaction,
// so row-level security leaves out any other tenant, and whether or not
// the tenant has the module switched on.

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

/**
 * Each table, its classified columns, and its subject path: the column that
 * holds the party's id or, with a `parent`, the column that joins to the
 * parent's rows. Parents come before the tables joined to them.
 */
export const subjectTables: Readonly<
  Record<string, { column: string; parent?: string; columns: Columns }>
> = {
  'dca.partner': {
    column: 'party_id',
    columns: [
      ...internal('created_at', 'created_by', 'from_on', 'id'),
      ...personal('note'),
      ...internal('party_id', 'project_id', 'role_key', 'tenant_id', 'to_on'),
    ],
  },
  'dca.quote': {
    column: 'supplier_party_id',
    columns: [
      ...internal('amount_minor', 'created_at', 'created_by', 'id'),
      ...personal('note'),
      ...internal('purchase_id', 'received_on', 'supplier_party_id', 'tenant_id', 'valid_until'),
    ],
  },
  'dca.purchase_approval': {
    column: 'quote_id',
    parent: 'dca.quote',
    columns: internal(
      'amount_minor',
      'approval_request_id',
      'created_at',
      'created_by',
      'definition_key',
      'id',
      'purchase_id',
      'quote_id',
      'quotes_held',
      'quotes_wanted',
      'reason',
      'settled_at',
      'settled_by',
      'status',
      'step_id',
      'tenant_id',
      'warnings',
    ),
  },
  'dca.contract': {
    column: 'supplier_party_id',
    columns: internal(
      'category_key',
      'created_at',
      'created_by',
      'currency',
      'end_note',
      'ended_on',
      'ends_on',
      'id',
      'notice_days',
      'project_id',
      'purchase_id',
      'reason',
      'reference',
      'renews',
      'signed_on',
      'starts_on',
      'supplier_party_id',
      'tenant_id',
      'title',
      'updated_at',
      'updated_by',
      'value_minor',
      'warnings',
    ),
  },
  'dca.contract_payment': {
    column: 'contract_id',
    parent: 'dca.contract',
    columns: internal(
      'amount_minor',
      'contract_id',
      'created_at',
      'created_by',
      'description',
      'due_on',
      'id',
      'paid_on',
      'reference',
      'status',
      'tenant_id',
      'updated_at',
      'updated_by',
    ),
  },
  'dca.support': {
    column: 'grantee_party_id',
    columns: [
      ...internal(
        'created_at',
        'created_by',
        'given_by',
        'given_on',
        'grant_id',
        'grantee_party_id',
        'id',
        'kind_key',
        'minutes',
      ),
      ...personal('note'),
      ...internal('project_id', 'tenant_id', 'updated_at', 'updated_by'),
    ],
  },
};

/** The cell for a stored value: a timestamp is its ISO text, and a list its entries. */
function cellValue(value: unknown): Cell['value'] {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.join(', ');
  return (value ?? null) as Cell['value'];
}

const isDay = (name: string): boolean => name.endsWith('_on') || name === 'valid_until';

export const dcaSubjectData: SubjectDataContribution<'dca', Tx> = {
  module: 'dca',
  async subjectData(tx, subjectPartyId) {
    const data: SubjectData = {};
    const ids: Record<string, string[]> = {};
    for (const [table, { column, parent, columns }] of Object.entries(subjectTables)) {
      const values = parent === undefined ? [subjectPartyId] : (ids[parent] ?? []);
      const rows =
        values.length === 0
          ? []
          : await tx
              .$extendTables<Record<string, Record<string, unknown>>>()
              .selectFrom(table)
              .select((eb) =>
                columns.map(([name]) =>
                  // A date is read as text so no time zone touches it.
                  isDay(name) ? eb.cast<string>(name, 'text').as(name) : eb.ref(name).as(name),
                ),
              )
              .where(column, 'in', values)
              .orderBy('id')
              .execute();
      ids[table] = rows.map((row) => String(row['id']));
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
