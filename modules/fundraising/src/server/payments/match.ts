// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whose a payment probably is, and what money that went back does to the
// gift it was. The same answers are shown to a person and acted on, so what
// happens is what was on the page.

import { currencyOf, toLookFor, whoIs } from '@pixel-scientists/domain/platform';

import {
  daysAfter,
  incomingKinds,
  type GiftBrief,
  type PaymentKind,
  type PaymentMatch,
  type ReturnEffect,
  type SupporterName,
} from '../../contracts/index.ts';
import {
  fundraisingDb,
  present,
  supporterOf,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';
import { promiseFinder } from '../matching.ts';

/** How far from a payment's day a gift recorded by hand can be and still look like the same money. */
const NEAR_DAYS = 10;

export interface WaitingPayment {
  readonly id: string;
  readonly platform: string;
  readonly kind: string;
  readonly payment_ref: string | null;
  readonly payer_ref: string | null;
  readonly external_id: string;
  readonly taken_on: string;
  readonly amount_minor: number;
  readonly currency: string;
  readonly payer_name: string;
  readonly payer_email: string;
}

export interface Match {
  readonly donor: SupporterName | null;
  readonly by: PaymentMatch;
  readonly promiseId: string | null;
  readonly same: GiftBrief | null;
}

type GiftDependencies = Pick<
  FundraisingDependencies,
  'supporters' | 'byEmail' | 'byName' | 'today'
>;

/** Gifts by id, enough of each to tell it by. */
export async function briefGifts(
  deps: Pick<FundraisingDependencies, 'supporters'>,
  tx: Tx,
  ids: readonly (string | null)[],
): Promise<ReadonlyMap<string, GiftBrief>> {
  const wanted = present(ids);
  if (wanted.length === 0) return new Map();
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.gift')
    .select((eb) => [
      'id',
      'donor_party_id',
      eb.cast<string>('received_on', 'text').as('received_on'),
      'amount_minor',
      'currency',
    ])
    .where('id', 'in', wanted)
    .execute();
  const donors = await deps.supporters(tx, present(rows.map((row) => row.donor_party_id)));
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        donor: row.donor_party_id === null ? null : supporterOf(donors, row.donor_party_id),
        receivedOn: row.received_on,
        amountMinor: Number(row.amount_minor),
        currency: currencyOf(row.currency),
      },
    ]),
  );
}

const keyOf = (platform: string, ref: string) => `${platform} ${ref}`;

/** Money won back is whose the payment was. Any other is whose the same payer's last one was. */
const payerKeyOf = (row: WaitingPayment): string | null =>
  row.kind === 'payment'
    ? row.payer_ref === null
      ? null
      : keyOf(row.platform, row.payer_ref)
    : row.payment_ref === null
      ? null
      : keyOf(row.platform, `payment ${row.payment_ref}`);

interface PaidBefore {
  readonly donorId: string;
  readonly promiseId: string | null;
  readonly amountMinor: number;
}

/** Who paid before, by the service's own names for them and for what they paid. */
async function paidBefore(tx: Tx, rows: readonly WaitingPayment[]) {
  const refs = present(rows.map((row) => (row.kind === 'payment' ? row.payer_ref : null)));
  const about = present(rows.map((row) => (row.kind === 'payment' ? null : row.payment_ref)));
  const found = new Map<string, PaidBefore>();
  if (refs.length + about.length === 0) return found;
  const before = await fundraisingDb(tx)
    .selectFrom('fundraising.payment as p')
    .innerJoin('fundraising.gift as g', 'g.id', 'p.gift_id')
    .select([
      'p.platform',
      'p.payer_ref',
      'p.payment_ref',
      'g.donor_party_id',
      'g.promise_id',
      'g.amount_minor',
    ])
    .where((eb) =>
      eb.or([
        ...(refs.length === 0 ? [] : [eb('p.payer_ref', 'in', refs)]),
        ...(about.length === 0 ? [] : [eb('p.payment_ref', 'in', about)]),
      ]),
    )
    .where('p.kind', 'in', [...incomingKinds])
    .where('g.donor_party_id', 'is not', null)
    .orderBy('p.taken_on')
    .orderBy('p.id')
    .execute();
  // The latest wins, so a donor put right once stays right.
  for (const {
    platform,
    payer_ref: ref,
    payment_ref: paid,
    donor_party_id: donorId,
    promise_id: promiseId,
    amount_minor: amount,
  } of before) {
    if (donorId === null) continue;
    const last = { donorId, promiseId, amountMinor: Number(amount) };
    if (ref !== null) found.set(keyOf(platform, ref), last);
    if (paid !== null) found.set(keyOf(platform, `payment ${paid}`), last);
  }
  return found;
}

/** Gifts recorded by hand near the days of some payments, for one of them to be the same money. */
async function handRecorded(tx: Tx, rows: readonly WaitingPayment[]) {
  const days = rows.map((row) => row.taken_on).toSorted((a, b) => a.localeCompare(b));
  const [first] = days;
  const last = days.at(-1);
  if (first === undefined || last === undefined) return [];
  return (
    fundraisingDb(tx)
      .selectFrom('fundraising.gift as g')
      .select((eb) => [
        'g.id',
        'g.donor_party_id',
        eb.cast<string>('g.received_on', 'text').as('received_on'),
        'g.amount_minor',
        'g.currency',
        'g.reference',
      ])
      // One already paid in is the same money too, so nobody records it a second time.
      .where('g.status', '=', 'recorded')
      .where('g.received_on', '>=', daysAfter(first, -NEAR_DAYS))
      .where('g.received_on', '<=', daysAfter(last, NEAR_DAYS))
      .where('g.amount_minor', 'in', [...new Set(rows.map((row) => String(row.amount_minor)))])
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('fundraising.payment as p')
              .select('p.id')
              .whereRef('p.gift_id', '=', 'g.id')
              .where('p.kind', 'in', [...incomingKinds]),
          ),
        ),
      )
      .orderBy('g.received_on')
      .orderBy('g.id')
      .execute()
  );
}

/** Whose each payment that waits probably is, by its id. */
export async function matchPayments(
  deps: GiftDependencies,
  tx: Tx,
  payments: readonly WaitingPayment[],
): Promise<ReadonlyMap<string, Match>> {
  const rows = payments.filter(({ kind }) => incomingKinds.includes(kind as PaymentKind));
  if (rows.length === 0) return new Map();
  const before = await paidBefore(tx, rows);
  const byEmail = await deps.byEmail(tx, toLookFor(rows.map((row) => row.payer_email)));
  const byName = await deps.byName(tx, toLookFor(rows.map((row) => row.payer_name)));
  const donors = await deps.supporters(tx, [
    ...new Set([
      ...[...before.values()].map(({ donorId }) => donorId),
      ...byEmail.values(),
      ...[...byName.values()].flat(),
    ]),
  ]);
  const hand = await handRecorded(tx, rows);
  const briefs = await briefGifts(
    deps,
    tx,
    hand.map(({ id }) => id),
  );
  const promises = await promiseFinder(deps, tx);
  const taken = new Set<string>();
  return new Map(
    rows.map((row) => {
      const payer = payerKeyOf(row);
      const last = payer === null ? undefined : before.get(payer);
      const known = last !== undefined && donors.has(last.donorId);
      const { id, by } = known
        ? { id: last.donorId, by: 'payer' as const }
        : whoIs({ name: row.payer_name, email: row.payer_email }, byEmail, byName);
      const donor = id === null ? null : (donors.get(id) ?? null);
      const same = hand.find(
        (gift) =>
          !taken.has(gift.id) &&
          Number(gift.amount_minor) === row.amount_minor &&
          gift.currency === row.currency &&
          gift.received_on >= daysAfter(row.taken_on, -NEAR_DAYS) &&
          gift.received_on <= daysAfter(row.taken_on, NEAR_DAYS) &&
          (gift.reference === row.external_id ||
            (gift.reference !== null && gift.reference === row.payment_ref) ||
            (donor !== null && gift.donor_party_id === donor.id)),
      );
      if (same !== undefined) taken.add(same.id);
      const promiseId =
        donor === null || same !== undefined
          ? null
          : // The same payer can give something extra, which their promise never asked for.
            known &&
              last.promiseId !== null &&
              last.amountMinor === row.amount_minor &&
              promises.live(last.promiseId, row.currency)
            ? last.promiseId
            : promises.find(donor.id, row.currency, row.amount_minor);
      return [
        row.id,
        {
          donor,
          by: donor === null && by !== 'several' ? 'none' : by,
          promiseId,
          same: same === undefined ? null : (briefs.get(same.id) ?? null),
        },
      ];
    }),
  );
}

/** Whether a match is sure enough to record with nobody looking. */
export const isCertain = (
  { donor, by, same }: Match,
  { payer_name: name }: Pick<WaitingPayment, 'payer_name'>,
): boolean =>
  donor !== null &&
  same === null &&
  // Two people can share an address, so the name has to be theirs as well.
  (by === 'payer' ||
    (by === 'email' && name.trim().toLowerCase() === donor.name.trim().toLowerCase()));

export interface Return {
  readonly effect: ReturnEffect;
  /** The payment that went back. */
  readonly paymentId: string | null;
  readonly giftId: string | null;
  readonly leftMinor: number;
  readonly claimed: boolean;
  /** Somebody took the gift out already, because the money went back. */
  readonly byHand: boolean;
}

/** What each payment that went back does to the gift it was, by its id. */
export async function readReturns(
  tx: Tx,
  payments: readonly WaitingPayment[],
): Promise<ReadonlyMap<string, Return>> {
  const refs = present(payments.map((row) => row.payment_ref));
  const incoming =
    refs.length === 0
      ? []
      : await fundraisingDb(tx)
          .selectFrom('fundraising.payment as p')
          .leftJoin('fundraising.gift as g', 'g.id', 'p.gift_id')
          .leftJoin('fundraising.gift_aid as a', 'a.gift_id', 'p.gift_id')
          .select((eb) => [
            'p.id',
            'p.platform',
            'p.kind',
            eb.cast<string>('p.taken_on', 'text').as('taken_on'),
            'p.payment_ref',
            'p.status',
            eb
              .exists(
                eb
                  .selectFrom('fundraising.small_line as s')
                  .innerJoin('fundraising.claim as c', 'c.id', 's.claim_id')
                  .select('s.id')
                  .whereRef('s.gift_id', '=', 'p.gift_id')
                  .where('c.status', '=', 'draft'),
              )
              .as('small_draft'),
            'p.gift_id',
            'g.amount_minor',
            'g.currency',
            'g.status as gift_status',
            'g.void_reason',
            'a.claim_status',
          ])
          .where('p.payment_ref', 'in', refs)
          .where('p.kind', 'in', [...incomingKinds])
          .orderBy('p.taken_on')
          .orderBy('p.id')
          .execute();
  const cameIn = Map.groupBy(incoming, (row) => keyOf(row.platform, row.payment_ref ?? ''));
  // After a dispute was won, the money that came back is what can go back again. What
  // came back later, or on the same day, came back because of this one.
  const parentOf = (row: WaitingPayment) => {
    const all = cameIn.get(keyOf(row.platform, row.payment_ref ?? '')) ?? [];
    return (
      all.findLast(
        (money) =>
          money.taken_on < row.taken_on ||
          (money.taken_on === row.taken_on && money.kind === 'payment'),
      ) ?? all[0]
    );
  };
  return new Map(
    payments.map((row) => {
      const parent = parentOf(row);
      const nothing = {
        paymentId: parent?.id ?? null,
        giftId: parent?.gift_id ?? null,
        leftMinor: 0,
        claimed: false,
        byHand: false,
      };
      const answer = (effect: ReturnEffect, more: Partial<Return> = {}) =>
        [row.id, { ...nothing, effect, ...more }] as const;
      if (parent === undefined) return answer('unknown');
      if (parent.status === 'waiting') return answer('payment_first');
      if (parent.gift_id === null || parent.gift_status !== 'recorded') {
        return answer('nothing', { byHand: ![null, 'mistake'].includes(parent.void_reason) });
      }
      if (parent.claim_status === 'draft' || parent.small_draft === true) return answer('on_draft');
      const leftMinor = Number(parent.amount_minor) + row.amount_minor;
      // More went back than came in, or it went in another currency, so nobody can say what is left.
      if (parent.currency !== row.currency || leftMinor < 0) return answer('differs');
      const claimed = parent.claim_status !== null;
      return leftMinor > 0
        ? answer('reduce', { leftMinor, claimed })
        : answer('take_out', { claimed });
    }),
  );
}
