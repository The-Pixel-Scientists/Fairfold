// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stripe (ADR 0101), over its balance transactions: every movement of the
// charity's money, in the currency it settles in and with Stripe's fee
// taken off. The key is a restricted one that can only read. Stripe says
// what is in a payout only where it makes the payouts itself, on a
// schedule. For one somebody asked for by hand, what came in before it is
// taken to be in it.

import {
  stripeEntriesSchema,
  stripeOnePayoutSchema,
  stripePayoutsSchema,
  type StripeEntry,
  type StripePayout,
} from '../../contracts/payment-answers.ts';
import type { PaymentKind } from '../../contracts/index.ts';
import {
  askService,
  emailOf,
  refOf,
  wordsOf,
  type ServiceClient,
  type ServiceEntry,
  type ServiceOptions,
  type ServicePayout,
} from './service.ts';

const API = 'https://api.stripe.com/v1/';
/** The answers above are of this version, whatever the account's own is. */
const VERSION = '2026-09-30.endive';
const PAGE = 100;

const idOf = (value: string | { readonly id: string } | null | undefined): string | null =>
  typeof value === 'string' ? value : (value?.id ?? null);

/** What an entry is; null for a payout itself, which is not in what it pays out. */
function kindOf({ type, reporting_category: category, amount }: StripeEntry): PaymentKind | null {
  switch (type) {
    case 'charge':
    case 'payment':
      return amount > 0 ? 'payment' : 'other';
    case 'refund':
    case 'payment_refund':
      return amount < 0 ? 'refund' : 'other';
    case 'payment_failure_refund':
    case 'payment_reversal':
      return amount < 0 ? 'failure' : 'other';
    case 'refund_failure':
      return amount > 0 ? 'dispute_won' : 'other';
    case 'adjustment':
      if (category === 'dispute' && amount < 0) return 'dispute';
      if (category === 'dispute_reversal' && amount > 0) return 'dispute_won';
      return 'other';
    case 'stripe_fee':
    case 'stripe_fx_fee':
    case 'tax_fee':
      return 'fee';
    case 'payout':
      return null;
    default:
      return 'other';
  }
}

export function stripeEntry(entry: StripeEntry): ServiceEntry | null {
  const kind = kindOf(entry);
  const externalId = refOf(entry.id);
  if (kind === null || externalId === null || entry.amount === 0) return null;
  const source = typeof entry.source === 'object' ? entry.source : null;
  const sourceId = idOf(entry.source);
  const about = kind === 'payment' ? sourceId : (idOf(source?.charge) ?? sourceId);
  const named = kind === 'payment';
  return {
    externalId,
    kind,
    paymentRef: refOf(about),
    payerRef: refOf(idOf(source?.customer)),
    takenAt: new Date(entry.created * 1000),
    amountMinor: entry.amount,
    feeMinor: entry.fee,
    currency: entry.currency.toUpperCase(),
    payerName: named ? wordsOf(source?.billing_details?.name, 200) : '',
    payerEmail: named ? emailOf(source?.billing_details?.email ?? source?.receipt_email) : '',
    detail: named ? wordsOf(source?.description ?? entry.description, 300) : '',
  };
}

const payoutStates: Readonly<Partial<Record<string, ServicePayout['status']>>> = {
  paid: 'arrived',
  pending: 'coming',
  in_transit: 'coming',
};

const payoutOf = (payout: StripePayout): ServicePayout => ({
  externalId: payout.id,
  madeAt: new Date(payout.created * 1000),
  // Stripe gives the day as midnight, UTC.
  arrivesOn: new Date(payout.arrival_date * 1000).toISOString().slice(0, 10),
  amountMinor: payout.amount,
  currency: payout.currency.toUpperCase(),
  reference: wordsOf(payout.statement_descriptor ?? 'STRIPE', 100),
  status: payoutStates[payout.status] ?? 'failed',
});

export function stripeClient({ key, fetch }: ServiceOptions): ServiceClient {
  const init = {
    headers: {
      authorization: `Bearer ${key.secret}`,
      accept: 'application/json',
      'stripe-version': VERSION,
    },
  };

  const urlOf = (path: string, query: Readonly<Record<string, string>>): URL => {
    const url = new URL(path, API);
    for (const [name, value] of Object.entries({ ...query, limit: String(PAGE) })) {
      url.searchParams.set(name, value);
    }
    return url;
  };

  async function entries(query: Readonly<Record<string, string>>): Promise<StripeEntry[]> {
    const found: StripeEntry[] = [];
    for (;;) {
      const after = found.at(-1)?.id;
      const page = await askService(
        fetch,
        stripeEntriesSchema,
        urlOf('balance_transactions', {
          ...query,
          'expand[]': 'data.source',
          ...(after === undefined ? {} : { starting_after: after }),
        }),
        init,
      );
      found.push(...page.data);
      if (!page.has_more || page.data.length === 0) return found;
    }
  }

  const seconds = (time: Date) => String(Math.floor(time.getTime() / 1000));

  return {
    overlapDays: 2,

    async read(from, to) {
      const found = await entries({ 'created[gte]': seconds(from), 'created[lt]': seconds(to) });
      return { entries: found.flatMap((entry) => stripeEntry(entry) ?? []), payouts: [] };
    },

    async payouts(since) {
      const found: ServicePayout[] = [];
      let after: string | undefined;
      for (;;) {
        const page = await askService(
          fetch,
          stripePayoutsSchema,
          urlOf('payouts', {
            'arrival_date[gte]': seconds(new Date(`${since}T00:00:00Z`)),
            ...(after === undefined ? {} : { starting_after: after }),
          }),
          init,
        );
        found.push(...page.data.map(payoutOf));
        after = page.data.at(-1)?.id;
        if (!page.has_more || after === undefined) return found;
      }
    },

    async contents(payoutId, missing) {
      const payout = await askService(
        fetch,
        stripeOnePayoutSchema,
        new URL(`payouts/${payoutId}`, API),
        init,
      );
      if (!payout.automatic) return 'not_said';
      if (payout.reconciliation_status !== 'completed') return null;
      const inside = (await entries({ payout: payoutId })).flatMap(
        (entry) => stripeEntry(entry) ?? [],
      );
      const ids = inside.map(({ externalId }) => externalId);
      const wanted = await missing(ids);
      return { ids, entries: inside.filter(({ externalId }) => wanted.has(externalId)) };
    },
  };
}
