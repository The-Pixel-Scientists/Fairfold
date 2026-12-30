// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's contribution to subject access (ADR 0016, ADR 0027):
// the funds a person gave, and what they said about an award from one, even
// where the fund has another donor now, each classified column keyed by its
// field id with its sensitivity. An award's
// funds are not included: they say how the organisation pays for a grant,
// and the grant itself is in grants' part. Nor is what a fund was charged or
// earned, which is about the organisation's money. The column lists copy the
// classification map, which a module may not import; a test keeps them in
// step. Read in the caller's transaction, so row-level security leaves out
// any other tenant, and whether or not the tenant has the module switched on.

import type {
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];
type Columns = readonly (readonly [string, Cell['sensitivity']])[];

const internal = (...names: string[]): Columns => names.map((name) => [name, 'internal']);
const personal = (...names: string[]): Columns => names.map((name) => [name, 'personal']);

/** Each table that names a donor in donor_party_id, and its classified columns. */
export const subjectTables = {
  'funds.fund': internal(
    'tenant_id',
    'id',
    'name',
    'code',
    'type_key',
    'currency',
    'description',
    'restriction',
    'donor_party_id',
    'uses',
    'spend_from',
    'spend_by',
    'closed_at',
    'keeps_capital',
    'gifts_to_capital',
    'gifts_to_capital_changed_on',
    'ask_donor',
    'created_at',
    'created_by',
    'updated_at',
    'updated_by',
  ),
  'funds.donor_view': [
    ...internal(
      'tenant_id',
      'id',
      'fund_id',
      'donor_party_id',
      'source_module',
      'source_kind',
      'source_id',
      'answer',
      'given_on',
    ),
    ...personal('note'),
    ...internal('created_at', 'created_by', 'removed_at', 'removed_by'),
  ],
} as const satisfies Readonly<Record<string, Columns>>;

const DATES: readonly string[] = ['spend_from', 'spend_by', 'given_on'];

/** A list of dates. */
const DATE_LISTS: readonly string[] = ['gifts_to_capital_changed_on'];

/** The cell for a stored value; a timestamp is its ISO text, and a list its entries. */
const cellValue = (value: unknown): Cell['value'] => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.join(', ');
  return (value ?? null) as Cell['value'];
};

/** The rows of `table` that name `donor`, each column keyed by its field id. */
async function rowsOf(
  tx: Tx,
  table: string,
  columns: Columns,
  donor: string,
): Promise<SubjectDataRow[]> {
  const rows = await tx
    .$extendTables<Record<string, Record<string, unknown>>>()
    .selectFrom(table)
    .select((eb) =>
      columns.map(([name]) =>
        // A date is read as text so no time zone touches it.
        DATES.includes(name)
          ? eb.cast<string>(name, 'text').as(name)
          : DATE_LISTS.includes(name)
            ? eb.fn<string[]>('to_json', [name]).as(name)
            : eb.ref(name).as(name),
      ),
    )
    .where('donor_party_id', '=', donor)
    .orderBy('id')
    .execute();
  return rows.map((row) =>
    Object.fromEntries(
      columns.map(([name, sensitivity]): [string, Cell] => [
        `${table}.${name}`,
        { value: cellValue(row[name]), sensitivity },
      ]),
    ),
  );
}

export const fundsSubjectData: SubjectDataContribution<'funds', Tx> = {
  module: 'funds',
  async subjectData(tx, subjectPartyId) {
    const read = (table: keyof typeof subjectTables) =>
      rowsOf(tx, table, subjectTables[table], subjectPartyId);
    return {
      'funds.fund': await read('funds.fund'),
      'funds.donor_view': await read('funds.donor_view'),
    };
  },
};
