// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grants tells Payments for the ledger export (issue 206). Payments
// reads no grants table (ADR 0016), so the API passes it these two reads:
// which grant each instalment it was asked to pay belongs to, with the
// grant's finance reference (migration 0303), and the instalments of
// awards still to pay between two dates. Payments knows which of those it
// has paid, and leaves them out.

import type { PaymentBasis } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { financeDb } from './tables.ts';

type ReferenceTable = {
  'grants.finance_reference': { application_id: string; reference: string };
};

const ledgerDb = (tx: Tx) => financeDb(tx).$extendTables<ReferenceTable>();

export interface LedgerGrant {
  readonly grantId: string;
  readonly reference: string | null;
}

export interface LedgerCommitment extends LedgerGrant {
  readonly instalmentId: string;
  readonly payeeId: string;
  readonly dueOn: string;
  readonly amountMinor: number;
  readonly basis: PaymentBasis;
  /** Whether the instalment was sent to Payments, which knows where it stands. */
  readonly sent: boolean;
}

export const grantsLedger = {
  /** The grant and its reference for each of `instalmentIds` that is one of the tenant's. */
  async grants(
    tx: Tx,
    instalmentIds: readonly string[],
  ): Promise<ReadonlyMap<string, LedgerGrant>> {
    if (instalmentIds.length === 0) return new Map();
    const rows = await ledgerDb(tx)
      .selectFrom('grants.payment as p')
      .leftJoin('grants.finance_reference as f', 'f.application_id', 'p.application_id')
      .select(['p.id', 'p.application_id', 'f.reference'])
      .where('p.id', 'in', [...instalmentIds])
      .execute();
    return new Map(
      rows.map((row) => [row.id, { grantId: row.application_id, reference: row.reference }]),
    );
  },

  /**
   * The instalments of awards that are not paid and not closed, due between
   * `from` and `to`, soonest first, at most `limit`.
   */
  async commitments(
    tx: Tx,
    from: string,
    to: string,
    limit: number,
  ): Promise<readonly LedgerCommitment[]> {
    const rows = await ledgerDb(tx)
      .selectFrom('grants.payment as p')
      .innerJoin('grants.decision as d', 'd.application_id', 'p.application_id')
      .innerJoin('grants.application as a', 'a.id', 'p.application_id')
      .leftJoin('grants.finance_reference as f', 'f.application_id', 'p.application_id')
      .select((eb) => [
        'p.id',
        'p.application_id',
        'a.organisation_id',
        eb.cast<string>('p.due_on', 'text').as('due_on'),
        'p.amount_minor',
        'p.basis',
        'p.requested_at',
        'f.reference',
      ])
      .where('p.paid_on', 'is', null)
      .where('d.outcome', '=', 'accepted')
      // ISO dates compare as text in the same order as dates.
      .where((eb) => eb(eb.cast<string>('p.due_on', 'text'), '>=', from))
      .where((eb) => eb(eb.cast<string>('p.due_on', 'text'), '<=', to))
      // A closed award's unpaid instalments were released when it closed.
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('grants.closeout as c')
              .select('c.id')
              .whereRef('c.application_id', '=', 'p.application_id'),
          ),
        ),
      )
      .orderBy('p.due_on')
      .orderBy('p.id')
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      instalmentId: row.id,
      grantId: row.application_id,
      reference: row.reference,
      payeeId: row.organisation_id,
      dueOn: row.due_on,
      amountMinor: Number(row.amount_minor),
      basis: row.basis,
      sent: row.requested_at !== null,
    }));
  },
};

export type GrantsLedger = typeof grantsLedger;
