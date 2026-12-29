// SPDX-License-Identifier: AGPL-3.0-or-later
//
// GoCardless (ADR 0103): Direct Debits. Its events say what happened to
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
  type GocardlessRefund,
} from '../../contracts/payment-answers.ts';
import type { PaymentKind } from '../../contracts/index.ts';
import {
  askService,
  type Answer,
  emailOf,
  halving,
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
const PAGE = 250;
/** How many people one job asks about. Each is two questions, and they are asked one at a time. */
const PAYERS_A_JOB = 40;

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
/** What a payment is called the second time it comes in, after it failed and was tried again. */
const againId = (id: string) => `${id}:2`;
const failedId = (id: string) => `${id}:failed`;
const returnedId = (refundId: string) => `${refundId}:returned`;
/** A refund that can still be cancelled, or was. No money has gone, so it is not read until it has. */
const NOT_GONE = new Set(['created', 'pending_submission', 'cancelled']);

const payoutOf = (payout: GocardlessPayout): ServicePayout => ({
  externalId: payout.id,
  madeAt: new Date(payout.created_at),
  arrivesOn: payout.arrival_date ?? payout.created_at.slice(0, 10),
  amountMinor: payout.amount,
  currency: payout.currency,
  reference: wordsOf(payout.reference, 100),
  status: payout.status === 'paid' ? 'arrived' : payout.status === 'pending' ? 'coming' : 'failed',
});

/**
 * Where more went back than came in, GoCardless pays nothing and takes the
 * difference from a later payout. It never lists such a payout.
 */
const nothingPaid = (payout: GocardlessPayout): boolean =>
  payout.amount <= 0 && typeof payout.arrival_date !== 'string';

/** Whether a payment came in a second time, after it had failed. */
type CameAgain = (paymentId: string) => Promise<boolean>;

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

  /** One page of a list, from where the last one ended. */
  const listed = <T>(
    answer: Answer<T>,
    path: string,
    next: string | null | undefined,
    query: Readonly<Record<string, string>>,
  ): Promise<T> =>
    halving(PAGE, (size) =>
      ask(answer, path, {
        ...query,
        limit: String(size),
        ...(typeof next === 'string' ? { after: next } : {}),
      }),
    );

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
    const known =
      payers.get(mandateId) ??
      // A customer can be removed from GoCardless, and what they paid still came in.
      readPayer(mandateId).catch((error: unknown) => {
        if (error instanceof ServiceFailure && error.problem === 'gone') return NOBODY;
        throw error;
      });
    payers.set(mandateId, known);
    return known;
  }

  /** Whether this job may still ask about somebody new. */
  const mayAsk = () => payers.size < PAYERS_A_JOB;

  async function paid(
    payment: GocardlessPayment,
    at: string,
    again = false,
  ): Promise<ServiceEntry> {
    const mandate = refOf(payment.links.mandate);
    const charged = payment.charge_date ?? at;
    return {
      externalId: again ? againId(payment.id) : payment.id,
      kind: 'payment',
      paymentRef: again ? againId(payment.id) : payment.id,
      payerRef: mandate,
      // A payment that is tried again has the day of the later try, even for the first one.
      takenAt: new Date(again || charged.slice(0, 10) > at.slice(0, 10) ? at : charged),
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
    again = false,
  ): ServiceEntry => ({
    externalId: `${again ? againId(payment.id) : payment.id}:${name}`,
    kind,
    paymentRef: again ? againId(payment.id) : payment.id,
    payerRef: refOf(payment.links.mandate),
    takenAt: new Date(at),
    amountMinor: sign * payment.amount,
    feeMinor: 0,
    currency: payment.currency,
    ...NOBODY,
    detail: '',
  });

  const refundBy = async (refundId: string) =>
    (await ask(gocardlessRefundSchema, `refunds/${refundId}`)).refunds;

  /**
   * A refund, or its money coming back because the donor's bank would not take
   * it. One of a payment that came in twice is of the second: the first failed.
   */
  async function refunded(
    refund: GocardlessRefund,
    cameAgain: CameAgain,
    returnedAt?: string,
  ): Promise<ServiceEntry> {
    const paymentId = refOf(refund.links.payment);
    const returned = returnedAt !== undefined;
    return {
      externalId: returned ? returnedId(refund.id) : refund.id,
      kind: returned ? 'dispute_won' : 'refund',
      paymentRef:
        paymentId !== null && (await cameAgain(paymentId)) ? againId(paymentId) : paymentId,
      payerRef: refOf(refund.links.mandate),
      takenAt: new Date(returnedAt ?? refund.created_at),
      amountMinor: returned ? refund.amount : -refund.amount,
      feeMinor: 0,
      currency: refund.currency,
      ...NOBODY,
      detail: '',
    };
  }

  async function events(type: 'payments' | 'refunds', from: Date, to: Date) {
    const found: GocardlessEvent[] = [];
    const payments = new Map<string, GocardlessPayment>();
    let next: string | null | undefined;
    do {
      const page = await listed(gocardlessEventsSchema, 'events', next, {
        resource_type: type,
        'created_at[gte]': from.toISOString(),
        'created_at[lt]': to.toISOString(),
        ...(type === 'payments' ? { include: 'payment' } : {}),
      });
      found.push(...page.events);
      for (const payment of page.linked?.payments ?? []) payments.set(payment.id, payment);
      next = page.meta?.cursors?.after;
    } while (typeof next === 'string');
    // In the order they happened, so a payment is confirmed before it goes back.
    return { events: found.toSorted((a, b) => a.created_at.localeCompare(b.created_at)), payments };
  }

  /** One payout, or nothing where GoCardless no longer has it. */
  const payoutBy = (id: string): Promise<GocardlessPayout | null> =>
    ask(gocardlessOnePayoutSchema, `payouts/${id}`).then(
      ({ payouts }) => payouts,
      (error: unknown) => {
        if (error instanceof ServiceFailure && error.problem === 'gone') return null;
        throw error;
      },
    );

  const oneOf = async (known: ReadonlyMap<string, GocardlessPayment>, id: string) =>
    known.get(id) ?? (await ask(gocardlessPaymentSchema, `payments/${id}`)).payments;

  return {
    overlapDays: 2,

    async read(from, to, missing) {
      const { events: happened, payments } = await events('payments', from, to);
      const about = [...new Set(happened.flatMap(({ links }) => refOf(links.payment) ?? []))];
      const fresh = await missing(about.flatMap((id) => [id, failedId(id), againId(id)]));
      const counted = new Set(about.filter((id) => !fresh.has(id)));
      const again = new Set(about.filter((id) => !fresh.has(againId(id))));
      // Those whose failure is in this window have it told in its turn below.
      const failing = new Set(
        happened.flatMap(({ action, links }) => (action === 'failed' ? (links.payment ?? []) : [])),
      );
      const failed = new Set(about.filter((id) => !fresh.has(failedId(id)) && !failing.has(id)));
      const entries = new Map<string, ServiceEntry>();
      let reached: Date | undefined;
      for (const { action, created_at: at, links } of happened) {
        const id = refOf(links.payment);
        if (id === null) continue;
        if (CONFIRMED.has(action)) {
          const second = counted.has(id) && failed.has(id) && !again.has(id);
          if (counted.has(id) && !second) continue;
          if (!mayAsk()) {
            // The next job starts here, and leaves out what this one has kept.
            reached = new Date(at);
            break;
          }
          const entry = await paid(await oneOf(payments, id), at, second);
          entries.set(entry.externalId, entry);
          (second ? again : counted).add(id);
          continue;
        }
        const change = AFTER[action];
        // One that failed before it was ever confirmed never came in.
        if (change === undefined || !counted.has(id)) continue;
        // After it came in again, whatever goes back is that second payment.
        const second = again.has(id) && failed.has(id);
        const entry = after(await oneOf(payments, id), change, at, second);
        entries.set(entry.externalId, entry);
        if (action === 'failed') failed.add(id);
      }
      const until = reached ?? to;
      const named = new Set(
        happened.flatMap(({ created_at: at, links }) =>
          new Date(at) < until ? (refOf(links.payout) ?? []) : [],
        ),
      );
      if (until > from) {
        const { events: refunds } = await events('refunds', from, until);
        // A payout can have refunds in it and nothing else.
        for (const { links } of refunds)
          if (refOf(links.payout) !== null) named.add(links.payout ?? '');
        const returnedAt = new Map(
          refunds.flatMap(({ action, created_at: at, links }) => {
            const id = action === 'funds_returned' ? refOf(links.refund) : null;
            return id === null ? [] : [[id, at] as const];
          }),
        );
        const ids = [...new Set(refunds.flatMap(({ links }) => refOf(links.refund) ?? []))];
        const unread = await missing([...ids, ...[...returnedAt.keys()].map(returnedId)]);
        const cameAgain: CameAgain = async (id) =>
          entries.has(againId(id)) || !(await missing([againId(id)])).has(againId(id));
        for (const id of ids) {
          const at = returnedAt.get(id);
          const back = at !== undefined && unread.has(returnedId(id));
          if (!unread.has(id) && !back) continue;
          const refund = await refundBy(id);
          if (unread.has(id) && !NOT_GONE.has(refund.status ?? '')) {
            entries.set(id, await refunded(refund, cameAgain));
          }
          if (back) entries.set(returnedId(id), await refunded(refund, cameAgain, at));
        }
      }
      const payouts: ServicePayout[] = [];
      for (const id of named) {
        const payout = await payoutBy(id);
        if (payout !== null && nothingPaid(payout)) {
          payouts.push({ ...payoutOf(payout), amountMinor: 0, status: 'arrived' });
        }
      }
      return {
        entries: [...entries.values()],
        payouts,
        ...(reached === undefined ? {} : { reached }),
      };
    },

    async payouts(since) {
      const found: ServicePayout[] = [];
      let next: string | null | undefined;
      do {
        const page = await listed(gocardlessPayoutsSchema, 'payouts', next, {
          // A payout reaches the bank a few days after it is made.
          'created_at[gte]': new Date(Date.parse(since) - 10 * 86_400_000).toISOString(),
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
      const cameAgain: CameAgain = async (id) => !(await missing([againId(id)])).has(againId(id));
      do {
        const page = await listed(gocardlessItemsSchema, 'payout_items', next, {
          payout: payoutId,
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
            add(refund, async () => refunded(await refundBy(refund), cameAgain));
          } else if (type === 'refund_funds_returned' && refund !== null) {
            add(returnedId(refund), async () =>
              refunded(await refundBy(refund), cameAgain, paidOn),
            );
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
      let more = false;
      for (const id of await missing(ids)) {
        const make = makes.get(id);
        if (make === undefined) continue;
        if (entries.length >= PAYERS_A_JOB) {
          more = true;
          break;
        }
        entries.push(await make());
      }
      // A payment that came in twice is in the payout as one. What it was before, failure and
      // all, comes to nothing.
      const twice = ids.filter((id) => makes.has(id)).map(againId);
      const unknown = await missing(twice);
      const also = twice
        .filter((id) => !unknown.has(id))
        .flatMap((id) => [id, failedId(id.slice(0, -2))]);
      return { ids: [...ids, ...also], entries, more };
    },
  };
}
