// SPDX-License-Identifier: AGPL-3.0-or-later
//
// GoCardless (ADR 0101): Direct Debits. Its events say what happened to
// each payment and when. A payment counts once GoCardless has confirmed it,
// and one that fails or is claimed back by the donor's bank after that is
// money that went back. The donor sets their Direct Debit up with
// GoCardless, which holds their bank account; Fairfold reads neither.

import {
  gocardlessCustomerSchema,
  gocardlessEventsSchema,
  gocardlessItemsSchema,
  gocardlessMandateSchema,
  gocardlessOnePayoutSchema,
  gocardlessPaymentSchema,
  gocardlessPayoutsSchema,
  gocardlessRefundSchema,
  type GocardlessEvent,
  type GocardlessPayment,
  type GocardlessPayout,
} from '../../contracts/payment-answers.ts';
import type { PaymentKind } from '../../contracts/index.ts';
import {
  askService,
  type Answer,
  emailOf,
  refOf,
  ServiceFailure,
  wordsOf,
  type ServiceClient,
  type ServiceEntry,
  type ServiceOptions,
  type ServicePayout,
} from './service.ts';

const LIVE = 'https://api.gocardless.com/';
const PRACTICE = 'https://api-sandbox.gocardless.com/';
const VERSION = '2015-07-06';
const PAGE = '500';

/** What an event after a payment was confirmed does to it, and what its entry is called. */
const AFTER: Readonly<
  Partial<
    Record<string, { readonly kind: PaymentKind; readonly name: string; readonly sign: 1 | -1 }>
  >
> = {
  failed: { kind: 'failure', name: 'failed', sign: -1 },
  charged_back: { kind: 'dispute', name: 'charged_back', sign: -1 },
  chargeback_cancelled: { kind: 'dispute_won', name: 'chargeback_cancelled', sign: 1 },
};
const CONFIRMED = new Set(['confirmed', 'paid_out']);

const payoutOf = (payout: GocardlessPayout): ServicePayout => ({
  externalId: payout.id,
  madeAt: new Date(payout.created_at),
  arrivesOn: payout.arrival_date ?? payout.created_at.slice(0, 10),
  amountMinor: payout.amount,
  currency: payout.currency,
  reference: wordsOf(payout.reference, 100),
  status: payout.status === 'paid' ? 'arrived' : payout.status === 'pending' ? 'coming' : 'failed',
});

interface Payer {
  readonly payerName: string;
  readonly payerEmail: string;
}

const NOBODY: Payer = { payerName: '', payerEmail: '' };

export function gocardlessClient({ key, fetch }: ServiceOptions): ServiceClient {
  const api = key.practice ? PRACTICE : LIVE;
  const payers = new Map<string, Promise<Payer>>();

  const ask = <T>(
    answer: Answer<T>,
    path: string,
    query: Readonly<Record<string, string>> = {},
  ): Promise<T> => {
    const url = new URL(path, api);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    return askService(fetch, answer, url, {
      headers: {
        authorization: `Bearer ${key.secret}`,
        accept: 'application/json',
        'gocardless-version': VERSION,
      },
    });
  };

  async function readPayer(mandateId: string): Promise<Payer> {
    const { mandates } = await ask(gocardlessMandateSchema, `mandates/${mandateId}`);
    const customerId = refOf(mandates.links.customer);
    if (customerId === null) return NOBODY;
    const { customers } = await ask(gocardlessCustomerSchema, `customers/${customerId}`);
    const person = [customers.given_name, customers.family_name].filter(Boolean).join(' ');
    return {
      payerName: wordsOf(person === '' ? customers.company_name : person, 200),
      payerEmail: emailOf(customers.email),
    };
  }

  function payerOf(mandateId: string | null): Promise<Payer> {
    if (mandateId === null) return Promise.resolve(NOBODY);
    const known = payers.get(mandateId) ?? readPayer(mandateId);
    payers.set(mandateId, known);
    return known;
  }

  async function paid(payment: GocardlessPayment, at: string): Promise<ServiceEntry> {
    const mandate = refOf(payment.links.mandate);
    return {
      externalId: payment.id,
      kind: 'payment',
      paymentRef: payment.id,
      payerRef: mandate,
      takenAt: new Date(payment.charge_date ?? at),
      amountMinor: payment.amount,
      feeMinor: 0,
      currency: payment.currency,
      ...(await payerOf(mandate)),
      detail: wordsOf(payment.description, 300),
    };
  }

  const after = (
    payment: GocardlessPayment,
    { kind, name, sign }: NonNullable<(typeof AFTER)[string]>,
    at: string,
  ): ServiceEntry => ({
    externalId: `${payment.id}:${name}`,
    kind,
    paymentRef: payment.id,
    payerRef: refOf(payment.links.mandate),
    takenAt: new Date(at),
    amountMinor: sign * payment.amount,
    feeMinor: 0,
    currency: payment.currency,
    ...NOBODY,
    detail: '',
  });

  async function refunded(refundId: string): Promise<ServiceEntry> {
    const { refunds } = await ask(gocardlessRefundSchema, `refunds/${refundId}`);
    return {
      externalId: refunds.id,
      kind: 'refund',
      paymentRef: refOf(refunds.links.payment),
      payerRef: refOf(refunds.links.mandate),
      takenAt: new Date(refunds.created_at),
      amountMinor: -refunds.amount,
      feeMinor: 0,
      currency: refunds.currency,
      ...NOBODY,
      detail: '',
    };
  }

  async function events(type: 'payments' | 'refunds', from: Date, to: Date) {
    const found: GocardlessEvent[] = [];
    const payments = new Map<string, GocardlessPayment>();
    let next: string | null | undefined;
    do {
      const page = await ask(gocardlessEventsSchema, 'events', {
        resource_type: type,
        'created_at[gte]': from.toISOString(),
        'created_at[lt]': to.toISOString(),
        limit: PAGE,
        ...(type === 'payments' ? { include: 'payment' } : {}),
        ...(typeof next === 'string' ? { after: next } : {}),
      });
      found.push(...page.events);
      for (const payment of page.linked?.payments ?? []) payments.set(payment.id, payment);
      next = page.meta?.cursors?.after;
    } while (typeof next === 'string');
    // In the order they happened, so a payment is confirmed before it goes back.
    return { events: found.toSorted((a, b) => a.created_at.localeCompare(b.created_at)), payments };
  }

  const oneOf = async (known: ReadonlyMap<string, GocardlessPayment>, id: string) =>
    known.get(id) ?? (await ask(gocardlessPaymentSchema, `payments/${id}`)).payments;

  return {
    overlapDays: 2,

    async read(from, to, missing) {
      const { events: happened, payments } = await events('payments', from, to);
      const about = happened.flatMap(({ links }) => refOf(links.payment) ?? []);
      const fresh = await missing(about);
      const counted = new Set(about.filter((id) => !fresh.has(id)));
      const entries = new Map<string, ServiceEntry>();
      for (const { action, created_at: at, links } of happened) {
        const id = refOf(links.payment);
        if (id === null) continue;
        if (CONFIRMED.has(action)) {
          if (!counted.has(id)) entries.set(id, await paid(await oneOf(payments, id), at));
          counted.add(id);
          continue;
        }
        const change = AFTER[action];
        // One that failed before it was ever confirmed never came in.
        if (change === undefined || !counted.has(id)) continue;
        const entry = after(await oneOf(payments, id), change, at);
        entries.set(entry.externalId, entry);
      }
      const refunds = (await events('refunds', from, to)).events.flatMap(
        ({ links }) => refOf(links.refund) ?? [],
      );
      for (const id of await missing(refunds)) entries.set(id, await refunded(id));
      return { entries: [...entries.values()], payouts: [] };
    },

    async payouts(since) {
      const found: ServicePayout[] = [];
      let next: string | null | undefined;
      do {
        const page = await ask(gocardlessPayoutsSchema, 'payouts', {
          // A payout reaches the bank a few days after it is made.
          'created_at[gte]': new Date(Date.parse(since) - 10 * 86_400_000).toISOString(),
          limit: PAGE,
          ...(typeof next === 'string' ? { after: next } : {}),
        });
        found.push(
          ...page.payouts.map(payoutOf).filter(({ arrivesOn }) => (arrivesOn ?? '') >= since),
        );
        next = page.meta?.cursors?.after;
      } while (typeof next === 'string');
      return found;
    },

    async contents(payoutId, missing) {
      const ids: string[] = [];
      const makes = new Map<string, () => Promise<ServiceEntry>>();
      const add = (id: string, make: () => Promise<ServiceEntry>) => {
        ids.push(id);
        makes.set(id, make);
      };
      let feeTenths = 0;
      let next: string | null | undefined;
      const { payouts } = await ask(gocardlessOnePayoutSchema, `payouts/${payoutId}`);
      const paidOn = payouts.arrival_date ?? payouts.created_at;
      do {
        const page = await ask(gocardlessItemsSchema, 'payout_items', {
          payout: payoutId,
          limit: PAGE,
          ...(typeof next === 'string' ? { after: next } : {}),
        });
        for (const { type, amount, links } of page.payout_items) {
          const payment = refOf(links?.payment);
          const refund = refOf(links?.refund);
          const one = async (id: string) =>
            (await ask(gocardlessPaymentSchema, `payments/${id}`)).payments;
          if (type.endsWith('_fee') || type === 'revenue_share') {
            const tenths = Number(amount) * 10;
            if (!Number.isFinite(tenths)) throw new ServiceFailure('unreadable', 'later');
            feeTenths += Math.round(tenths);
          } else if (type === 'payment_paid_out' && payment !== null) {
            add(payment, async () => paid(await one(payment), paidOn));
          } else if ((type === 'payment_refunded' || type === 'refund') && refund !== null) {
            add(refund, () => refunded(refund));
          } else if (payment !== null) {
            const change = AFTER[type.replace(/^payment_/, '')];
            if (change === undefined) continue;
            add(`${payment}:${change.name}`, async () => after(await one(payment), change, paidOn));
          }
        }
        next = page.meta?.cursors?.after;
      } while (typeof next === 'string');
      const fee = Math.round(feeTenths / 10);
      if (fee !== 0) {
        add(`${payoutId}:fees`, () =>
          Promise.resolve({
            externalId: `${payoutId}:fees`,
            kind: 'fee',
            paymentRef: null,
            payerRef: null,
            takenAt: new Date(paidOn),
            amountMinor: fee,
            feeMinor: 0,
            currency: payouts.currency,
            ...NOBODY,
            detail: '',
          }),
        );
      }
      const entries: ServiceEntry[] = [];
      for (const id of await missing(ids)) {
        const make = makes.get(id);
        if (make !== undefined) entries.push(await make());
      }
      return { ids, entries };
    },
  };
}
