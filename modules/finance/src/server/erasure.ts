// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' contribution to erasure (ADR 0016, ADR 0027, ADR 0043): the
// sealed bank details of an erased payee. Every version of theirs that no
// payment run used loses its details, whatever its status; the row stays
// with its ids, dates and codes. A version a run used keeps its details as
// the record of where the money went, for as long as the payment is kept
// (ADR 0043: at least 7 years from the payment). The database refuses to
// delete them before then, and the retention sweep does after. The reminders
// written to them about money owed lose their words, and so does what the
// accounts package said was wrong with a record of theirs, which may repeat a
// name (ADR 0073). What was owed and what came in stay, as the payments do.
// Payment requests, run items and references hold ids, amounts, dates and
// codes: they stay, and with the party erased they name nobody. A run item
// also holds the name the payee had when they were put in the run, which goes.
//
// It runs as the erasure job, after the party module's contribution. The
// worker holds the right to set account_number alone on them; the update trigger
// clears the rest (migration 0391), and the database refuses any other
// change to an erased payee's version. A party that party.is_erased() does
// not call erased in this transaction's tenant is skipped, so nothing is
// deleted early and nothing of another tenant is touched. It runs whether
// or not the tenant has the module switched on, and a repeat deletes
// nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { financeDb, type Tx } from './context.ts';

/** What each run holds, or held until it was cancelled. */
const RUN_ITEMS = ['finance.payment_run_item', 'finance.payment_run_cancelled_item'] as const;

/** ADR 0043: at least this long from the payment. */
const KEPT_YEARS = 7;

/** The day the details of a payment made on `paidOn` may go. 29 February runs on to 1 March. */
export function keptUntil(paidOn: string): string {
  const day = new Date(`${paidOn}T00:00:00Z`);
  day.setUTCFullYear(day.getUTCFullYear() + KEPT_YEARS);
  return day.toISOString().slice(0, 10);
}

async function isErased(tx: Tx, partyId: string): Promise<boolean> {
  const { erased } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('party.is_erased', [
          eb.fn<string>('app.current_tenant_id', []),
          eb.cast<string>(eb.val(partyId), 'uuid'),
        ])
        .as('erased'),
    )
    .executeTakeFirstOrThrow();
  return erased;
}

export const financeErasure: ErasureContribution<'finance', Tx> = {
  module: 'finance',
  async erase(tx, subjects) {
    let deleted = 0;
    let reminders = 0;
    let problems = 0;
    const names = { 'finance.payment_run_item': 0, 'finance.payment_run_cancelled_item': 0 };
    const db = financeDb(tx);
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const rows = await db
        .updateTable('finance.bank_account_version as v')
        .set({ account_number: null })
        .where('v.payee_party_id', '=', partyId)
        .where('v.details_deleted_at', 'is', null)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('finance.payment_run_item as i')
                .select('i.id')
                .whereRef('i.tenant_id', '=', 'v.tenant_id')
                .whereRef('i.bank_account_version_id', '=', 'v.id'),
            ),
          ),
        )
        .returning('v.id')
        .execute();
      deleted += rows.length;
      // A reminder still to go is not sent, and none keeps its words.
      const about = db
        .updateTable('finance.owed_chase')
        .where((eb) => eb.or([eb('payer_party_id', '=', partyId), eb('person_id', '=', partyId)]));
      const stopped = await about
        .set({ status: 'skipped', outcome_code: 'erased', subject: null, body: null })
        .where('status', '=', 'waiting')
        .returning('id')
        .execute();
      const cleared = await about
        .set({ subject: null, body: null })
        .where((eb) => eb.or([eb('subject', 'is not', null), eb('body', 'is not', null)]))
        .returning('id')
        .execute();
      reminders += stopped.length + cleared.length;
      const told = await db
        .updateTable('finance.accounts_record')
        .set({ problem_detail: null })
        .where('party_id', '=', partyId)
        .where('problem_detail', 'is not', null)
        .returning('id')
        .execute();
      problems += told.length;
      for (const table of RUN_ITEMS) {
        const unnamed = await db
          .updateTable(table)
          .set({ payee_name: null })
          .where('payee_party_id', '=', partyId)
          .where('payee_name', 'is not', null)
          .returning('id')
          .execute();
        names[table] += unnamed.length;
      }
    }
    return {
      'finance.bank_account_version': deleted,
      'finance.owed_chase': reminders,
      'finance.accounts_record': problems,
      ...names,
    };
  },
  /** The details a payment run used (ADR 0070), until seven years after the last of those payments. */
  async kept(tx, partyIds) {
    if (partyIds.length === 0) return [];
    const row = await financeDb(tx)
      .selectFrom('finance.bank_account_version as v')
      .innerJoin('finance.payment_run_item as i', (join) =>
        join
          .onRef('i.tenant_id', '=', 'v.tenant_id')
          .onRef('i.bank_account_version_id', '=', 'v.id'),
      )
      .innerJoin('finance.payment_run as r', (join) =>
        join.onRef('r.tenant_id', '=', 'i.tenant_id').onRef('r.id', '=', 'i.run_id'),
      )
      .select((eb) => [
        eb.fn.count<string>('v.id').distinct().as('count'),
        eb.fn.countAll<string>().filterWhere('r.paid_on', 'is', null).as('unpaid'),
        eb.cast<string | null>(eb.fn.max('r.paid_on'), 'text').as('paid_on'),
      ])
      .where('v.payee_party_id', 'in', [...partyIds])
      .where('v.details_deleted_at', 'is', null)
      .executeTakeFirstOrThrow();
    return Number(row.count) === 0
      ? []
      : [
          {
            basis: 'payment_records',
            table: 'finance.bank_account_version',
            count: Number(row.count),
            until: Number(row.unpaid) > 0 || row.paid_on === null ? null : keptUntil(row.paid_on),
          },
        ];
  },
};
