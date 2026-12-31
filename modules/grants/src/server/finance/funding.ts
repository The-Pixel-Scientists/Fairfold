// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grants tells Fund Accounting (ADR 0072): each award the applicant
// has been told of, what it is now worth, and the money paid, still due and
// paid back on it. Fund Accounting reads no grants table (ADR 0016), and
// grants knows nothing of funds. An award not yet released is left out
// (architecture rule 8). Paid follows the payment schedule's own rule: an
// instalment sent to Payments is paid once Payments says so.

import { funderDays } from '@pixel-scientists/db';

import type { PaymentBasis } from '../../contracts/index.ts';
import { withdrawnOffers } from '../award/status.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { applicantNames } from '../applicants.ts';

type FundingTables = {
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    currency: string | null;
    released_at: Date | null;
  };
  'grants.application': {
    id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    round_id: string;
  };
  'grants.round': { id: string; programme_id: string };
  'grants.programme': { id: string; title: string };
  'grants.variation': {
    id: string;
    application_id: string;
    award_after_minor: string;
    status: string;
    settled_at: Date | null;
  };
  'grants.payment': {
    id: string;
    application_id: string;
    due_on: string;
    amount_minor: string;
    basis: PaymentBasis;
    paid_on: string | null;
    requested_at: Date | null;
  };
  'grants.history_payment': {
    id: string;
    application_id: string;
    amount_minor: string;
    currency: string;
    paid_on: string;
  };
  'grants.repayment': {
    id: string;
    application_id: string;
    amount_minor: string;
    received_on: string;
    status: string;
  };
  'grants.closeout': { application_id: string };
};

/** Money on an award: paid, due, or paid back by the grantee, on a day. */
export interface AwardFlow {
  readonly id: string;
  readonly on: string;
  readonly amountMinor: number;
  readonly state: 'spent' | 'promised' | 'returned';
}

export interface AwardFunding {
  /** The application's id, which is the grant's. */
  readonly id: string;
  /** The grantee: an organisation, or a person for an individual's grant. */
  readonly name: string;
  readonly payeeId: string;
  /** The grantee is a person. */
  readonly individual: boolean;
  /** The day the applicant was told, where the funder is. */
  readonly awardedOn: string;
  readonly programme: { readonly id: string; readonly title: string };
  readonly currency: string;
  /** What the award is now worth; for a closed grant or an offer withdrawn, what was paid on it and what Payments still has to pay. */
  readonly amountMinor: number;
  readonly closed: boolean;
  /** Awarded and not in the payment schedule yet. */
  readonly undatedMinor: number;
  /** Not paid yet, and only owed once a condition is met. */
  readonly contingentMinor: number;
  readonly flows: readonly AwardFlow[];
}

const sum = (flows: readonly AwardFlow[]) =>
  flows.reduce((total, flow) => total + flow.amountMinor, 0);

/** Every released award with an amount, or only one of them, or one payee's. */
export async function awardFunding(
  tx: Tx,
  payments: GrantsDependencies['payments'],
  only: { readonly id?: string | undefined; readonly payeeId?: string } = {},
): Promise<readonly AwardFunding[]> {
  const db = tx.$extendTables<FundingTables>();
  let query = db
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select((eb) => [
      'a.id',
      eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('payee_id'),
      'a.organisation_id',
      'd.amount_minor',
      'd.currency',
      'd.released_at',
      'p.id as programme_id',
      'p.title as programme_title',
    ])
    .where('d.outcome', '=', 'accepted')
    .where('d.amount_minor', 'is not', null)
    .where('d.released_at', 'is not', null);
  if (only.id !== undefined) query = query.where('a.id', '=', only.id);
  if (only.payeeId !== undefined) {
    query = query.where(
      (eb) => eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id'),
      '=',
      only.payeeId,
    );
  }
  const awards = await query.orderBy('d.released_at').orderBy('a.id').execute();
  if (awards.length === 0) return [];
  const ids = awards.map((row) => row.id);
  // The day an award was made is the organisation's own day, not the day in UTC.
  const dayOf = await funderDays(tx);

  const variations = await db
    .selectFrom('grants.variation')
    .select(['application_id', 'award_after_minor'])
    .where('application_id', 'in', ids)
    .where('status', '=', 'applied')
    .orderBy('settled_at')
    .orderBy('id')
    .execute();
  const instalments = await db
    .selectFrom('grants.payment')
    .select((eb) => [
      'id',
      'application_id',
      'amount_minor',
      'basis',
      'requested_at',
      eb.cast<string>('due_on', 'text').as('due_on'),
      eb.cast<string | null>('paid_on', 'text').as('paid_on'),
    ])
    .where('application_id', 'in', ids)
    .execute();
  const earlier = await db
    .selectFrom('grants.history_payment')
    .select((eb) => [
      'id',
      'application_id',
      'amount_minor',
      'currency',
      eb.cast<string>('paid_on', 'text').as('paid_on'),
    ])
    .where('application_id', 'in', ids)
    .execute();
  const repayments = await db
    .selectFrom('grants.repayment')
    .select((eb) => [
      'id',
      'application_id',
      'amount_minor',
      eb.cast<string>('received_on', 'text').as('received_on'),
    ])
    .where('application_id', 'in', ids)
    .where('status', '=', 'recorded')
    .execute();
  const closeouts = await db
    .selectFrom('grants.closeout')
    .select('application_id')
    .where('application_id', 'in', ids)
    .execute();

  const sent = instalments.filter((row) => row.requested_at !== null).map((row) => row.id);
  const states =
    sent.length === 0 || payments === undefined ? undefined : await payments.states(tx, sent);
  const names = await applicantNames(
    tx,
    awards.map((row) => row.payee_id),
  );
  // The last variation applied wins.
  const varied = new Map(
    variations.map((row) => [row.application_id, Number(row.award_after_minor)]),
  );
  // An offer taken back is over as a closed grant is: nothing more is sent.
  const closed = new Set([
    ...closeouts.map((row) => row.application_id),
    ...(await withdrawnOffers(tx, ids)),
  ]);
  const instalmentsOf = Map.groupBy(instalments, (row) => row.application_id);
  const earlierOf = Map.groupBy(earlier, (row) => row.application_id);
  const repaymentsOf = Map.groupBy(repayments, (row) => row.application_id);

  return awards.map((award): AwardFunding => {
    const currency = award.currency ?? 'GBP';
    const isClosed = closed.has(award.id);
    const paid: AwardFlow[] = [];
    const due: AwardFlow[] = [];
    let contingentMinor = 0;
    for (const row of instalmentsOf.get(award.id) ?? []) {
      const on = row.requested_at === null ? row.paid_on : (states?.get(row.id)?.paidOn ?? null);
      const flow = { id: row.id, amountMinor: Number(row.amount_minor) };
      if (on === null) {
        // Closing a grant released what was still to pay on it, but not what
        // Payments still has to pay, as one the bank sent back (#1132).
        if (isClosed && states?.has(row.id) !== true) continue;
        due.push({ ...flow, on: row.due_on, state: 'promised' });
        if (row.basis === 'contingent') contingentMinor += flow.amountMinor;
      } else paid.push({ ...flow, on, state: 'spent' });
    }
    for (const row of earlierOf.get(award.id) ?? []) {
      // A payment an earlier system made in another currency draws on no fund here (#215).
      if (row.currency !== currency) continue;
      paid.push({
        id: row.id,
        on: row.paid_on,
        amountMinor: Number(row.amount_minor),
        state: 'spent',
      });
    }
    const returned = (repaymentsOf.get(award.id) ?? []).map((row): AwardFlow => ({
      id: row.id,
      on: row.received_on,
      amountMinor: Number(row.amount_minor),
      state: 'returned',
    }));
    const awardMinor = varied.get(award.id) ?? Number(award.amount_minor);
    return {
      id: award.id,
      name: names.get(award.payee_id) ?? '',
      payeeId: award.payee_id,
      individual: award.organisation_id === null,
      awardedOn: award.released_at === null ? '' : dayOf(award.released_at),
      programme: { id: award.programme_id, title: award.programme_title },
      currency,
      amountMinor: isClosed ? sum(paid) + sum(due) : awardMinor,
      closed: isClosed,
      undatedMinor: isClosed ? 0 : Math.max(0, awardMinor - sum(paid) - sum(due)),
      contingentMinor,
      flows: [...paid, ...due, ...returned],
    };
  });
}
