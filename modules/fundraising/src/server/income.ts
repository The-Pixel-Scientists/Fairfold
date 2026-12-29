// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fundraising tells the other tools about money that came in (ADR
// 0102). Fund Accounting reads what each fund had on each day. The link to
// the accounts reads the sums that reached the bank, each with what it is
// made up of. Neither names a donor, and the caller's route holds the
// permission.

import { currencyOf, splitMinor, todayIn, type Currency } from '@pixel-scientists/domain/platform';

import { taxOn } from '../contracts/index.ts';
import { fundraisingDb, type Tx } from './context.ts';

/** HMRC pays Gift Aid in pounds. */
const GIFT_AID_CURRENCY = currencyOf('GBP');

/** What came in for a fund on a day, or went back, added up so that no gift can be told from another. */
export interface FundIncome {
  readonly kind: 'gift' | 'gift_aid';
  /** Null where nobody said which fund it is for. */
  readonly fundId: string | null;
  readonly on: string;
  /** Above zero, before any fee. */
  readonly amountMinor: number;
  readonly currency: Currency;
  readonly state: 'received' | 'given_back';
  /** How many gifts or claims it adds up. */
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
 * mistake, or whose payment never went through, was never money, so it is
 * not here at all.
 */
const cameIn = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.gift')
    .where((eb) => eb.or([eb('status', '=', 'recorded'), eb('void_reason', '=', 'refunded')]));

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
  const byClaim = Map.groupBy(lines, (line) => line.claim_id);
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

/** What came in for each fund and what went back, day by day. */
export async function fundIncome(tx: Tx): Promise<FundIncome[]> {
  const zone = await zoneOf(tx);
  const received = await cameIn(tx)
    .select((eb) => [
      'fund_id',
      'currency',
      eb.cast<string>('received_on', 'text').as('on'),
      eb.fn.sum<string>('amount_minor').as('amount'),
      eb.fn.countAll<string>().as('count'),
    ])
    .groupBy(['fund_id', 'currency', 'received_on'])
    .execute();
  const back = await cameIn(tx)
    .where('status', '=', 'voided')
    .select(['fund_id', 'currency', 'voided_at', 'amount_minor'])
    .execute();
  const claims = await readPaidClaims(tx);
  return [
    ...received.map((row): FundIncome => ({
      kind: 'gift',
      fundId: row.fund_id,
      on: row.on,
      amountMinor: Number(row.amount),
      currency: currencyOf(row.currency),
      state: 'received',
      count: Number(row.count),
    })),
    ...back.flatMap((row): FundIncome[] =>
      row.voided_at === null
        ? []
        : [
            {
              kind: 'gift',
              fundId: row.fund_id,
              on: todayIn(zone, row.voided_at),
              amountMinor: Number(row.amount_minor),
              currency: currencyOf(row.currency),
              state: 'given_back',
              count: 1,
            },
          ],
    ),
    ...claims.flatMap((claim) =>
      claim.parts.map((part): FundIncome => ({
        kind: 'gift_aid',
        fundId: part.fundId,
        on: claim.paidOn,
        amountMinor: part.amountMinor,
        currency: GIFT_AID_CURRENCY,
        state: part.out ? 'given_back' : 'received',
        count: 1,
      })),
    ),
  ];
}

/** Every sum that reached the bank or left it from a day on, with what it is made up of. */
export async function moneyIn(tx: Tx, from: string): Promise<MoneyIn[]> {
  const zone = await zoneOf(tx);
  const rows = await cameIn(tx)
    .select((eb) => [
      'id',
      eb.cast<string>('received_on', 'text').as('received_on'),
      'amount_minor',
      'currency',
      'fund_id',
      'voided_at',
    ])
    .where((eb) => eb.or([eb('received_on', '>=', from), eb('status', '=', 'voided')]))
    .orderBy('received_on')
    .orderBy('id')
    .execute();
  const gifts = rows.flatMap((gift): MoneyIn[] => {
    const amountMinor = Number(gift.amount_minor);
    const line = {
      id: gift.id,
      kind: 'gift',
      amountMinor,
      out: false,
      fundId: gift.fund_id,
    } as const;
    const received = {
      id: gift.id,
      source: 'gift',
      label: 'Gift',
      payer: null,
      reference: null,
      arrivedOn: gift.received_on,
      currency: currencyOf(gift.currency),
      netMinor: amountMinor,
      path: giftPath(gift.id),
      lines: [line],
    } as const;
    return gift.voided_at === null
      ? [received]
      : [
          received,
          {
            ...received,
            source: 'gift_back',
            label: 'Gift paid back',
            arrivedOn: todayIn(zone, gift.voided_at),
            netMinor: -amountMinor,
            lines: [{ ...line, kind: 'refund', out: true }],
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
  return [...gifts, ...aid].filter((sum) => sum.arrivedOn >= from);
}
