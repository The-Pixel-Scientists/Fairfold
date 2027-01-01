// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' part of a party merge (ADR 0025, ADR 0043), run in the merge's
// own transaction whether or not Payments is switched on for the tenant.
// Bank details and payments belong to the payee they were checked and
// approved for, so a merge never moves them: a merge whose loser is a payee
// is refused, and staff deal with the payee's bank details and payments
// first. So is a merge whose loser is on the accounts package's records,
// which name one of the package's own contacts. Money owed holds no account
// and follows its payer to the survivor, and a reminder follows whoever it
// was written to (ADR 0073). The tenant is the transaction's.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/finance';
import { restoreResult, type RepointParty } from '@pixel-scientists/party/contracts';

type Tx = Transaction<unknown>;

/** The finance tables that name a payee. */
const payeeTables = [
  'finance.bank_account_version',
  'finance.payment_request',
  'finance.payment_run_item',
  'finance.payment_run_cancelled_item',
  'finance.reference',
] as const;

/** The tables of the link to the accounts package that name a party. */
const accountsTables = ['finance.accounts_contact', 'finance.accounts_record'] as const;

const tables = (tx: Tx) =>
  tx.$extendTables<
    Pick<
      DB,
      | (typeof payeeTables)[number]
      | (typeof accountsTables)[number]
      | 'finance.owed'
      | 'finance.owed_chase'
    >
  >();

/** Which rows a move may touch: every one that names the party, or only these. */
type Among = Readonly<Record<MovingTable, readonly string[]>> | undefined;
type MovingTable = 'finance.owed' | 'finance.owed_chase';

/**
 * Gives the money owed, and the reminders about it, that name `from` to
 * `to`, and answers the ids changed. A person who owes money is also who
 * its reminders are written to, so one reminder can name them twice.
 */
async function move(tx: Tx, from: string, to: string, among?: Among) {
  const db = tables(tx);
  const within = (table: MovingTable) => among?.[table];
  const owed = await db
    .updateTable('finance.owed')
    .set({ payer_party_id: to })
    .where('payer_party_id', '=', from)
    .$if(among !== undefined, (query) => query.where('id', 'in', oneOrMore(within('finance.owed'))))
    .returning('id')
    .execute();
  const chases = new Set<string>();
  for (const column of ['payer_party_id', 'person_id'] as const) {
    const changed = await db
      .updateTable('finance.owed_chase')
      .set({ [column]: to })
      .where(column, '=', from)
      .$if(among !== undefined, (query) =>
        query.where('id', 'in', oneOrMore(within('finance.owed_chase'))),
      )
      .returning('id')
      .execute();
    for (const { id } of changed) chases.add(id);
  }
  return [
    ...owed.map(({ id }) => ({ table: 'finance.owed' as const, rowId: id })),
    ...[...chases].map((id) => ({ table: 'finance.owed_chase' as const, rowId: id })),
  ];
}

/** SQL has no empty `IN ()`: no ids is one that no row has. */
const NO_ROW = '00000000-0000-0000-0000-000000000000';
const oneOrMore = (ids: readonly string[] | undefined): readonly string[] =>
  ids === undefined || ids.length === 0 ? [NO_ROW] : ids;

export const financeRepoint: RepointParty<Tx> = {
  module: 'finance',
  async repoint(tx, { loserId, survivorId }) {
    const db = tables(tx);
    for (const table of payeeTables) {
      const row = await db
        .selectFrom(table)
        .select('id')
        .where('payee_party_id', '=', loserId)
        .limit(1)
        .executeTakeFirst();
      if (row !== undefined) return { ok: false, conflict: 'module_refused' };
    }
    for (const table of accountsTables) {
      const row = await db
        .selectFrom(table)
        .select('id')
        .where('party_id', '=', loserId)
        .limit(1)
        .executeTakeFirst();
      if (row !== undefined) return { ok: false, conflict: 'module_refused' };
    }
    const moved = await move(tx, loserId, survivorId);
    return { ok: true, rows: moved.map((row) => ({ ...row, change: 'repointed' as const })) };
  },
  async restore(tx, { loserId, survivorId, rows }) {
    const idsIn = (table: MovingTable) =>
      rows.filter((row) => row.table === table).map((row) => row.rowId);
    const back = await move(tx, survivorId, loserId, {
      'finance.owed': idsIn('finance.owed'),
      'finance.owed_chase': idsIn('finance.owed_chase'),
    });
    return restoreResult(rows, back.length);
  },
};
