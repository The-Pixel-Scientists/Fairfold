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
  readonly amountMinor: number;
  readonly state: 'received' | 'given_back';
  /** How many gifts, claims or fees it adds up. */
  readonly count: number;
}

/** What the accounts said was in a fund at the end of a day. */
export interface AccountsFigure {
  readonly asAt: string;
  /** Below zero where the fund was overspent. */
  readonly amountMinor: number;
  /** Promised and not yet paid, that the accounts had already taken off. */
  readonly promisedMinor: number;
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
  /** Paid out since, less what came back. */
  spentMinor: z.int(),
  leftMinor: z.int(),
  /** Agreed and not yet paid, whenever it is due. */
  promisedMinor: z.int(),
  /** What is left once all of that is paid. Below zero when more is promised than there is. */
  afterMinor: z.int(),
});

export type Left = z.infer<typeof leftSchema>;

type Counted = Pick<Income, 'kind' | 'amountMinor' | 'state'>;

const net = (incomes: readonly Counted[]): number =>
  incomes.reduce(
    (sum, { state, amountMinor }) => sum + (state === 'received' ? amountMinor : -amountMinor),
    0,
  );

/** Received less given back, before any fee. A fee is no income, so none is counted here. */
export const receivedIn = (incomes: readonly Counted[]): number =>
  net(incomes.filter(({ kind }) => kind !== 'fee'));

/** Fees charged, less those returned. */
const feesIn = (incomes: readonly Counted[]): number =>
  net(incomes.filter(({ kind }) => kind === 'fee'));

/**
 * What reached the bank after one day and, where it is given, by the end of
 * another, less what left it and the fees kept. What has yet to reach the
 * bank is in no figure from the accounts, so it comes after any day.
 */
export const bankedIn = (incomes: readonly Income[], after: string, by?: string): number => {
  const since = incomes.filter(({ bankedOn }) =>
    bankedOn === null ? by === undefined : bankedOn > after && (by === undefined || bankedOn <= by),
  );
  return receivedIn(since) - feesIn(since);
};

const spentIn = (flows: readonly Pick<FundFlow, 'amountMinor' | 'state'>[]): number =>
  flows.reduce(
    (sum, { state, amountMinor }) =>
      state === 'spent' ? sum + amountMinor : state === 'returned' ? sum - amountMinor : sum,
    0,
  );

/** What is left in a fund. Null with no figure from the accounts to start from. */
export function leftOf(
  figure: AccountsFigure | null,
  flows: readonly Pick<FundFlow, 'amountMinor' | 'state' | 'on'>[],
  incomes: readonly Income[],
): Left | null {
  if (figure === null) return null;
  const { asAt } = figure;
  const startMinor = figure.amountMinor + figure.promisedMinor;
  const receivedMinor = bankedIn(incomes, asAt);
  const spentMinor = spentIn(flows.filter(({ on }) => on !== null && on > asAt));
  const promisedMinor = flows
    .filter(({ state }) => state === 'promised')
    .reduce((sum, flow) => sum + flow.amountMinor, 0);
  const leftMinor = startMinor + receivedMinor - spentMinor;
  return {
    asAt,
    startMinor,
    receivedMinor,
    spentMinor,
    leftMinor,
    promisedMinor,
    afterMinor: leftMinor - promisedMinor,
  };
}

/**
 * What Fairfold would have said was in the fund at the end of a day, from
 * the figure before. Compared with what the accounts said, it shows money
 * one of them does not know about.
 */
export function expectedOn(
  day: string,
  before: AccountsFigure,
  flows: readonly Pick<FundFlow, 'amountMinor' | 'state' | 'on'>[],
  incomes: readonly Income[],
): number {
  const between = ({ on }: { readonly on: string | null }) =>
    on !== null && on > before.asAt && on <= day;
  return (
    before.amountMinor +
    before.promisedMinor +
    bankedIn(incomes, before.asAt, day) -
    spentIn(flows.filter(between))
  );
}

export const figureInputSchema = z
  .strictObject({
    asAt: dateSchema,
    amountMinor: amount(fundsMessages.figureAmount, 0),
    /** The accounts show the fund overspent by `amountMinor`. */
    overdrawn: z.boolean(),
    promisedMinor: amount(fundsMessages.budgetAmount, 0),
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
});

export type AccountsFigures = z.infer<typeof accountsFiguresSchema>;
