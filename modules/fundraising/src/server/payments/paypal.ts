// SPDX-License-Identifier: AGPL-3.0-or-later
//
// PayPal (ADR 0101), over its transaction search. The charity's own app
// signs in with its client id and secret, and is given transaction search
// alone. PayPal keeps a balance and never says which payments a withdrawal
// was made of, so everything since the last one is taken to be in it.
//
// The kind of each entry comes from PayPal's transaction event code, whose
// first digits say what sort of movement it was.

import {
  paypalTokenSchema,
  paypalTransactionsSchema,
  type PaypalTransaction,
} from '../../contracts/payment-answers.ts';
import type { PaymentKind } from '../../contracts/index.ts';
import { minorOf } from './amounts.ts';
import {
  askService,
  emailOf,
  refOf,
  ServiceFailure,
  wordsOf,
  type ServiceClient,
  type ServiceEntry,
  type ServiceOptions,
  type ServicePayout,
} from './service.ts';

const LIVE = 'https://api-m.paypal.com/';
const PRACTICE = 'https://api-m.sandbox.paypal.com/';
const PAGE = 500;

/** Completed. A payment still pending is read again until it is. */
const DONE = 'S';

function kindOf(code: string, amountMinor: number): PaymentKind {
  const into = amountMinor > 0;
  switch (code.slice(0, 3)) {
    case 'T00':
      return into ? 'payment' : 'other';
    case 'T01':
      return 'fee';
    case 'T11':
      if (code === 'T1107' && !into) return 'refund';
      if (code === 'T1106' && !into) return 'dispute';
      return 'other';
    case 'T12':
      if (code === 'T1201' && !into) return 'dispute';
      if (code === 'T1202' && into) return 'dispute_won';
      return 'other';
    default:
      return 'other';
  }
}

const isWithdrawal = (code: string): boolean => code.startsWith('T04');

const minor = (money: { readonly currency_code: string; readonly value: string }): number => {
  const amount = minorOf(money.value, money.currency_code);
  if (amount === null) throw new ServiceFailure('unreadable', 'later');
  return amount;
};

export function paypalEntry({
  transaction_info: info,
  payer_info: payer,
}: PaypalTransaction): ServiceEntry | null {
  const externalId = refOf(info.transaction_id);
  const amountMinor = minor(info.transaction_amount);
  if (
    externalId === null ||
    amountMinor === 0 ||
    (info.transaction_status ?? DONE) !== DONE ||
    isWithdrawal(info.transaction_event_code)
  ) {
    return null;
  }
  const kind = kindOf(info.transaction_event_code, amountMinor);
  const named = kind === 'payment';
  const name = payer?.payer_name;
  const whole = [name?.given_name, name?.surname].filter(Boolean).join(' ');
  return {
    externalId,
    kind,
    paymentRef: named ? externalId : refOf(info.paypal_reference_id),
    payerRef: null,
    takenAt: new Date(info.transaction_initiation_date),
    amountMinor,
    // PayPal gives what it took as money out, below zero.
    feeMinor:
      info.fee_amount === null || info.fee_amount === undefined ? 0 : -minor(info.fee_amount),
    currency: info.transaction_amount.currency_code,
    payerName: named ? wordsOf(whole === '' ? name?.alternate_full_name : whole, 200) : '',
    payerEmail: named ? emailOf(payer?.email_address) : '',
    detail: named ? wordsOf(info.transaction_note ?? info.transaction_subject, 300) : '',
  };
}

export function paypalPayout({ transaction_info: info }: PaypalTransaction): ServicePayout | null {
  const externalId = refOf(info.transaction_id);
  if (externalId === null || !isWithdrawal(info.transaction_event_code)) return null;
  const status = info.transaction_status ?? DONE;
  return {
    externalId,
    madeAt: new Date(info.transaction_initiation_date),
    arrivesOn: null,
    amountMinor: -minor(info.transaction_amount),
    currency: info.transaction_amount.currency_code,
    reference: 'PAYPAL',
    status: status === DONE ? 'arrived' : status === 'P' ? 'coming' : 'failed',
  };
}

export function paypalClient({ key, fetch }: ServiceOptions): ServiceClient {
  const api = key.practice ? PRACTICE : LIVE;
  let token: string | undefined;

  async function signIn(): Promise<string> {
    token ??= (
      await askService(fetch, paypalTokenSchema, new URL('v1/oauth2/token', api), {
        method: 'POST',
        headers: {
          authorization: `Basic ${btoa(`${key.accountName}:${key.secret}`)}`,
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: 'grant_type=client_credentials',
      })
    ).access_token;
    return token;
  }

  return {
    // An eCheque can take over a week to clear, and is found by the day it was sent.
    overlapDays: 12,

    async read(from, to) {
      const found: PaypalTransaction[] = [];
      for (let page = 1; ; page += 1) {
        const url = new URL('v1/reporting/transactions', api);
        const query = {
          start_date: from.toISOString(),
          end_date: to.toISOString(),
          fields: 'transaction_info,payer_info',
          page_size: String(PAGE),
          page: String(page),
        };
        for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
        const answer = await askService(fetch, paypalTransactionsSchema, url, {
          headers: { authorization: `Bearer ${await signIn()}`, accept: 'application/json' },
        });
        found.push(...(answer.transaction_details ?? []));
        if (page >= (answer.total_pages ?? 0)) break;
      }
      return {
        entries: found.flatMap((transaction) => paypalEntry(transaction) ?? []),
        payouts: found.flatMap((transaction) => paypalPayout(transaction) ?? []),
      };
    },

    payouts: () => Promise.resolve([]),
    contents: () => Promise.resolve('not_said'),
  };
}
