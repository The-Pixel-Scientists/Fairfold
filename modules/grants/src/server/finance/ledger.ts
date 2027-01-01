// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grants tells Payments for the ledger export (issue 206). Payments
// reads no grants table (ADR 0016), so the API passes it these two reads:
// which grant each instalment it was asked to pay belongs to, with the
// grant's finance reference (migration 0303), and the instalments of
// awards still to pay between two dates. Payments knows which of those it
// has paid, and leaves them out. Money a grantee paid back (migration 0304)
// reaches the export of payments made as a negative line.

import type { PaymentBasis } from '../../contracts/index.ts';
import { withdrawnOffers } from '../award/status.ts';
import { applicationCurrencies } from '../currency.ts';
import type { Tx } from '../programme/tables.ts';
import { financeDb } from './tables.ts';

type ReferenceTable = {
  'grants.application': { status: string };
  'grants.finance_reference': { application_id: string; reference: string };
  'grants.repayment': {
    id: string;
    application_id: string;
    amount_minor: string;
    received_on: string;
    reference: string | null;
    status: 'recorded' | 'voided';
  };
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
  /** The grant's currency (#144). */
  readonly currency: string;
  readonly basis: PaymentBasis;
  /** Whether the instalment was sent to Payments, which knows where it stands. */
  readonly sent: boolean;
  /** Whether its award is closed or its offer withdrawn, so that it is owed only while Payments has it to pay. */
  readonly over: boolean;
}

/** Money a grantee paid back, as the ledger export shows it. */
export interface LedgerRepayment extends LedgerGrant {
  readonly repaymentId: string;
  readonly payeeId: string;
  readonly receivedOn: string;
  readonly amountMinor: number;
  /** The grant's currency (#144). */
  readonly currency: string;
  /** The funder's own reference for the money, if recorded. */
  readonly repaymentReference: string | null;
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

  /** Which of `instalmentIds` are of a grant whose offer has since been withdrawn (#1129). */
  async withdrawn(tx: Tx, instalmentIds: readonly string[]): Promise<ReadonlySet<string>> {
    const grants = await this.grants(tx, instalmentIds);
    const takenBack = await withdrawnOffers(tx, [
      ...new Set([...grants.values()].map((grant) => grant.grantId)),
    ]);
    return new Set(
      [...grants].flatMap(([id, { grantId }]) => (takenBack.has(grantId) ? [id] : [])),
    );
  },

  /**
   * The instalments of awards that are not paid, due between `from` and `to`,
   * soonest first, at most `limit`. Of an award that is over, only those once
   * sent to Payments, which knows whether it still has them to pay (#1132).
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
        // The payee: the organisation, or the person for an individual's grant (#209).
        eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
        eb.cast<string>('p.due_on', 'text').as('due_on'),
        'p.amount_minor',
        'p.basis',
        'p.requested_at',
        'f.reference',
        eb
          .exists(
            eb
              .selectFrom('grants.closeout as c')
              .select('c.id')
              .whereRef('c.application_id', '=', 'p.application_id'),
          )
          .as('closed'),
      ])
      .where('p.paid_on', 'is', null)
      .where('d.outcome', '=', 'accepted')
      .where('a.status', '<>', 'withdrawn')
      // ISO dates compare as text in the same order as dates.
      .where((eb) => eb(eb.cast<string>('p.due_on', 'text'), '>=', from))
      .where((eb) => eb(eb.cast<string>('p.due_on', 'text'), '<=', to))
      // A closed award's unpaid instalments were released when it closed.
      .where((eb) =>
        eb.or([
          eb('p.requested_at', 'is not', null),
          eb.not(
            eb.exists(
              eb
                .selectFrom('grants.closeout as c')
                .select('c.id')
                .whereRef('c.application_id', '=', 'p.application_id'),
            ),
          ),
        ]),
      )
      .orderBy('p.due_on')
      .orderBy('p.id')
      .limit(limit)
      .execute();
    const currencies = await applicationCurrencies(
      tx,
      rows.map((row) => row.application_id),
    );
    const takenBack = await withdrawnOffers(tx, [
      ...new Set(rows.map((row) => row.application_id)),
    ]);
    const isOver = (row: (typeof rows)[number]) =>
      Boolean(row.closed) || takenBack.has(row.application_id);
    return rows
      .filter((row) => row.requested_at !== null || !isOver(row))
      .map((row) => ({
        over: isOver(row),
        instalmentId: row.id,
        grantId: row.application_id,
        reference: row.reference,
        payeeId: row.organisation_id,
        dueOn: row.due_on,
        amountMinor: Number(row.amount_minor),
        currency: currencies.get(row.application_id) ?? 'GBP',
        basis: row.basis,
        sent: row.requested_at !== null,
      }));
  },

  /** Repayments received between `from` and `to`, earliest first, at most `limit`; none voided. */
  async repayments(
    tx: Tx,
    from: string,
    to: string,
    limit: number,
  ): Promise<readonly LedgerRepayment[]> {
    const rows = await ledgerDb(tx)
      .selectFrom('grants.repayment as r')
      .innerJoin('grants.application as a', 'a.id', 'r.application_id')
      .leftJoin('grants.finance_reference as f', 'f.application_id', 'r.application_id')
      .select((eb) => [
        'r.id',
        'r.application_id',
        // The payee: the organisation, or the person for an individual's grant (#209).
        eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
        eb.cast<string>('r.received_on', 'text').as('received_on'),
        'r.amount_minor',
        'r.reference as repayment_reference',
        'f.reference',
      ])
      .where('r.status', '=', 'recorded')
      .where((eb) => eb(eb.cast<string>('r.received_on', 'text'), '>=', from))
      .where((eb) => eb(eb.cast<string>('r.received_on', 'text'), '<=', to))
      .orderBy('r.received_on')
      .orderBy('r.id')
      .limit(limit)
      .execute();
    const currencies = await applicationCurrencies(
      tx,
      rows.map((row) => row.application_id),
    );
    return rows.map((row) => ({
      repaymentId: row.id,
      grantId: row.application_id,
      reference: row.reference,
      payeeId: row.organisation_id,
      receivedOn: row.received_on,
      amountMinor: Number(row.amount_minor),
      currency: currencies.get(row.application_id) ?? 'GBP',
      repaymentReference: row.repayment_reference,
    }));
  },
};

export type GrantsLedger = typeof grantsLedger;
