// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' part of a party merge (ADR 0025, ADR 0043), run in the merge's
// own transaction whether or not Payments is switched on for the tenant.
// Bank details and payments belong to the payee they were checked and
// approved for, so a merge never moves them: a merge whose loser is a payee
// is refused, and staff deal with the payee's bank details and payments
// first. A loser that is not a payee moves nothing. The tenant is the
// transaction's.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/finance';
import type { RepointParty } from '@pixel-scientists/party/contracts';

type Tx = Transaction<unknown>;

/** The finance tables that name a payee. */
const payeeTables = [
  'finance.bank_account_version',
  'finance.payment_request',
  'finance.payment_run_item',
  'finance.reference',
] as const;

export const financeRepoint: RepointParty<Tx> = {
  module: 'finance',
  async repoint(tx, { loserId }) {
    const db = tx.$extendTables<Pick<DB, (typeof payeeTables)[number]>>();
    for (const table of payeeTables) {
      const row = await db
        .selectFrom(table)
        .select('id')
        .where('payee_party_id', '=', loserId)
        .limit(1)
        .executeTakeFirst();
      if (row !== undefined) return { ok: false, conflict: 'module_refused' };
    }
    return { ok: true, rows: [] };
  },
  /** A merge moved nothing here, so an unmerge has nothing to move back. */
  restore(_tx, { rows }) {
    return Promise.resolve(
      rows.length === 0 ? { ok: true, rows } : { ok: false, conflict: 'module_refused' },
    );
  },
};
