// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's contribution to subject access (ADR 0016, ADR 0027): what a
// person gave, promised, was asked for and left, the Gift Aid claimed on
// it, and how they were thanked; and the legacies and thank-yous they
// answer for as a contact. The column lists copy the classification map,
// which a module may not import; a test keeps them in step. Read in the
// caller's transaction, so row-level security leaves out any other tenant,
// and whether or not the tenant has the module switched on.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import { fundraisingDb, type Tx } from './context.ts';

type Cell = SubjectDataRow[string];
type Columns = readonly (readonly [string, Cell['sensitivity']])[];

const internal = (...names: string[]): Columns => names.map((name) => [name, 'internal']);
const personal = (...names: string[]): Columns => names.map((name) => [name, 'personal']);

/**
 * Each table, its classified columns, and its subject path: the columns that
 * hold the party's id or, with a `parent`, the column that joins to the
 * parent's rows. Parents come before the tables joined to them.
 */
export const subjectTables: Readonly<
  Record<string, { by: readonly string[]; parent?: string; columns: Columns }>
> = {
  'fundraising.ask': {
    by: ['party_id'],
    columns: [
      ...internal(
        'amount_minor',
        'campaign_id',
        'closed_on',
        'created_at',
        'created_by',
        'currency',
        'decision_on',
        'fund_id',
        'id',
        'kind_key',
        'likelihood',
        'next_on',
      ),
      ...personal('name', 'next_step', 'note'),
      ...internal(
        'owner_id',
        'party_id',
        'stage_key',
        'stage_since',
        'tenant_id',
        'updated_at',
        'updated_by',
      ),
    ],
  },
  'fundraising.promise': {
    by: ['donor_party_id'],
    columns: [
      ...internal(
        'amount_minor',
        'ask_id',
        'campaign_id',
        'created_at',
        'created_by',
        'currency',
        'donor_party_id',
        'ends_on',
        'frequency',
        'fund_id',
        'id',
        'kind',
        'method_key',
      ),
      ...personal('note'),
      ...internal('starts_on'),
      ...personal('stop_reason'),
      ...internal('stopped_on', 'tenant_id', 'updated_at', 'updated_by', 'waived_minor'),
    ],
  },
  'fundraising.promise_date': {
    by: ['promise_id'],
    parent: 'fundraising.promise',
    columns: [
      ...internal(
        'amount_minor',
        'created_at',
        'created_by',
        'due_on',
        'id',
        'promise_id',
        'tenant_id',
      ),
    ],
  },
  'fundraising.legacy': {
    by: ['donor_party_id', 'contact_party_id'],
    columns: [
      ...internal(
        'campaign_id',
        'closed_on',
        'contact_party_id',
        'created_at',
        'created_by',
        'currency',
        'donor_party_id',
      ),
      ...personal('estate_name'),
      ...internal('estimate_minor', 'expected_on', 'fund_id', 'id'),
      ...personal('note'),
      ...internal('share', 'stage_key', 'tenant_id', 'told_on', 'updated_at', 'updated_by'),
    ],
  },
  'fundraising.gift': {
    by: ['donor_party_id'],
    columns: [
      ...internal(
        'amount_minor',
        'ask_id',
        'benefit_minor',
        'campaign_id',
        'created_at',
        'created_by',
        'currency',
        'deposit_id',
        'donor_party_id',
        'fund_id',
        'gift_aid_bar',
        'given_back_on',
        'id',
        'import_id',
        'legacy_id',
        'method_key',
      ),
      ...personal('note'),
      ...internal('promise_id', 'received_on'),
      ...personal('reference'),
      ...internal('replaces_id'),
      ...personal('restriction'),
      ...internal(
        'status',
        'tenant_id',
        'thanks_due_since',
        'thanks_wanted',
        'updated_at',
        'updated_by',
        'void_reason',
        'voided_at',
        'voided_by',
      ),
    ],
  },
  'fundraising.payment': {
    by: ['gift_id'],
    parent: 'fundraising.gift',
    columns: [
      ...internal(
        'amount_minor',
        'created_at',
        'currency',
        'decided_at',
        'decided_by',
        'deposit_id',
      ),
      ...personal('detail', 'external_id'),
      ...internal('fee_minor', 'gift_id', 'id', 'import_id', 'kind'),
      ...personal('payer_email', 'payer_name', 'payer_ref', 'payment_ref'),
      ...internal('platform', 'source_id', 'status', 'taken_at', 'taken_on', 'tenant_id'),
    ],
  },
  'fundraising.declaration': {
    by: ['donor_party_id'],
    columns: [
      ...personal('address'),
      ...internal(
        'confirmed_on',
        'created_at',
        'created_by',
        'donor_party_id',
        'emptied_at',
        'ended_on',
      ),
      ...personal('first_name'),
      ...internal('from_on', 'gift_id', 'given_on'),
      ...personal('house'),
      ...internal('id', 'keep_until'),
      ...personal('last_name'),
      ...internal('overseas'),
      ...personal('postcode'),
      ...internal('tenant_id'),
      ...personal('title'),
      ...internal('updated_at', 'updated_by', 'way', 'wording'),
    ],
  },
  'fundraising.claim_line': {
    by: ['donor_party_id'],
    columns: [
      ...internal(
        'claim_id',
        'created_at',
        'created_by',
        'declaration_id',
        'donation_minor',
        'donor_party_id',
        'emptied_at',
      ),
      ...personal('first_name'),
      ...internal('gift_id', 'given_on'),
      ...personal('house'),
      ...internal('id', 'keep_until', 'kind'),
      ...personal('last_name'),
      ...internal('overseas'),
      ...personal('postcode'),
      ...internal('tenant_id'),
      ...personal('title'),
    ],
  },
  'fundraising.small_line': {
    by: ['gift_id'],
    parent: 'fundraising.gift',
    columns: [
      ...internal(
        'amount_minor',
        'claim_id',
        'created_at',
        'created_by',
        'gift_id',
        'given_on',
        'id',
        'kind',
        'tenant_id',
      ),
    ],
  },
  'fundraising.letter': {
    by: ['donor_party_id', 'person_id'],
    columns: [
      ...personal('body'),
      ...internal(
        'created_at',
        'created_by',
        'donor_party_id',
        'id',
        'outcome_code',
        'person_id',
        'receipt_for',
        'sent_on',
        'status',
      ),
      ...personal('subject'),
      ...internal('template_key', 'tenant_id', 'thanks', 'way'),
    ],
  },
  'fundraising.letter_gift': {
    by: ['letter_id'],
    parent: 'fundraising.letter',
    columns: [...internal('gift_id', 'id', 'letter_id', 'tenant_id')],
  },
};

/** The cell for a stored value: a timestamp is its ISO text. */
function cellValue(value: unknown): Cell['value'] {
  if (value instanceof Date) return value.toISOString();
  return (value ?? null) as Cell['value'];
}

const isDay = (name: string): boolean =>
  name.endsWith('_on') || name === 'keep_until' || name === 'stage_since';

const PAYMENT = 'fundraising.payment';

/**
 * Payments nobody has made a gift of that say this person paid: by what the
 * service calls them on their gifts, or by the address on their record.
 */
async function unmatchedPayments(tx: Tx, partyId: string): Promise<string[]> {
  const person = await tx
    .$extendTables<Record<string, Record<string, string | null>>>()
    .selectFrom('party.person')
    .select('email')
    .where('id', '=', partyId)
    .executeTakeFirst();
  const email = person?.['email'] ?? null;
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.payment as p')
    .select('p.id')
    .where('p.gift_id', 'is', null)
    .where((eb) =>
      eb.or([
        eb.exists(
          eb
            .selectFrom('fundraising.payment as known')
            .innerJoin('fundraising.gift as g', 'g.id', 'known.gift_id')
            .select('known.id')
            .whereRef('known.platform', '=', 'p.platform')
            .whereRef('known.payer_ref', '=', 'p.payer_ref')
            .where('g.donor_party_id', '=', partyId),
        ),
        ...(email === null
          ? []
          : [eb(eb.fn<string>('lower', ['p.payer_email']), '=', email.toLowerCase())]),
      ]),
    )
    .execute();
  return rows.map(({ id }) => id);
}

export const fundraisingSubjectData: SubjectDataContribution<'fundraising', Tx> = {
  module: 'fundraising',
  async subjectData(tx, subjectPartyId) {
    const data: SubjectData = {};
    const ids: Record<string, string[]> = {};
    const unmatched = await unmatchedPayments(tx, subjectPartyId);
    for (const [table, { by, parent, columns }] of Object.entries(subjectTables)) {
      const values = parent === undefined ? [subjectPartyId] : (ids[parent] ?? []);
      const rows =
        values.length === 0 && (table !== PAYMENT || unmatched.length === 0)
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
              .where((eb) =>
                eb.or([
                  // SQL has no empty `in ()`, and somebody with no gift yet may have paid.
                  ...(values.length === 0 ? [] : by.map((column) => eb(column, 'in', values))),
                  ...(unmatched.length > 0 && table === PAYMENT ? [eb('id', 'in', unmatched)] : []),
                ]),
              )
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
