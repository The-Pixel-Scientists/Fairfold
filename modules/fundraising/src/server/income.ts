// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fundraising tells the other tools about money that came in (ADR
// 0102). Fund Accounting reads what each fund had on each day. The link to
// the accounts reads the sums that reached the bank, each with what it is
// made up of. Neither names a donor, and the caller's route holds the
// permission.

import { currencyOf, splitMinor, todayIn, type Currency } from '@pixel-scientists/domain/platform';

import {
  arrivalOf,
  incomingKinds,
  paymentPlatformLabels,
  returnedKinds,
  taxOn,
  type PaymentKind,
  type PaymentPlatform,
} from '../contracts/index.ts';
import { fundraisingDb, type Tx } from './context.ts';
import { readSettings } from './settings.ts';

/** HMRC pays Gift Aid in pounds. */
const GIFT_AID_CURRENCY = currencyOf('GBP');

/**
 * What came in for a fund on a day, or went back, added up so that no gift can
 * be told from another. A fee is what a payment service or the bank kept. It
 * is never money received: it comes off what is left in a fund, and off no
 * income.
 */
export interface FundIncome {
  readonly kind: 'gift' | 'gift_aid' | 'fee';
  /** Null where nobody said which fund it is for. A fee is for none, as it is in the accounts. */
  readonly fundId: string | null;
  /** The day it was received, or went back. A fee has the day it left the bank. */
  readonly on: string;
  /**
   * The day it reached the bank, or left it: that of the payout or the
   * paying-in slip it is in. Null where it has not yet, so that no figure
   * from the accounts has it. With neither a payout nor a slip to say, it is
   * `on`.
   */
  readonly bankedOn: string | null;
  /**
   * The day the gift it belongs to reached the bank, for money given back and
   * for Gift Aid, so that a fund can treat them as it treated that gift. For
   * the rest, and where no gift is known, it is `bankedOn`.
   */
  readonly giftBankedOn: string | null;
  /** Above zero. A gift's is before any fee. */
  readonly amountMinor: number;
  readonly currency: Currency;
  /** A fee is `received` where it was charged, and `given_back` where it was returned. */
  readonly state: 'received' | 'given_back';
  /** How many gifts, claims or fees it adds up. */
  readonly count: number;
}

export const moneyInSources = ['payout', 'paid_in', 'gift', 'gift_back', 'gift_aid'] as const;

export type MoneyInSource = (typeof moneyInSources)[number];

export const moneyInLineKinds = ['gift', 'gift_aid', 'refund', 'dispute', 'fee', 'other'] as const;

export type MoneyInLineKind = (typeof moneyInLineKinds)[number];

/** One part of a sum that reached the bank. */
export interface MoneyInLine {
  /** Unique in its sum, and never given to another part. */
  readonly id: string;
  readonly kind: MoneyInLineKind;
  /** Above zero. `out` says which way it went. */
  readonly amountMinor: number;
  readonly out: boolean;
  readonly fundId: string | null;
}

/**
 * One sum on the bank statement. Its lines in, less its lines out, are
 * `netMinor`, which is below zero where money left the bank and zero where
 * nothing moved. What it is made up of never changes once it is told.
 */
export interface MoneyIn {
  /** Unique among those from the same source. */
  readonly id: string;
  readonly source: MoneyInSource;
  /** What it is, in words for a person, such as `Stripe payout`. Never who gave. */
  readonly label: string;
  /** Who paid it in, such as a payment service; null where donors did, who are never named here. */
  readonly payer: string | null;
  /** The service's or HMRC's own reference. A gift's is left out, because it may name its donor. */
  readonly reference: string | null;
  readonly arrivedOn: string;
  readonly currency: Currency;
  readonly netMinor: number;
  readonly path: string;
  readonly lines: readonly MoneyInLine[];
}

const giftPath = (id: string) => `/fundraising/gifts/${id}`;
const claimPath = (id: string) => `/fundraising/gift-aid/claims/${id}`;

const zoneOf = async (tx: Tx): Promise<string> =>
  (await fundraisingDb(tx).selectFrom('app.tenant').select('timezone').executeTakeFirstOrThrow())
    .timezone;

/**
 * The gifts that came in, those since paid back included. One recorded by
 * mistake was never money, so it is not here at all. Neither is one whose
 * payment never went through, unless it had reached the bank first: paid in
 * with others, or paid by a payment service.
 */
const cameIn = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.gift')
    .where((eb) =>
      eb.or([
        eb('status', '=', 'recorded'),
        eb('void_reason', 'in', ['refunded', 'disputed']),
        eb.and([
          eb('void_reason', '=', 'bounced'),
          eb.or([
            eb('deposit_id', 'is not', null),
            eb(
              'id',
              'in',
              fundraisingDb(tx)
                .selectFrom('fundraising.payment')
                .select('gift_id')
                .where('gift_id', 'is not', null),
            ),
          ]),
        ]),
      ]),
    );

/** How a gift's money reaches the bank, as far as its own record says. */
export interface Reached {
  /** The day of the paying-in slip it is on. */
  readonly paidInOn: string | null;
  /** Whether a payout brings it, because a payment service took it. */
  readonly paidOut: boolean;
  /** The day that payout reached the bank, as far as anybody can tell. Null until it has. */
  readonly payoutOn: string | null;
}

/**
 * Every payment tied to a service or a payout, with the day its money reached
 * the bank or left it: the day its payout arrived. Nothing reads the payouts
 * of a connection that has ended, so a payment still waiting for one then
 * goes by the day the service took it, or it would wait for good (#976).
 */
const settling = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.payment as p')
    .leftJoin('fundraising.deposit as d', (join) =>
      join.onRef('d.id', '=', 'p.deposit_id').on('d.status', '=', 'arrived'),
    )
    .leftJoin('fundraising.payment_source as s', 's.id', 'p.source_id')
    .where((eb) => eb.or([eb('p.source_id', 'is not', null), eb('p.deposit_id', 'is not', null)]))
    .select((eb) => [
      'p.id',
      'p.gift_id',
      'p.kind',
      'p.taken_on',
      'p.currency',
      'p.amount_minor',
      'p.fee_minor',
      's.practice',
      eb
        .cast<string | null>(
          eb.fn.coalesce(
            'd.arrived_on',
            eb.case().when('s.status', '=', 'ended').then(eb.ref('p.taken_on')).end(),
          ),
          'text',
        )
        .as('settled_on'),
    ]);

/** How each gift reaches the bank: on its own paying-in slip, or in the payout of the payment it was. */
const reaching = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.gift as g')
    .leftJoin('fundraising.deposit as slip', 'slip.id', 'g.deposit_id')
    // One payment is one gift, so no gift is here twice.
    .leftJoin(settling(tx).as('p'), (join) =>
      join.onRef('p.gift_id', '=', 'g.id').on('p.kind', 'in', [...incomingKinds]),
    )
    .select((eb) => [
      'g.id as gift_id',
      eb.cast<string | null>('slip.arrived_on', 'text').as('paid_in_on'),
      eb('p.id', 'is not', null).as('paid_out'),
      'p.settled_on as payout_on',
      // The gift itself, where it was taken out or stands in for one that was. Its records say when
      // the first of them reached the bank, and there are few enough to read one by one.
      eb
        .case()
        .when(eb.or([eb('g.status', '=', 'voided'), eb('g.replaces_id', 'is not', null)]))
        .then(eb.ref('g.id'))
        .else(null)
        .end()
        .as('moved_id'),
    ]);

const reachedOf = (row: {
  readonly paid_in_on: string | null;
  readonly paid_out: unknown;
  readonly payout_on: string | null;
}): Reached => ({
  paidInOn: row.paid_in_on,
  paidOut: row.paid_out === true,
  payoutOn: row.payout_on,
});

/**
 * The day a gift reached the bank, from its own record and those of what was
 * left of it: the day of the paying-in slip or of the payout it is in. Null
 * where a payout has yet to bring it. A gift on no slip and in no payout
 * keeps the day it was received. That is right for one that arrives by
 * itself, and for one recorded before anybody was asked to pay gifts in.
 * Nothing tells that one from a gift still waiting to be paid in, so that
 * one keeps the day it was received as well, until it is paid in.
 */
export function bankDay(receivedOn: string, reached: readonly Reached[]): string | null {
  const paidInOn = reached.find((each) => each.paidInOn !== null)?.paidInOn ?? null;
  if (paidInOn !== null) return paidInOn;
  const paidOut = reached.find((each) => each.paidOut);
  return paidOut === undefined ? receivedOn : paidOut.payoutOn;
}

/** A gift that was taken out, or that stands in for one that was. */
export interface TakenOut {
  readonly id: string;
  /** The gift part of which went back, where this is what was left of it. */
  readonly replacesId: string | null;
  readonly fundId: string | null;
  readonly amountMinor: number;
  /** The day it went back, for one that was taken out. */
  readonly backOn: string | null;
}

export interface MovedGift extends TakenOut {
  readonly currency: string;
  readonly receivedOn: string;
  readonly methodKey: string;
  readonly depositId: string | null;
  readonly reached: Reached;
}

/** The day a gift taken out went back: the day said, or else the day it was taken out. */
const takenOutOn = (
  zone: string,
  row: { readonly given_back_on: string | null; readonly voided_at: Date | null },
): string | null =>
  row.given_back_on ?? (row.voided_at === null ? null : todayIn(zone, row.voided_at));

/** The gifts taken out since, and every gift that stands in for one of them. */
async function readMoved(tx: Tx, zone: string): Promise<MovedGift[]> {
  const rows = await cameIn(tx)
    .innerJoin(reaching(tx).as('bank'), 'bank.gift_id', 'fundraising.gift.id')
    .select((eb) => [
      'id',
      'replaces_id',
      'fund_id',
      'currency',
      eb.cast<string>('received_on', 'text').as('received_on'),
      'amount_minor',
      'method_key',
      'deposit_id',
      'voided_at',
      eb.cast<string | null>('given_back_on', 'text').as('given_back_on'),
      'bank.paid_in_on',
      'bank.paid_out',
      'bank.payout_on',
    ])
    .where((eb) => eb.or([eb('status', '=', 'voided'), eb('replaces_id', 'is not', null)]))
    .orderBy('received_on')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    replacesId: row.replaces_id,
    fundId: row.fund_id,
    currency: row.currency,
    receivedOn: row.received_on,
    amountMinor: Number(row.amount_minor),
    methodKey: row.method_key,
    depositId: row.deposit_id,
    backOn: takenOutOn(zone, row),
    reached: reachedOf(row),
  }));
}

/** Each gift as it first came in, which is the one that reached the bank. */
function firstAmong(moved: readonly MovedGift[]): (gift: MovedGift) => MovedGift {
  const byId = new Map(moved.map((gift) => [gift.id, gift]));
  const firstOf = (gift: MovedGift): MovedGift => {
    const before = gift.replacesId === null ? undefined : byId.get(gift.replacesId);
    return before === undefined ? gift : firstOf(before);
  };
  return firstOf;
}

/**
 * What was left of each gift after part of it went back, where somebody has
 * since said that what was left was no gift at all: by the gift it stood in for.
 */
async function readNoGift(tx: Tx): Promise<Map<string, number>> {
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.gift')
    .select(['replaces_id', 'amount_minor'])
    .where('replaces_id', 'is not', null)
    .where('status', '=', 'voided')
    .where('void_reason', '=', 'mistake')
    .execute();
  const left = new Map<string, number>();
  for (const { replaces_id: id, amount_minor: amount } of rows) {
    if (id !== null) left.set(id, (left.get(id) ?? 0) + Number(amount));
  }
  return left;
}

/**
 * The gifts taken out, less what was left of each that was recorded by mistake.
 * That part was never a gift, so it neither came in nor went back: only the
 * part that was paid back did. It comes off the gift it stood in for and off
 * every gift before that one, so that what went back of each stays as it was.
 */
export function lessMistaken<Gift extends TakenOut>(
  moved: readonly Gift[],
  noGift: ReadonlyMap<string, number>,
): Gift[] {
  const byId = new Map(moved.map((gift) => [gift.id, gift]));
  const less = new Map<string, number>();
  for (const [id, amountMinor] of noGift) {
    let gift = byId.get(id);
    while (gift !== undefined) {
      less.set(gift.id, (less.get(gift.id) ?? 0) + amountMinor);
      gift = gift.replacesId === null ? undefined : byId.get(gift.replacesId);
    }
  }
  return moved.map((gift) => ({
    ...gift,
    amountMinor: gift.amountMinor - (less.get(gift.id) ?? 0),
  }));
}

interface WentBack<Gift extends TakenOut = MovedGift> {
  readonly gift: Gift;
  readonly on: string;
  readonly amountMinor: number;
  /** What was left of it, where somebody has since said that is for another fund. */
  readonly movedTo: Gift | null;
}

/** What went back of each gift taken out. Where some of it was kept, only the rest went back. */
export function wentBack<Gift extends TakenOut>(moved: readonly Gift[]): WentBack<Gift>[] {
  const instead = new Map(moved.map((gift) => [gift.replacesId, gift]));
  return moved.flatMap((gift): WentBack<Gift>[] => {
    if (gift.backOn === null) return [];
    const kept = instead.get(gift.id);
    return [
      {
        gift,
        on: gift.backOn,
        amountMinor: gift.amountMinor - (kept?.amountMinor ?? 0),
        movedTo: kept !== undefined && kept.fundId !== gift.fundId ? kept : null,
      },
    ];
  });
}

/** What a claim's gifts to one fund were worth, and what went back on gifts claimed on before. */
export interface ClaimedFund {
  readonly fundId: string | null;
  readonly donationsMinor: number;
  readonly taxBackMinor: number;
}

/**
 * What HMRC paid on a claim, shared between the funds the gifts were for:
 * the tax on a gift goes where the gift went. The parts in, less the parts
 * out, are exactly what arrived, even where that is not what was claimed.
 */
export function sharedClaim(
  receivedMinor: number,
  funds: readonly ClaimedFund[],
): { fundId: string | null; amountMinor: number; out: boolean }[] {
  const given = funds.filter((fund) => fund.donationsMinor > 0);
  // With nothing claimed, what arrived has no gift to follow.
  if (given.length === 0) {
    return receivedMinor === 0 ? [] : [{ fundId: null, amountMinor: receivedMinor, out: false }];
  }
  const back = funds
    .filter((fund) => fund.taxBackMinor > 0)
    .map((fund) => ({ fundId: fund.fundId, amountMinor: fund.taxBackMinor, out: true }));
  const split = splitMinor(
    back.reduce((sum, part) => sum + part.amountMinor, receivedMinor),
    given.map((fund) => fund.donationsMinor),
  );
  return [
    ...given.map((fund, index) => ({
      fundId: fund.fundId,
      amountMinor: split[index] ?? 0,
      out: false,
    })),
    ...back,
  ].filter((part) => part.amountMinor > 0);
}

/** The claims HMRC has paid, each with what every fund had of it. */
async function readPaidClaims(tx: Tx) {
  const db = fundraisingDb(tx);
  const claims = await db
    .selectFrom('fundraising.claim')
    .select((eb) => [
      'id',
      'number',
      eb.cast<string | null>('settled_on', 'text').as('settled_on'),
      'received_minor',
      'hmrc_reference',
    ])
    .where('status', '=', 'settled')
    .orderBy('number')
    .execute();
  const lines = await db
    .selectFrom('fundraising.claim_line as l')
    .innerJoin('fundraising.claim as c', 'c.id', 'l.claim_id')
    .innerJoin('fundraising.gift as g', 'g.id', 'l.gift_id')
    // Tax goes back at the rate it was claimed at, on the claim the gift was on.
    .innerJoin('fundraising.claim_line as o', (join) =>
      join.onRef('o.gift_id', '=', 'l.gift_id').on('o.kind', '=', 'gift'),
    )
    .innerJoin('fundraising.claim as was', 'was.id', 'o.claim_id')
    .select((eb) => [
      'l.claim_id',
      'l.kind',
      'g.fund_id',
      'was.rate_percent',
      eb.fn.sum<string>('l.donation_minor').as('amount'),
    ])
    .where('c.status', '=', 'settled')
    .groupBy(['l.claim_id', 'l.kind', 'g.fund_id', 'was.rate_percent'])
    .orderBy('l.claim_id')
    .orderBy('g.fund_id')
    .execute();
  // Small donations are on the same claims, and HMRC pays for the two together.
  const small = await db
    .selectFrom('fundraising.small_line as s')
    .innerJoin('fundraising.claim as c', 'c.id', 's.claim_id')
    .innerJoin('fundraising.gift as g', 'g.id', 's.gift_id')
    .select((eb) => [
      's.claim_id',
      's.kind',
      'g.fund_id',
      'c.rate_percent',
      eb.fn.sum<string>('s.amount_minor').as('amount'),
    ])
    .where('c.status', '=', 'settled')
    .groupBy(['s.claim_id', 's.kind', 'g.fund_id', 'c.rate_percent'])
    .orderBy('s.claim_id')
    .orderBy('g.fund_id')
    .execute();
  const byClaim = Map.groupBy([...lines, ...small], (line) => line.claim_id);
  return claims.map((claim) => {
    const byFund = Map.groupBy(byClaim.get(claim.id) ?? [], (line) => line.fund_id);
    const funds = [...byFund].map(([fundId, some]): ClaimedFund => ({
      fundId,
      donationsMinor: some
        .filter((line) => line.kind === 'gift')
        .reduce((sum, line) => sum + Number(line.amount), 0),
      taxBackMinor: some
        .filter((line) => line.kind === 'adjustment')
        .reduce((sum, line) => sum + taxOn(Number(line.amount), line.rate_percent), 0),
    }));
    return {
      id: claim.id,
      number: claim.number,
      paidOn: claim.settled_on ?? '',
      reference: claim.hmrc_reference,
      receivedMinor: Number(claim.received_minor ?? 0),
      parts: sharedClaim(Number(claim.received_minor ?? 0), funds),
    };
  });
}

/** The records a gift's bank day is worked out from, as rows are grouped by them. */
interface GiftDayRow {
  readonly received_on: string | null;
  readonly paid_in_on: string | null;
  readonly paid_out: unknown;
  readonly payout_on: string | null;
  /** The gift itself, where it was taken out or stands in for one that was. */
  readonly moved_id: string | null;
}

/** The day the gift behind a row reached the bank. */
type GiftDay = (row: GiftDayRow & { readonly received_on: string }) => string | null;

interface ClaimedDay {
  readonly giftBankedOn: string | null;
  readonly amountMinor: number;
}

const claimedKey = (claimId: string, fundId: string | null, out: boolean) =>
  JSON.stringify([claimId, fundId, out]);

/** What the gifts on each paid claim came to, for each fund, by the day they reached the bank. */
async function readClaimedDays(
  tx: Tx,
  giftDay: GiftDay,
): Promise<ReadonlyMap<string, readonly ClaimedDay[]>> {
  const db = fundraisingDb(tx);
  const taxed = db
    .selectFrom('fundraising.claim_line')
    .select(['claim_id', 'gift_id', 'kind', 'donation_minor as amount']);
  const small = db
    .selectFrom('fundraising.small_line')
    .select(['claim_id', 'gift_id', 'kind', 'amount_minor as amount']);
  const rows = await db
    .selectFrom(taxed.unionAll(small).as('l'))
    .innerJoin('fundraising.claim as c', 'c.id', 'l.claim_id')
    .innerJoin('fundraising.gift as g', 'g.id', 'l.gift_id')
    .innerJoin(reaching(tx).as('bank'), 'bank.gift_id', 'g.id')
    .select((eb) => [
      'l.claim_id',
      'l.kind',
      'g.fund_id',
      eb.cast<string>('g.received_on', 'text').as('received_on'),
      'bank.paid_in_on',
      'bank.paid_out',
      'bank.payout_on',
      'bank.moved_id',
      eb.fn.sum<string>('l.amount').as('amount'),
    ])
    .where('c.status', '=', 'settled')
    .groupBy([
      'l.claim_id',
      'l.kind',
      'g.fund_id',
      'g.received_on',
      'bank.paid_in_on',
      'bank.paid_out',
      'bank.payout_on',
      'bank.moved_id',
    ])
    .execute();
  const days = new Map<string, Map<string | null, number>>();
  for (const row of rows) {
    const key = claimedKey(row.claim_id, row.fund_id, row.kind === 'adjustment');
    const some = days.get(key) ?? new Map<string | null, number>();
    const day = giftDay(row);
    some.set(day, (some.get(day) ?? 0) + Number(row.amount));
    days.set(key, some);
  }
  return new Map(
    [...days].map(([key, some]) => [
      key,
      [...some]
        .map(([giftBankedOn, amountMinor]) => ({ giftBankedOn, amountMinor }))
        // One order whatever the database's, so that a penny over always falls on the same day.
        .toSorted((a, b) => (a.giftBankedOn ?? '~').localeCompare(b.giftBankedOn ?? '~')),
    ]),
  );
}

/**
 * A fund's part of a claim, shared between the days its gifts reached the
 * bank. The shares come to the part exactly, so no fund has more or less.
 */
export function sharedByDay(
  amountMinor: number,
  days: readonly ClaimedDay[],
  paidOn: string,
): ClaimedDay[] {
  if (days.length === 0) return [{ giftBankedOn: paidOn, amountMinor }];
  const split = splitMinor(
    amountMinor,
    days.map((day) => day.amountMinor),
  );
  return days
    .map(({ giftBankedOn }, index) => ({ giftBankedOn, amountMinor: split[index] ?? 0 }))
    .filter((share) => share.amountMinor > 0);
}

/** Gift Aid that giving sites claimed and paid with the gifts, or took back, by fund and day. */
async function readSiteAid(tx: Tx, giftDay: GiftDay) {
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.payment as p')
    .innerJoin('fundraising.deposit as d', 'd.id', 'p.deposit_id')
    .leftJoin('fundraising.payment as about', (join) =>
      join
        .onRef('about.platform', '=', 'p.platform')
        .onRef('about.external_id', '=', 'p.payment_ref')
        .on('about.kind', '=', 'payment'),
    )
    .leftJoin('fundraising.gift as g', 'g.id', 'about.gift_id')
    .leftJoin(reaching(tx).as('bank'), 'bank.gift_id', 'g.id')
    .select((eb) => [
      'g.fund_id',
      'p.currency',
      eb.cast<string | null>('g.received_on', 'text').as('received_on'),
      'bank.paid_in_on',
      'bank.paid_out',
      'bank.payout_on',
      'bank.moved_id',
      eb.cast<string>('d.arrived_on', 'text').as('on'),
      eb.fn<number>('sign', ['p.amount_minor']).as('way'),
      eb.fn.sum<string>('p.amount_minor').as('amount'),
      eb.fn.countAll<string>().as('count'),
    ])
    .where('p.kind', '=', 'gift_aid')
    .groupBy((eb) => [
      'g.fund_id',
      'p.currency',
      'g.received_on',
      'bank.paid_in_on',
      'bank.paid_out',
      'bank.payout_on',
      'bank.moved_id',
      'd.arrived_on',
      eb.fn<number>('sign', ['p.amount_minor']),
    ])
    .execute();
  return rows.map((row) => ({
    fundId: row.fund_id,
    on: row.on,
    // A site's file names a payout only once it has arrived.
    bankedOn: row.on,
    giftBankedOn:
      row.received_on === null ? row.on : giftDay({ ...row, received_on: row.received_on }),
    amountMinor: Math.abs(Number(row.amount)),
    currency: currencyOf(row.currency),
    state: row.way < 0 ? ('given_back' as const) : ('received' as const),
    count: Number(row.count),
  }));
}

/**
 * The day the payout that took each gift's money back reached the bank, by
 * gift. Null where it has not yet. A gift that is not here went back by hand.
 */
async function readTakenBack(tx: Tx): Promise<ReadonlyMap<string, string | null>> {
  const rows = await settling(tx)
    .where('p.gift_id', 'is not', null)
    .where('p.kind', 'in', [...returnedKinds])
    // Latest first, so that of several the earliest is the one kept.
    .orderBy('p.taken_on', 'desc')
    .orderBy('p.id', 'desc')
    .execute();
  return new Map(
    rows.flatMap((row) => (row.gift_id === null ? [] : [[row.gift_id, row.settled_on]])),
  );
}

/**
 * The day money that went back left the bank. A payment service takes it out
 * of a payout, and it has left once that payout arrives. Money given back by
 * hand left on the day somebody said, unless the gift itself has yet to reach
 * the bank.
 */
export function backDay(
  on: string,
  takenBack: string | null | undefined,
  reachedOn: string | null,
): string | null {
  if (takenBack !== undefined) return takenBack;
  return reachedOn === null ? null : on;
}

/** What was kept on a day, added up. */
export interface FeeSum {
  readonly on: string;
  readonly currency: string;
  /** Above zero where it was charged, and below where it was returned. */
  readonly amountMinor: number;
  readonly count: number;
}

/**
 * The fees of a day as rows of their own, charged apart from returned. They
 * are for no fund, as they are in the accounts, so they come off the fund
 * that has income with none chosen.
 */
export function feeRows(sums: readonly FeeSum[]): FundIncome[] {
  const rows = new Map<string, FundIncome>();
  for (const { on, currency, amountMinor, count } of sums) {
    if (amountMinor === 0) continue;
    const state = amountMinor > 0 ? 'received' : 'given_back';
    const key = JSON.stringify([on, currency, state]);
    const had = rows.get(key);
    rows.set(key, {
      kind: 'fee',
      fundId: null,
      on,
      bankedOn: on,
      giftBankedOn: on,
      amountMinor: (had?.amountMinor ?? 0) + Math.abs(amountMinor),
      currency: currencyOf(currency),
      state,
      count: (had?.count ?? 0) + count,
    });
  }
  return [...rows.values()];
}

/**
 * What payment services and the bank kept, by the day it left the bank: the
 * fee on each payment whose money has settled, fees a service lists by
 * themselves, and what was taken off gifts paid in together. A fee a
 * service gave back is below zero.
 */
async function readFees(tx: Tx): Promise<FeeSum[]> {
  const db = fundraisingDb(tx);
  const settled = () =>
    db
      .selectFrom(settling(tx).as('p'))
      .where('p.settled_on', 'is not', null)
      // Nothing reached the bank from a service's practice mode.
      .where((eb) => eb.or([eb('p.practice', 'is', null), eb('p.practice', '=', false)]));
  const onPayments = await settled()
    .select((eb) => [
      eb.ref('p.settled_on').$notNull().as('on'),
      'p.currency',
      eb.fn.sum<string>('p.fee_minor').as('amount'),
      eb.fn.countAll<string>().as('count'),
    ])
    .where('p.fee_minor', '<>', '0')
    .groupBy((eb) => ['p.settled_on', 'p.currency', eb.fn<number>('sign', ['p.fee_minor'])])
    .execute();
  // Money out is below zero, so a fee listed by itself is, and one given back is above.
  const bySelf = await settled()
    .select((eb) => [
      eb.ref('p.settled_on').$notNull().as('on'),
      'p.currency',
      eb.fn.sum<string>('p.amount_minor').as('amount'),
      eb.fn.countAll<string>().as('count'),
    ])
    .where('p.kind', '=', 'fee')
    .groupBy((eb) => ['p.settled_on', 'p.currency', eb.fn<number>('sign', ['p.amount_minor'])])
    .execute();
  const onSlips = await db
    .selectFrom('fundraising.deposit')
    .select((eb) => [
      eb.cast<string>('arrived_on', 'text').as('on'),
      'currency',
      eb.fn.sum<string>('fee_minor').as('amount'),
      eb.fn.countAll<string>().as('count'),
    ])
    .where('kind', '=', 'paid_in')
    .where('fee_minor', '>', '0')
    .groupBy(['arrived_on', 'currency'])
    .execute();
  const sum = (way: 1 | -1) => (row: (typeof onSlips)[number]) => ({
    on: row.on,
    currency: row.currency,
    amountMinor: way * Number(row.amount),
    count: Number(row.count),
  });
  return [...onPayments.map(sum(1)), ...bySelf.map(sum(-1)), ...onSlips.map(sum(1))];
}

/** Rows for the same fund, day and bank day as one, so that no gift can be told from another. */
function addedUp(rows: readonly FundIncome[]): FundIncome[] {
  const sums = new Map<string, FundIncome>();
  for (const row of rows) {
    const key = JSON.stringify([row.fundId, row.currency, row.on, row.bankedOn]);
    const had = sums.get(key);
    sums.set(
      key,
      had === undefined
        ? row
        : { ...had, amountMinor: had.amountMinor + row.amountMinor, count: had.count + row.count },
    );
  }
  return [...sums.values()];
}

/**
 * What gifts in one currency came to by day: each gift whole on the day it
 * came in, and what was given back, below zero, on the day it went back. So a
 * gift given back in a later year stays in the year it came in, as it does in
 * Fund Accounting (#969).
 */
export async function raisedByDay(
  tx: Tx,
  currency: string,
): Promise<{ readonly day: string; readonly amountMinor: number }[]> {
  const zone = await zoneOf(tx);
  const standing = await fundraisingDb(tx)
    .selectFrom('fundraising.gift')
    .select((eb) => [
      eb.cast<string>('received_on', 'text').as('day'),
      eb.fn.sum<string>('amount_minor').as('amount'),
    ])
    .where('replaces_id', 'is', null)
    .where('status', '=', 'recorded')
    .where('currency', '=', currency)
    .groupBy('received_on')
    .execute();
  const moved = lessMistaken(await readMoved(tx, zone), await readNoGift(tx)).filter(
    (gift) => gift.currency === currency,
  );
  return [
    ...standing.map(({ day, amount }) => ({ day, amountMinor: Number(amount) })),
    ...moved
      .filter((gift) => gift.replacesId === null)
      .map((gift) => ({ day: gift.receivedOn, amountMinor: gift.amountMinor })),
    ...wentBack(moved).map(({ on, amountMinor }) => ({ day: on, amountMinor: -amountMinor })),
  ];
}

/**
 * Each time all or part of a gift was given back, by the gift it was taken
 * from. Reporting's own reader asks for it, so it reads only what a gift was
 * and when it went, and nothing of how its money reached the bank.
 */
export async function givenBack(tx: Tx, zone: string) {
  const rows = await cameIn(tx)
    .select((eb) => [
      'id',
      'replaces_id',
      'donor_party_id',
      'campaign_id',
      'fund_id',
      'currency',
      eb.cast<string>('received_on', 'text').as('received_on'),
      'amount_minor',
      'voided_at',
      eb.cast<string | null>('given_back_on', 'text').as('given_back_on'),
    ])
    .where((eb) => eb.or([eb('status', '=', 'voided'), eb('replaces_id', 'is not', null)]))
    .orderBy('received_on')
    .orderBy('id')
    .execute();
  const moved = rows.map((row) => ({
    id: row.id,
    replacesId: row.replaces_id,
    donorPartyId: row.donor_party_id,
    campaignId: row.campaign_id,
    fundId: row.fund_id,
    currency: row.currency,
    receivedOn: row.received_on,
    amountMinor: Number(row.amount_minor),
    backOn: takenOutOn(zone, row),
  }));
  return wentBack(lessMistaken(moved, await readNoGift(tx))).filter(
    ({ amountMinor }) => amountMinor > 0,
  );
}

/** What came in for each fund and what went back, day by day, and the fees that came off it. */
export async function fundIncome(tx: Tx): Promise<FundIncome[]> {
  const zone = await zoneOf(tx);
  // What is left of a gift came in with the whole of it, so only the whole is counted.
  const standing = await cameIn(tx)
    .innerJoin(reaching(tx).as('bank'), 'bank.gift_id', 'fundraising.gift.id')
    .where('replaces_id', 'is', null)
    .where('status', '=', 'recorded')
    .select((eb) => [
      'fund_id',
      'currency',
      eb.cast<string>('received_on', 'text').as('on'),
      'bank.paid_in_on',
      'bank.paid_out',
      'bank.payout_on',
      eb.fn.sum<string>('amount_minor').as('amount'),
      eb.fn.countAll<string>().as('count'),
    ])
    .groupBy([
      'fund_id',
      'currency',
      'received_on',
      'bank.paid_in_on',
      'bank.paid_out',
      'bank.payout_on',
    ])
    .execute();
  const moved = lessMistaken(await readMoved(tx, zone), await readNoGift(tx));
  const firstOf = firstAmong(moved);
  // A gift taken out reached the bank as it first was, however what is left of it is held now.
  const records = Map.groupBy(moved, (gift) => firstOf(gift).id);
  const reachedOn = (gift: MovedGift): string | null => {
    const first = firstOf(gift);
    return bankDay(
      first.receivedOn,
      (records.get(first.id) ?? []).map(({ reached }) => reached),
    );
  };
  const takenBack = await readTakenBack(tx);
  const back = wentBack(moved);
  const byId = new Map(moved.map((gift) => [gift.id, gift]));
  const giftDay: GiftDay = (row) => {
    const gift = row.moved_id === null ? undefined : byId.get(row.moved_id);
    return gift === undefined ? bankDay(row.received_on, [reachedOf(row)]) : reachedOn(gift);
  };
  const siteAid = await readSiteAid(tx, giftDay);
  const claimedDays = await readClaimedDays(tx, giftDay);
  const claims = await readPaidClaims(tx);
  const fees = await readFees(tx);
  const received = [
    ...standing.map((row): FundIncome => {
      const bankedOn = bankDay(row.on, [reachedOf(row)]);
      return {
        kind: 'gift',
        fundId: row.fund_id,
        on: row.on,
        bankedOn,
        giftBankedOn: bankedOn,
        amountMinor: Number(row.amount),
        currency: currencyOf(row.currency),
        state: 'received',
        count: Number(row.count),
      };
    }),
    ...moved
      .filter((gift) => gift.replacesId === null)
      .map((gift): FundIncome => ({
        kind: 'gift',
        fundId: gift.fundId,
        on: gift.receivedOn,
        bankedOn: reachedOn(gift),
        giftBankedOn: reachedOn(gift),
        amountMinor: gift.amountMinor,
        currency: currencyOf(gift.currency),
        state: 'received',
        count: 1,
      })),
  ];
  return [
    ...addedUp(received),
    ...back.flatMap(({ gift, on, amountMinor, movedTo }): FundIncome[] => {
      const row = {
        kind: 'gift',
        on,
        bankedOn: backDay(on, takenBack.get(gift.id), reachedOn(gift)),
        giftBankedOn: reachedOn(gift),
        currency: currencyOf(gift.currency),
        count: 1,
      } as const;
      const kept = movedTo?.amountMinor ?? 0;
      return [
        {
          ...row,
          fundId: gift.fundId,
          amountMinor: amountMinor + kept,
          state: 'given_back',
        },
        ...(movedTo === null
          ? []
          : [{ ...row, fundId: movedTo.fundId, amountMinor: kept, state: 'received' } as const]),
      ];
    }),
    ...siteAid.map((row): FundIncome => ({ ...row, kind: 'gift_aid' })),
    ...claims.flatMap((claim) =>
      claim.parts.flatMap((part) =>
        sharedByDay(
          part.amountMinor,
          claimedDays.get(claimedKey(claim.id, part.fundId, part.out)) ?? [],
          claim.paidOn,
        ).map(({ giftBankedOn, amountMinor }, index): FundIncome => ({
          kind: 'gift_aid',
          fundId: part.fundId,
          on: claim.paidOn,
          bankedOn: claim.paidOn,
          giftBankedOn,
          amountMinor,
          currency: GIFT_AID_CURRENCY,
          state: part.out ? 'given_back' : 'received',
          // It is one claim, however many days its gifts came in on.
          count: index === 0 ? 1 : 0,
        })),
      ),
    ),
    ...feeRows(fees),
  ];
}

export interface PaidOutPart {
  readonly id: string;
  readonly kind: PaymentKind;
  /** Whether somebody said it was no gift. */
  readonly leftOut: boolean;
  /** Before the fee, and below zero for money that went out. */
  readonly amountMinor: number;
  readonly feeMinor: number;
  readonly fundId: string | null;
}

const lineKinds: Readonly<Record<PaymentKind, MoneyInLineKind>> = {
  payment: 'gift',
  refund: 'refund',
  dispute: 'dispute',
  dispute_won: 'dispute',
  failure: 'refund',
  fee: 'fee',
  gift_aid: 'gift_aid',
  other: 'other',
};

/** What a payout is made up of. What the service did not list is a line of its own, so the lines always come to it. */
export function payoutLines(netMinor: number, parts: readonly PaidOutPart[]): MoneyInLine[] {
  const lines = parts.flatMap((part): MoneyInLine[] => [
    {
      id: part.id,
      kind: part.leftOut ? 'other' : lineKinds[part.kind],
      amountMinor: Math.abs(part.amountMinor),
      out: part.amountMinor < 0,
      fundId: part.leftOut ? null : part.fundId,
    },
    ...(part.feeMinor === 0
      ? []
      : [
          {
            id: `${part.id}:fee`,
            kind: 'fee',
            amountMinor: Math.abs(part.feeMinor),
            out: part.feeMinor > 0,
            fundId: null,
          } as const,
        ]),
  ]);
  const rest = lines.reduce(
    (left, line) => left - (line.out ? -line.amountMinor : line.amountMinor),
    netMinor,
  );
  return rest === 0
    ? lines
    : [
        ...lines,
        { id: 'rest', kind: 'other', amountMinor: Math.abs(rest), out: rest < 0, fundId: null },
      ];
}

/** The payouts and payings-in that arrived, once every payment in them has been dealt with. */
async function readDeposits(tx: Tx, from: string): Promise<MoneyIn[]> {
  const db = fundraisingDb(tx);
  const deposits = await db
    .selectFrom('fundraising.deposit')
    .select((eb) => [
      'id',
      'kind',
      'platform',
      'reference',
      eb.cast<string>('arrived_on', 'text').as('arrived_on'),
      'currency',
      'amount_minor',
      'fee_minor',
    ])
    .where('status', '=', 'arrived')
    .where((eb) => eb.or([eb('kind', '=', 'paid_in'), eb('matched_at', 'is not', null)]))
    // Nothing reached the bank from a service's practice mode.
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('fundraising.payment_source as s')
            .select('s.id')
            .whereRef('s.id', '=', 'fundraising.deposit.source_id')
            .where('s.practice', '=', true),
        ),
      ),
    )
    .where('arrived_on', '>=', from)
    .orderBy('arrived_on')
    .orderBy('id')
    .execute();
  if (deposits.length === 0) return [];
  const wanted = db
    .selectFrom('fundraising.deposit')
    .select('id')
    .where('status', '=', 'arrived')
    .where('arrived_on', '>=', from);
  const payments = await db
    .selectFrom('fundraising.payment as p')
    .leftJoin('fundraising.payment as about', (join) =>
      join
        .onRef('about.platform', '=', 'p.platform')
        .onRef('about.external_id', '=', 'p.payment_ref')
        .on('about.kind', '=', 'payment')
        .on('p.kind', '=', 'gift_aid'),
    )
    .leftJoin('fundraising.gift as g', (join) =>
      join.on((eb) => eb('g.id', '=', eb.fn.coalesce('p.gift_id', 'about.gift_id'))),
    )
    .select([
      'p.id',
      'p.deposit_id',
      'p.kind',
      'p.status',
      'p.amount_minor',
      'p.fee_minor',
      'g.fund_id',
    ])
    .where('p.deposit_id', 'in', wanted)
    .orderBy('p.taken_on')
    .orderBy('p.id')
    .execute();
  const handed = await db
    .selectFrom('fundraising.gift')
    .select(['id', 'deposit_id', 'amount_minor', 'fund_id'])
    .where('deposit_id', 'in', wanted)
    .orderBy('received_on')
    .orderBy('id')
    .execute();
  const paymentsIn = Map.groupBy(payments, (row) => row.deposit_id);
  const giftsIn = Map.groupBy(handed, (row) => row.deposit_id);
  return deposits.map((row) => {
    const netMinor = Number(row.amount_minor);
    const service =
      row.platform === null ? null : paymentPlatformLabels[row.platform as PaymentPlatform];
    const fee = Number(row.fee_minor);
    return {
      id: row.id,
      source: service === null ? 'paid_in' : 'payout',
      label: service === null ? 'Gifts paid in together' : `${service} payout`,
      payer: service,
      reference: row.reference === '' ? null : row.reference,
      arrivedOn: row.arrived_on,
      currency: currencyOf(row.currency),
      netMinor,
      path: `/fundraising/bank/${row.id}`,
      lines:
        service === null
          ? [
              ...(giftsIn.get(row.id) ?? []).map((gift) => ({
                id: gift.id,
                kind: 'gift' as const,
                amountMinor: Number(gift.amount_minor),
                out: false,
                fundId: gift.fund_id,
              })),
              ...(fee === 0
                ? []
                : [{ id: 'fee', kind: 'fee' as const, amountMinor: fee, out: true, fundId: null }]),
            ]
          : payoutLines(
              netMinor,
              (paymentsIn.get(row.id) ?? []).map((payment) => ({
                id: payment.id,
                kind: payment.kind as PaymentKind,
                leftOut: payment.status === 'left_out',
                amountMinor: Number(payment.amount_minor),
                feeMinor: Number(payment.fee_minor),
                fundId: payment.fund_id,
              })),
            ),
    };
  });
}

/** Every sum that reached the bank or left it from a day on, with what it is made up of. */
export async function moneyIn(tx: Tx, from: string): Promise<MoneyIn[]> {
  const db = fundraisingDb(tx);
  const zone = await zoneOf(tx);
  const { words } = await readSettings(tx);
  // One whose way of giving arrives with others waits until it is paid in, and some never are money.
  const alone = new Set(
    words.methods.filter((method) => arrivalOf(method) === 'alone').map(({ key }) => key),
  );
  // A payout brings these to the bank, and takes back what went back.
  const service = db
    .selectFrom('fundraising.payment')
    .select('gift_id')
    .where('gift_id', 'is not', null)
    .where((eb) => eb.or([eb('source_id', 'is not', null), eb('deposit_id', 'is not', null)]));
  // One that came in by itself can still go back through the service that took it.
  const broughtIn = service.where('kind', 'in', [...incomingKinds]);
  const byItself = await cameIn(tx)
    .select((eb) => [
      'id',
      eb.cast<string>('received_on', 'text').as('received_on'),
      'amount_minor',
      'currency',
      'fund_id',
    ])
    .where('received_on', '>=', from)
    .where('replaces_id', 'is', null)
    .where('deposit_id', 'is', null)
    .where('method_key', 'in', [...alone, ''])
    .where('id', 'not in', broughtIn)
    .orderBy('received_on')
    .orderBy('id')
    .execute();
  const gifts = byItself.map((gift): MoneyIn => ({
    id: gift.id,
    source: 'gift',
    label: 'Gift',
    payer: null,
    reference: null,
    arrivedOn: gift.received_on,
    currency: currencyOf(gift.currency),
    netMinor: Number(gift.amount_minor),
    path: giftPath(gift.id),
    lines: [
      {
        id: gift.id,
        kind: 'gift',
        amountMinor: Number(gift.amount_minor),
        out: false,
        fundId: gift.fund_id,
      },
    ],
  }));

  const moved = await readMoved(tx, zone);
  const firstOf = firstAmong(moved);
  const tied =
    moved.length === 0
      ? []
      : await service
          .select('kind')
          .where(
            'gift_id',
            'in',
            moved.map(({ id }) => id),
          )
          .execute();
  const incoming: ReadonlySet<string> = new Set(incomingKinds);
  // What a service brought in it also takes back, the rest of the gift included.
  const brought = new Set(tied.flatMap((row) => (incoming.has(row.kind) ? [row.gift_id] : [])));
  // It takes back only the part it says it did of a gift that came in by itself.
  const serviced = new Set(tied.map((row) => row.gift_id));
  const back = wentBack(moved).flatMap(({ gift, on, amountMinor }): MoneyIn[] => {
    const first = firstOf(gift);
    const arrived = first.depositId !== null || alone.has(first.methodKey);
    if (!arrived || amountMinor === 0 || brought.has(first.id) || serviced.has(gift.id)) return [];
    return [
      {
        id: gift.id,
        source: 'gift_back',
        label: 'Gift paid back',
        payer: null,
        reference: null,
        arrivedOn: on,
        currency: currencyOf(gift.currency),
        netMinor: -amountMinor,
        path: giftPath(gift.id),
        lines: [{ id: gift.id, kind: 'refund', amountMinor, out: true, fundId: gift.fundId }],
      },
    ];
  });
  const aid = (await readPaidClaims(tx))
    .filter((claim) => claim.parts.length > 0)
    .map((claim): MoneyIn => ({
      id: claim.id,
      source: 'gift_aid',
      label: `Gift Aid claim ${String(claim.number)}`,
      payer: 'HMRC',
      reference: claim.reference,
      arrivedOn: claim.paidOn,
      currency: GIFT_AID_CURRENCY,
      netMinor: claim.receivedMinor,
      path: claimPath(claim.id),
      lines: claim.parts.map((part) => ({
        id: `${part.fundId ?? 'none'}:${part.out ? 'back' : 'in'}`,
        kind: 'gift_aid',
        amountMinor: part.amountMinor,
        out: part.out,
        fundId: part.fundId,
      })),
    }));
  const deposits = await readDeposits(tx, from);
  return [...deposits, ...gifts, ...back, ...aid].filter((sum) => sum.arrivedOn >= from);
}
