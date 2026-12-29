// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the demo funder's gifts reached its bank (ADR 0103). Its website takes
// cards through Stripe and PayPal, its friends pay by Direct Debit through
// GoCardless, it takes in a file from JustGiving and one from Enthuse, and
// somebody walks to the bank with the cheques, the cash and the tins every
// fortnight.
//
// It leaves work to do: payments nobody has checked, one of them for
// something that was no gift, a Direct Debit that bounced, a card payment
// the bank is arguing about, a payout that cannot be matched until those are
// dealt with, one still on its way, and a fortnight's cheques to pay in.
//
// There is no account behind any connection. Each has a key that opens
// with nothing, and is marked as made up, so that the worker never asks a
// service about it.

import { randomBytes, randomUUID } from 'node:crypto';

import { generator } from '../../volume.ts';
import type { PartWriter } from '../wave1/write.ts';

const DAY = 86_400_000;
/** The day each connection was made, from the day the seed runs. */
export const CONNECTED = -112;
/** What the friends who pay by Direct Debit pay with. */
export const DIRECT_DEBIT = 'direct_debit';
export const CARD = 'card';
/** Ways of giving that go to the bank on one slip. */
const SLIP = new Set(['cheque', 'cash', 'charity_account', 'tin']);
const SLIP_DAYS = 14;

type Row = Readonly<Record<string, unknown>>;

/** What this needs to know of a gift that fundraising.ts made up. */
export interface PaidGift {
  readonly id: string;
  readonly donor: string | null;
  readonly day: string;
  readonly minor: number;
  readonly method: string;
  readonly more: Row;
  readonly voided: readonly [days: number, reason: string] | null;
}

interface Payer {
  readonly name: string;
  readonly email: string;
}

interface Entry {
  readonly kind: string;
  readonly days: number;
  readonly minor: number;
  readonly fee: number;
  readonly status: 'waiting' | 'recorded' | 'left_out' | 'none';
  readonly gift?: string | undefined;
  /** What the service calls the payment this is about. */
  readonly about: string;
  readonly payerRef?: string | undefined;
  readonly payer?: Payer | undefined;
  readonly detail?: string;
}

/** What each service takes from a payment. */
const stripeFee = (minor: number) => Math.round(minor * 0.012) + 20;
const directDebitFee = (minor: number) => Math.min(400, Math.round(minor * 0.01) + 20);
const payPalFee = (minor: number) => Math.round(minor * 0.014) + 20;
const pageFee = (minor: number) => Math.round(minor * 0.029);

export async function writePaymentsIn(
  { client, insert, tenantId }: PartWriter,
  bulk: (table: string, rows: readonly Row[]) => Promise<void>,
  {
    gifts,
    justGiving,
    enthuse,
    refunded,
    known,
    general,
    campaign,
    fundraiser,
  }: {
    readonly gifts: readonly PaidGift[];
    /** The file from JustGiving, and the gifts it had in it. */
    readonly justGiving: { readonly id: string; readonly gifts: readonly PaidGift[] };
    /** And the one from Enthuse. */
    readonly enthuse: { readonly id: string; readonly gifts: readonly PaidGift[] };
    /** The card gift that somebody asked to have back. */
    readonly refunded: string;
    /** Three supporters who are here already. */
    readonly known: readonly [Payer, Payer, Payer];
    readonly general: string | null;
    readonly campaign: string | null;
    readonly fundraiser: string;
  },
): Promise<void> {
  const random = generator(20_261_229);
  const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const code = (prefix: string) =>
    `${prefix}${Array.from({ length: 14 }, () => letters[between(0, letters.length - 1)] ?? 'A').join('')}`;
  const now = Date.now();
  const at = (days: number) => new Date(now + days * DAY);
  const on = (days: number) => at(days).toISOString().slice(0, 10);
  const daysTo = (day: string) => (Date.parse(day) - Date.parse(on(0))) / DAY;

  const connect = (kind: string, name: string, method: string, to: string | null) =>
    insert('fundraising.payment_source', {
      tenant_id: tenantId,
      kind,
      name,
      sealed_secret: randomBytes(64),
      key_version: 1,
      practice: false,
      made_up: true,
      status: 'working',
      start_on: on(CONNECTED),
      method_key: method,
      campaign_id: to,
      fund_id: general,
      records_known: kind === 'gocardless',
      receipts: kind === 'stripe',
      read_to: at(-0.3),
      checked_at: at(-0.3),
      created_at: at(CONNECTED),
      created_by: fundraiser,
      updated_at: at(CONNECTED),
      updated_by: fundraiser,
    });
  const stripe = await connect('stripe', 'Website donations', CARD, null);
  const payPal = await connect('paypal', 'PayPal on the website', CARD, null);
  const directDebit = await connect(
    'gocardless',
    'Friends by Direct Debit',
    DIRECT_DEBIT,
    campaign,
  );

  const payments: Row[] = [];
  const pay = (
    platform: string,
    origin: Row,
    id: string,
    entry: Entry,
    deposit: string | null,
  ): void => {
    const decided = entry.status === 'recorded' || entry.status === 'left_out';
    const waits = entry.status !== 'recorded';
    // Those the connection records by itself were dealt with by nobody.
    const byItself = platform === 'gocardless' && entry.kind === 'payment';
    payments.push({
      id: randomUUID(),
      platform,
      source_id: null,
      import_id: null,
      ...origin,
      kind: entry.kind,
      external_id: id,
      payment_ref: entry.about,
      payer_ref: entry.payerRef ?? null,
      taken_at: at(entry.days),
      taken_on: on(entry.days),
      amount_minor: entry.minor,
      fee_minor: entry.fee,
      currency: 'GBP',
      payer_name: waits ? (entry.payer?.name ?? '') : '',
      payer_email: waits ? (entry.payer?.email ?? '') : '',
      detail: waits ? (entry.detail ?? '') : '',
      status: entry.status,
      gift_id: entry.gift ?? null,
      deposit_id: deposit,
      decided_at: decided ? at(Math.min(entry.days + 2, -0.2)) : null,
      decided_by: decided && !byItself ? fundraiser : null,
      created_at: at(Math.min(entry.days + 0.5, -0.3)),
    });
  };
  /** A payout is matched only once what is in it is there. */
  const matched: { readonly id: string; readonly at: ReturnType<typeof at> }[] = [];
  const deposit = async (row: {
    readonly arrives: number;
    readonly minor: number;
    readonly reference: string;
    readonly payout?: readonly [platform: string, source: string | null, id: string];
    readonly fee?: number;
    readonly open?: boolean;
  }): Promise<string> => {
    const id = randomUUID();
    const coming = row.arrives > 0;
    const payout = row.payout;
    const matchedAt = coming || row.open === true ? null : at(Math.min(row.arrives + 2, -0.1));
    if (payout !== undefined && matchedAt !== null) matched.push({ id, at: matchedAt });
    await bulk('fundraising.deposit', [
      {
        id,
        kind: payout === undefined ? 'paid_in' : 'payout',
        platform: payout?.[0] ?? null,
        source_id: payout?.[1] ?? null,
        external_id: payout?.[2] ?? null,
        made_at: payout === undefined ? null : at(row.arrives - 2),
        arrived_on: on(row.arrives),
        amount_minor: row.minor,
        fee_minor: row.fee ?? 0,
        currency: 'GBP',
        reference: row.reference,
        status: coming ? 'coming' : 'arrived',
        listed_at: payout === undefined ? null : at(Math.min(row.arrives - 1, -0.3)),
        matched_at: payout === undefined ? matchedAt : null,
        created_at: at(Math.min(row.arrives, -0.3)),
        created_by: payout === undefined ? fundraiser : null,
      },
    ]);
    return id;
  };

  /** Puts a service's entries in one payout a week, which arrives two days after the week ends. */
  const payOut = async (
    platform: string,
    source: string,
    reference: string,
    prefixes: readonly [entry: string, payout: string],
    entries: readonly Entry[],
  ): Promise<void> => {
    for (let ends = CONNECTED + 7; ends <= 0; ends += 7) {
      const inside = entries.filter(({ days }) => days >= ends - 7 && days < ends);
      if (inside.length === 0) continue;
      const id = await deposit({
        arrives: ends + 2,
        minor: inside.reduce((sum, { minor, fee }) => sum + minor - fee, 0),
        reference,
        payout: [platform, source, code(prefixes[1])],
        open: inside.some(({ status }) => status === 'waiting'),
      });
      for (const entry of inside) {
        pay(platform, { source_id: source }, code(prefixes[0]), entry, id);
      }
    }
  };

  const since = (method: string) =>
    gifts.filter((gift) => gift.method === method && daysTo(gift.day) >= CONNECTED);

  // The website. Its customers and charges are named as Stripe names them.
  const cards = since(CARD).map((gift): Entry => ({
    kind: 'payment',
    days: daysTo(gift.day),
    minor: gift.minor,
    fee: stripeFee(gift.minor),
    status: 'recorded',
    gift: gift.id,
    about: code('ch_3'),
    payerRef: code('cus_'),
  }));
  const back = gifts.find(({ id }) => id === refunded);
  const paidBack = cards.find(({ gift }) => gift === refunded);
  const argued = cards.filter(({ days }) => days < -40 && days > -80).at(-1);
  if (back === undefined || paidBack === undefined || argued === undefined) {
    throw new Error('No card gift was there to give back.');
  }
  // Some who give on the website choose PayPal, whose payments have names of their own.
  const byPayPal = new Set(
    cards.filter((entry, index) => index % 4 === 2 && entry !== paidBack && entry !== argued),
  );
  const waiting = (payer: Payer, days: number, minor: number, detail: string): Entry => ({
    kind: 'payment',
    days,
    minor,
    fee: stripeFee(minor),
    status: 'waiting',
    about: code('ch_3'),
    payer,
    detail,
  });
  await payOut(
    'stripe',
    stripe,
    'STRIPE',
    ['txn_3', 'po_1'],
    [
      ...cards.filter((entry) => !byPayPal.has(entry)),
      {
        kind: 'refund',
        days: back.voided?.[0] ?? -20,
        minor: -back.minor,
        fee: 0,
        status: 'recorded',
        gift: refunded,
        about: paidBack.about,
      },
      {
        kind: 'dispute',
        days: -9,
        minor: -argued.minor,
        fee: 2_000,
        status: 'waiting',
        about: argued.about,
      },
      waiting(known[0], -10, 4_000, 'Warm Winter'),
      // The name is a supporter's, and the address is not the one on their record.
      waiting({ name: known[1].name, email: 'swimming.gran@post.example' }, -9, 2_500, 'Donation'),
      waiting(
        { name: 'Beatrix Tulloch', email: 'b.tulloch@post.example' },
        -5,
        10_000,
        'In memory of Arthur Tulloch, who learned to swim at the old pier',
      ),
      waiting(
        { name: 'Oyster Lane Pottery', email: 'hello@oysterlane.example' },
        -4,
        3_600,
        'Harbour open evening: 3 tickets',
      ),
      waiting({ name: known[2].name, email: known[2].email }, -2, 5_000, 'Warm Winter'),
    ],
  );

  await payOut(
    'paypal',
    payPal,
    'PAYPAL',
    ['8AB', '5WD'],
    [
      ...[...byPayPal].map((entry): Entry => ({
        ...entry,
        fee: payPalFee(entry.minor),
        about: code('8AB'),
        payerRef: code('PP'),
      })),
      {
        ...waiting(
          { name: 'Rowena Achebe', email: 'rowena@post.example' },
          -3,
          2_000,
          'Warm Winter',
        ),
        fee: payPalFee(2_000),
        about: code('8AB'),
      },
    ],
  );

  // The friends. Each pays under one mandate.
  const mandates = new Map<string, string>();
  const mandateOf = (donor: string | null) => {
    const mandate = mandates.get(donor ?? '') ?? code('MD');
    mandates.set(donor ?? '', mandate);
    return mandate;
  };
  const debits = since(DIRECT_DEBIT).map((gift): Entry => ({
    kind: 'payment',
    days: daysTo(gift.day),
    minor: gift.minor,
    fee: directDebitFee(gift.minor),
    status: 'recorded',
    gift: gift.id,
    about: code('PM'),
    payerRef: mandateOf(gift.donor),
  }));
  const bounced = debits.filter(({ days }) => days < -9 && days > -40).at(-1);
  await payOut(
    'gocardless',
    directDebit,
    'GOCARDLESS',
    ['EV', 'PO'],
    [
      ...debits,
      ...(bounced === undefined
        ? []
        : [
            {
              kind: 'failure',
              days: -8,
              minor: -bounced.minor,
              fee: 0,
              status: 'waiting',
              about: bounced.about,
            } as const,
          ]),
    ],
  );

  // JustGiving and Enthuse claim the Gift Aid themselves and send it on with the gifts.
  for (const { platform, file, arrives, reference, payout, first } of [
    {
      platform: 'justgiving',
      file: justGiving,
      arrives: -101,
      reference: 'JUSTGIVING',
      payout: 'JG-20887416',
      first: ['D-', 730_114],
    },
    {
      platform: 'enthuse',
      file: enthuse,
      arrives: -27,
      reference: 'ENTHUSE',
      payout: 'ENT-4410927',
      first: ['EN', 5_120_336],
    },
  ] as const) {
    const page = file.gifts.map((gift, index) => ({
      gift,
      id: `${first[0]}${String(first[1] + index * 37)}`,
      aid: index % 3 === 2 ? 0 : Math.round(gift.minor / 4),
    }));
    const pageDeposit = await deposit({
      arrives,
      minor: page.reduce((sum, { gift, aid }) => sum + gift.minor + aid - pageFee(gift.minor), 0),
      reference,
      payout: [platform, null, payout],
    });
    for (const { gift, id, aid } of page) {
      const about = { days: daysTo(gift.day), about: id };
      const origin = { import_id: file.id };
      const { minor } = gift;
      pay(
        platform,
        origin,
        id,
        {
          ...about,
          kind: 'payment',
          minor,
          fee: pageFee(minor),
          status: 'recorded',
          gift: gift.id,
        },
        pageDeposit,
      );
      if (aid > 0) {
        const line = { ...about, kind: 'gift_aid', minor: aid, fee: 0, status: 'none' } as const;
        pay(platform, origin, `${id}/gift-aid`, line, pageDeposit);
      }
    }
  }
  await bulk('fundraising.payment', payments);
  for (const payout of matched) {
    await client.query('UPDATE fundraising.deposit SET matched_at = $2 WHERE id = $1', [
      payout.id,
      payout.at,
    ]);
  }

  // What went to the bank by hand, and the giving page's own monthly payment.
  const paidIn: { readonly deposit: string; readonly gifts: readonly string[] }[] = [];
  const counted = gifts.filter(({ voided }) => voided?.[1] !== 'mistake');
  const together = async (
    some: readonly PaidGift[],
    arrives: number,
    reference: string,
    fee: number,
  ) => {
    const sum = some.reduce((total, { minor }) => total + minor, 0);
    const id = await deposit({ arrives, minor: sum - fee, reference, fee });
    paidIn.push({ deposit: id, gifts: some.map((gift) => gift.id) });
  };
  let slip = 300_411;
  for (let ends = -SLIP_DAYS * 85; ends <= -SLIP_DAYS; ends += SLIP_DAYS) {
    const inside = counted.filter(
      ({ method, day }) =>
        SLIP.has(method) && daysTo(day) >= ends - SLIP_DAYS && daysTo(day) < ends,
    );
    slip += 1;
    if (inside.length > 0) await together(inside, ends, `Slip ${String(slip)}`, 0);
  }
  const files = Map.groupBy(
    counted.filter(({ method, more }) => method === 'platform' && more['import_id'] !== undefined),
    ({ more }) => String(more['import_id']),
  );
  for (const [file, inside] of files) {
    const last = Math.max(...inside.map(({ day }) => daysTo(day)));
    if (file === justGiving.id || file === enthuse.id || last > -12) continue;
    const taken = inside.reduce((sum, { minor }) => sum + pageFee(minor), 0);
    await together(inside, last + 9, 'GIVING PAGE', taken);
  }
  // Before GoCardless was connected, the friends' month came as one amount.
  const months = Map.groupBy(
    counted.filter(({ method, day }) => method === DIRECT_DEBIT && daysTo(day) < CONNECTED),
    ({ day }) => day.slice(0, 7),
  );
  for (const inside of months.values()) {
    const last = Math.max(...inside.map(({ day }) => daysTo(day)));
    const taken = inside.reduce((sum, { minor }) => sum + directDebitFee(minor), 0);
    await together(inside, last + 4, 'GOCARDLESS', taken);
  }
  for (const { deposit: id, gifts: inside } of paidIn) {
    await client.query(
      'UPDATE fundraising.gift SET deposit_id = $2 WHERE tenant_id = $1 AND id = ANY ($3::uuid[])',
      [tenantId, id, inside],
    );
  }
  await client.query(
    `UPDATE fundraising.gift SET given_back_on = (voided_at AT TIME ZONE 'UTC')::date
      WHERE tenant_id = $1 AND status = 'voided' AND void_reason <> 'mistake'`,
    [tenantId],
  );
}
