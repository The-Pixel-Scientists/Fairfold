// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What came in for a fund, and what is left in it (ADR 0102). A member
// copies what the accounts say was in the fund at the end of a day. From
// there Fairfold adds what reached the bank since and takes off what was
// paid since, every time it is read. The accounts stay the book of record:
// what is left is never stored, and counts only the money Fairfold knows
// about.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import {
  flowMovement,
  incomeMovement,
  spendable,
  standingOf,
  standingOn,
  type AccountsFigure,
  type CapitalRules,
  type Movement,
  type Standing,
} from './held.ts';
import { fundsMessages, says } from './messages.ts';
import type { FundFlow } from './position.ts';
import { amount, dateSchema, paragraphs, timestampSchema } from './schemas.ts';

/**
 * What came in for a fund on a day, or went back. A fee is what a payment
 * service or the bank kept: it was charged where it is `received`, and
 * returned where it is `given_back`. It is never money that came in.
 */
export interface Income {
  readonly kind: 'gift' | 'gift_aid' | 'fee';
  /** The day it was received, or went back. What came in by period goes by this. */
  readonly on: string;
  /**
   * The day it reached the bank, or left it. Null where it has not yet. A
   * figure from the accounts has only what the bank had by its day, so what
   * is left goes by this.
   */
  readonly bankedOn: string | null;
  /**
   * The day the gift it belongs to reached the bank, for money given back and
   * for Gift Aid. Both go into or come off the capital as that gift did.
   */
  readonly giftBankedOn: string | null;
  readonly amountMinor: number;
  readonly state: 'received' | 'given_back';
  /** How many gifts, claims or fees it adds up. */
  readonly count: number;
}

export const leftSchema = z.object({
  /** The day of the figure it is worked out from. */
  asAt: dateSchema,
  /** In the fund that day, before anything promised is taken off. */
  startMinor: z.int(),
  /**
   * Reached the bank since, less what went back and the fees kept. What has
   * yet to reach it counts as well.
   */
  receivedMinor: z.int(),
  /** What its investments earned or gained since, less what they lost. */
  investedMinor: z.int(),
  /** Charged since for looking after it. */
  chargedMinor: z.int(),
  /** Charges on other funds paid to it since. */
  chargesInMinor: z.int(),
  /** Paid out since, less what came back. */
  spentMinor: z.int(),
  leftMinor: z.int(),
  /** Whether part of it is capital, which is not there to spend. */
  keepsCapital: z.boolean(),
  /** How much of what is left is capital. Null where it keeps none, or nobody has said how much. */
  capitalMinor: z.int().nullable(),
  /** Agreed and not yet paid, whenever it is due. */
  promisedMinor: z.int(),
  /**
   * What is left to spend once all of that is paid: the capital is taken off
   * where it is known. Below zero when more is promised than there is.
   */
  afterMinor: z.int(),
});

export type Left = z.infer<typeof leftSchema>;

type Counted = Pick<Income, 'kind' | 'amountMinor' | 'state'>;

const net = (incomes: readonly Counted[]): number =>
  incomes.reduce(
    (sum, { state, amountMinor }) => sum + (state === 'received' ? amountMinor : -amountMinor),
    0,
  );

type Flows = readonly Pick<FundFlow, 'amountMinor' | 'state' | 'on'>[];

/** What a member recorded on a fund, and how it treats its capital. */
export interface Held extends CapitalRules {
  /** Its entries, and the charges on other funds that were paid to it. */
  readonly moved: readonly Movement[];
}

export const nothingHeld: Held = {
  keepsCapital: false,
  giftsToCapital: false,
  giftsToCapitalChangedOn: [],
  moved: [],
};

/** Everything that has moved a fund. */
export const movementsOf = (
  flows: Flows,
  incomes: readonly Income[],
  held: Held = nothingHeld,
): Movement[] => [
  ...incomes.map((income) => incomeMovement(income, held)),
  ...flows.flatMap(flowMovement),
  ...held.moved,
];

/** Received less given back, before any fee. A fee is no income, so none is counted here. */
export const receivedIn = (incomes: readonly Counted[]): number =>
  net(incomes.filter(({ kind }) => kind !== 'fee'));

/** What is left in a fund. Null with no figure from the accounts to start from. */
export function leftOf(
  figure: AccountsFigure | null,
  flows: Flows,
  incomes: readonly Income[],
  held: Held = nothingHeld,
): Left | null {
  if (figure === null) return null;
  const { asAt } = figure;
  const { keepsCapital } = held;
  const since = movementsOf(flows, incomes, held).filter(({ on }) => on > asAt);
  const sum = (...kinds: readonly Movement['kind'][]) =>
    since.reduce((all, { kind, totalMinor }) => (kinds.includes(kind) ? all + totalMinor : all), 0);
  const start = standingOf(figure, keepsCapital);
  const left = {
    totalMinor: start.totalMinor + since.reduce((all, { totalMinor }) => all + totalMinor, 0),
    capitalMinor:
      start.capitalMinor === null
        ? null
        : start.capitalMinor + since.reduce((all, { capitalMinor }) => all + capitalMinor, 0),
  };
  const promisedMinor = flows
    .filter(({ state }) => state === 'promised')
    .reduce((all, flow) => all + flow.amountMinor, 0);
  return {
    asAt,
    startMinor: start.totalMinor,
    receivedMinor: sum('gift', 'gift_back', 'gift_aid', 'gift_aid_back', 'fee', 'fee_back'),
    investedMinor: sum('income', 'gain', 'loss'),
    // Taken from zero, so that nothing charged is 0 and not -0.
    chargedMinor: 0 - sum('charge'),
    chargesInMinor: sum('charge_in'),
    spentMinor: 0 - sum('spent', 'returned'),
    leftMinor: left.totalMinor,
    keepsCapital,
    capitalMinor: left.capitalMinor,
    promisedMinor,
    afterMinor: (spendable(left, keepsCapital) ?? left.totalMinor) - promisedMinor,
  };
}

/**
 * What Fairfold would have said was in the fund at the end of a day, from
 * the figure before. Compared with what the accounts said, it shows money
 * one of them does not know about.
 */
export const expectedOn = (
  day: string,
  before: AccountsFigure,
  flows: Flows,
  incomes: readonly Income[],
  held: Held = nothingHeld,
): Standing =>
  standingOn(day, [before], movementsOf(flows, incomes, held), held.keepsCapital) ??
  standingOf(before, held.keepsCapital);

/** The most entries one figure can say it leaves out. */
export const MAX_LEFT_OUT = 200;

export const figureInputSchema = z
  .strictObject({
    asAt: dateSchema,
    amountMinor: amount(fundsMessages.figureAmount, 0),
    /** The accounts show the fund overspent by `amountMinor`. */
    overdrawn: z.boolean(),
    promisedMinor: amount(fundsMessages.budgetAmount, 0),
    /** How much of it is capital, for a fund that keeps some. */
    capitalMinor: amount(fundsMessages.figureAmount, 0).nullable(),
    /** Entries dated up to that day that the accounts did not have yet. */
    leftOut: z
      .array(idSchema)
      .max(MAX_LEFT_OUT, says(fundsMessages.figureLeftOut))
      .refine((ids) => new Set(ids).size === ids.length, says(fundsMessages.figureLeftOut)),
    note: paragraphs(1000),
  })
  .refine(({ overdrawn, amountMinor }) => !overdrawn || amountMinor > 0, {
    ...says(fundsMessages.figureOverdrawn),
    path: ['amountMinor'],
  });

export type FigureInput = z.infer<typeof figureInputSchema>;

export const accountsFigureSchema = z.object({
  id: idSchema,
  asAt: dateSchema,
  /** Below zero where the accounts show the fund overspent. */
  amountMinor: z.int(),
  promisedMinor: z.int(),
  /** How much of it is capital. Null where nobody has said. */
  capitalMinor: z.int().nullable(),
  /** What the entries it does not have yet come to: below zero for charges. */
  leftOutMinor: z.int(),
  leftOut: z.int(),
  /** What Fairfold worked out for that day from the figure before. Null for the first. */
  expectedMinor: z.int().nullable(),
  note: z.string(),
  /** Who added it. Null where they have left. */
  addedBy: z.string().nullable(),
  addedAt: timestampSchema,
});

export type AccountsFigureRow = z.infer<typeof accountsFigureSchema>;

/** The figures copied from the accounts for a fund, latest day first. */
export const accountsFiguresSchema = z.object({
  currency: currencySchema,
  figures: z.array(accountsFigureSchema),
  /** The fund keeps capital, so a new figure says how much of it is. */
  keepsCapital: z.boolean(),
});

export type AccountsFigures = z.infer<typeof accountsFiguresSchema>;
