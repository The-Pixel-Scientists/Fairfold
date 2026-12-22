// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's contribution to subject access (ADR 0016, ADR 0027):
// the funds a person gave, each classified column keyed by its field id
// with its sensitivity. An award's funds are not included: they say how the
// organisation pays for a grant, and the grant itself is in grants' part.
// The column list copies the classification map, which a module may not
// import; a test keeps them in step. Read in the caller's transaction, so
// row-level security leaves out any other tenant, and whether or not the
// tenant has the module switched on.

import type {
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

type Cell = SubjectDataRow[string];

/** The classified columns of a fund. Every one is internal. */
export const fundColumns = [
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
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
] as const;

const DATES: readonly string[] = ['spend_from', 'spend_by'];

/** The cell for a stored value; a timestamp is its ISO text, and a list its entries. */
const cellValue = (value: unknown): Cell['value'] => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.join(', ');
  return (value ?? null) as Cell['value'];
};

export const fundsSubjectData: SubjectDataContribution<'funds', Tx> = {
  module: 'funds',
  async subjectData(tx, subjectPartyId) {
    const rows = await tx
      .$extendTables<Record<string, Record<string, unknown>>>()
      .selectFrom('funds.fund')
      .select((eb) =>
        fundColumns.map((name) =>
          // A date is read as text so no time zone touches it.
          DATES.includes(name) ? eb.cast<string>(name, 'text').as(name) : eb.ref(name).as(name),
        ),
      )
      .where('donor_party_id', '=', subjectPartyId)
      .orderBy('id')
      .execute();
    return {
      'funds.fund': rows.map((row) =>
        Object.fromEntries(
          fundColumns.map((name): [string, Cell] => [
            `funds.fund.${name}`,
            { value: cellValue(row[name]), sensitivity: 'internal' },
          ]),
        ),
      ),
    };
  },
};
