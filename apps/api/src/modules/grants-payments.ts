// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments as grants reaches it (ADR 0052): Payments' own contract, with
// each instalment of an award as the source of a request. Grants holds the
// instalment and Payments the request; neither reads the other's tables,
// and both change in the request's one transaction.

import {
  financeOwed,
  financeOwedOnGrant,
  financePayments,
  type LedgerSources,
} from '@pixel-scientists/finance/server';
import { grantsLedger, type GrantsPayments } from '@pixel-scientists/grants/server';

import { switchedOn, switchedOnSince } from './switched-on.ts';

const SOURCE = { module: 'grants', kind: 'award_payment' } as const;

type Caller = Parameters<typeof financePayments.request>[1];

export const grantsPayments: GrantsPayments = {
  on: (tx) => switchedOn(tx, 'finance'),
  since: (tx) => switchedOnSince(tx, 'finance'),

  // The context is the request's own, whose audit takes any module's
  // actions; each module sees it narrowed to its own.
  async request(tx, context, ask) {
    const answer = await financePayments.request(tx, context as unknown as Caller, {
      payeePartyId: ask.payeePartyId,
      amountMinor: ask.amountMinor,
      currency: ask.currency,
      dueOn: ask.dueOn,
      source: { ...SOURCE, id: ask.paymentId },
    });
    return 'noRate' in answer ? answer : 'sent';
  },

  cancel: (tx, context, paymentId) =>
    financePayments.cancel(tx, context as unknown as Caller, { ...SOURCE, id: paymentId }),

  async states(tx, paymentIds) {
    const states = await financePayments.states(tx, SOURCE, paymentIds);
    return new Map(
      [...states].map(([id, { status, paidOn, cameBackOn }]) => [
        id,
        {
          status: status === 'paid' || status === 'in_run' ? status : 'waiting',
          paidOn,
          cameBackOn,
        },
      ]),
    );
  },

  holdsRepayment: async (tx, repaymentId) =>
    (await switchedOn(tx, 'finance')) && (await financeOwed.holds(tx, repaymentId)),

  owedOn: async (tx, grantId, lock) =>
    (await switchedOn(tx, 'finance')) ? financeOwedOnGrant.open(tx, grantId, lock) : [],

  settleOwed: (tx, context, paid) =>
    financeOwedOnGrant.settle(tx, context as unknown as Caller, paid),
};

/** The instalments among the sources of some requests. */
const instalmentsIn = (sources: Parameters<LedgerSources['grantsOf']>[1]): string[] =>
  sources
    .filter((source) => source.module === SOURCE.module && source.kind === SOURCE.kind)
    .map((source) => source.id);

/**
 * What grants tells Payments' ledger export (issue 206): the grant of each
 * instalment Payments was asked to pay, and the instalments still to pay.
 */
export const grantsLedgerSources: LedgerSources = {
  async grantsOf(tx, sources) {
    return grantsLedger.grants(tx, instalmentsIn(sources));
  },

  withdrawn(tx, sources) {
    return grantsLedger.withdrawn(tx, instalmentsIn(sources));
  },

  async commitments(tx, from, to, limit) {
    const rows = await grantsLedger.commitments(tx, from, to, limit);
    return rows.map((row) => ({
      grantId: row.grantId,
      reference: row.reference,
      payeeId: row.payeeId,
      dueOn: row.dueOn,
      amountMinor: row.amountMinor,
      currency: row.currency,
      basis: row.basis,
      over: row.over,
      source: { ...SOURCE, id: row.instalmentId },
    }));
  },

  repayments(tx, from, to, limit) {
    return grantsLedger.repayments(tx, from, to, limit);
  },
};
