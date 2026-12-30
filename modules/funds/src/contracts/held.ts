// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money held in a fund, and how much of it is capital (ADR 0133). Everything
// that moves a fund is one kind of movement on a day: gifts, payments,
// charges, and what its investments did. What was in it at the end of a day
// is the latest figure from the accounts up to that day, and every movement
// since. Nothing worked out here is stored, and the accounts stay the book
// of record (ADR 0102).

import { idSchema } from '@pixel-scientists/domain';
import { addDays, currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { fundsMessages, says } from './messages.ts';
import { amount, choice, dateSchema, dayInRange, paragraphs, timestampSchema } from './schemas.ts';

/** What a member can record on a fund, that no gift or award tells Fairfold of. */
export const entryKinds = ['charge', 'income', 'gain', 'loss', 'release', 'keep'] as const;

export type EntryKind = (typeof entryKinds)[number];

export const entryKindLabels: Readonly<Record<EntryKind, string>> = {
  charge: 'Charge',
  income: 'Investment income',
  gain: 'Investments gained value',
  loss: 'Investments lost value',
  release: 'Capital released to spend',
  keep: 'Added to capital',
};

/** A sum that moved in a fund on a day. The amount has no sign: the kind says which way it went. */
export interface Entry {
  readonly id: string;
  readonly kind: EntryKind;
  readonly on: string;
  readonly amountMinor: number;
  /** It is the capital it goes into or out of. */
  readonly onCapital: boolean;
}

/** How a fund treats its capital. */
export interface CapitalRules {
  readonly keepsCapital: boolean;
  /** Gifts and Gift Aid add to the capital, since the last day that changed. */
  readonly giftsToCapital: boolean;
  /** The days it changed, the earliest first: each is the first day of the opposite answer. */
  readonly giftsToCapitalChangedOn: readonly string[];
}

/** Whether gifts that reached the bank on a day add to the capital. */
export const giftsToCapitalOn = (
  { giftsToCapital, giftsToCapitalChangedOn }: Omit<CapitalRules, 'keepsCapital'>,
  day: string,
): boolean =>
  giftsToCapitalChangedOn.filter((changed) => changed > day).length % 2 === 0
    ? giftsToCapital
    : !giftsToCapital;

/** The days the answer changed, once the last of them is put right. A fund that never changed it keeps none. */
export const giftsMovedTo = (
  { giftsToCapital, giftsToCapitalChangedOn }: Omit<CapitalRules, 'keepsCapital'>,
  from: string,
): string[] =>
  giftsToCapitalChangedOn.length === 0
    ? []
    : giftsChangedFrom(
        {
          giftsToCapital: !giftsToCapital,
          giftsToCapitalChangedOn: giftsToCapitalChangedOn.slice(0, -1),
        },
        giftsToCapital,
        from,
      );

/**
 * The days the answer changed, once it is `next` from the day `from`. Gifts
 * before that day keep the answer they had, and any change after it is
 * replaced. With no day, `next` covers every gift the fund has had.
 */
export function giftsChangedFrom(
  now: Omit<CapitalRules, 'keepsCapital'>,
  next: boolean,
  from: string | null,
): string[] {
  if (from === null) return [];
  const earlier = now.giftsToCapitalChangedOn.filter((changed) => changed < from);
  return giftsToCapitalOn(now, addDays(from, -1)) === next ? earlier : [...earlier, from];
}

export const movementKinds = [
  'gift',
  'gift_back',
  'gift_aid',
  'gift_aid_back',
  'fee',
  'fee_back',
  'income',
  'gain',
  'loss',
  'charge',
  'charge_in',
  'spent',
  'returned',
  'release',
  'keep',
] as const;

export type MovementKind = (typeof movementKinds)[number];

/** What a day's money did to a fund: above zero in, below zero out. */
export interface Movement {
  readonly kind: MovementKind;
  readonly on: string;
  readonly totalMinor: number;
  /** The part of it that changed the capital. A release takes from it and leaves the total alone. */
  readonly capitalMinor: number;
}

/** What an entry does to the fund it is on. */
export function entryMovement(entry: Entry): Movement {
  const { kind, on, amountMinor, onCapital } = entry;
  const way = kind === 'income' || kind === 'gain' ? 1 : -1;
  if (kind === 'release' || kind === 'keep') {
    return {
      kind,
      on,
      totalMinor: 0,
      capitalMinor: kind === 'keep' ? amountMinor : 0 - amountMinor,
    };
  }
  const totalMinor = amountMinor === 0 ? 0 : way * amountMinor;
  return { kind, on, totalMinor, capitalMinor: onCapital ? totalMinor : 0 };
}

/** A charge on another fund, paid to this one. It is money this fund may spend. */
export const chargeIn = (charge: Pick<Entry, 'on' | 'amountMinor'>): Movement => ({
  kind: 'charge_in',
  on: charge.on,
  totalMinor: charge.amountMinor,
  capitalMinor: 0,
});

/** For money that has yet to reach the bank: after any day, so in no balance and on no statement. */
const NOT_YET = '9999-12-31';

/**
 * Gifts and Gift Aid, which go to the capital in a fund set up so, and what
 * a payment service kept, which comes off what may be spent. Each counts
 * from the day it reached the bank or left it, as the accounts have it.
 */
export function incomeMovement(
  income: {
    readonly kind: 'gift' | 'gift_aid' | 'fee';
    readonly bankedOn: string | null;
    readonly giftBankedOn: string | null;
    readonly amountMinor: number;
    readonly state: 'received' | 'given_back';
  },
  rules: CapitalRules,
): Movement {
  const back = income.state === 'given_back';
  const isFee = income.kind === 'fee';
  const totalMinor = back === isFee ? income.amountMinor : -income.amountMinor;
  return {
    kind: back ? `${income.kind}_back` : income.kind,
    on: income.bankedOn ?? NOT_YET,
    totalMinor,
    capitalMinor:
      !isFee && rules.keepsCapital && giftsToCapitalOn(rules, income.giftBankedOn ?? NOT_YET)
        ? totalMinor
        : 0,
  };
}

/** Money paid out on an award or project, or paid back. A promise has not moved yet. */
export function flowMovement(flow: {
  readonly on: string | null;
  readonly amountMinor: number;
  readonly state: 'spent' | 'promised' | 'returned';
}): Movement[] {
  if (flow.on === null || flow.state === 'promised') return [];
  const totalMinor = flow.state === 'spent' ? -flow.amountMinor : flow.amountMinor;
  return [{ kind: flow.state, on: flow.on, totalMinor, capitalMinor: 0 }];
}

/** What the accounts said was in a fund at the end of a day. */
export interface AccountsFigure {
  readonly asAt: string;
  /** Below zero where the fund was overspent. */
  readonly amountMinor: number;
  /** Promised and not yet paid, that the accounts had already taken off. */
  readonly promisedMinor: number;
  /** How much of it is capital. Null where nobody has said. */
  readonly capitalMinor: number | null;
  /** Entries dated up to that day that the accounts did not have yet. */
  readonly leftOut: readonly Pick<Movement, 'totalMinor' | 'capitalMinor'>[];
}

/** What was in a fund at the end of a day. */
export interface Standing {
  readonly totalMinor: number;
  /** Null where the fund keeps none, or nobody has said how much of its figure is capital. */
  readonly capitalMinor: number | null;
}

const total = (moved: readonly Pick<Movement, 'totalMinor'>[]) =>
  moved.reduce((sum, { totalMinor }) => sum + totalMinor, 0);

const capital = (moved: readonly Pick<Movement, 'capitalMinor'>[]) =>
  moved.reduce((sum, { capitalMinor }) => sum + capitalMinor, 0);

/** What a figure says was in the fund that day, with what the accounts had taken off early put back and what they had missed counted. */
export const standingOf = (figure: AccountsFigure, keepsCapital: boolean): Standing => ({
  totalMinor: figure.amountMinor + figure.promisedMinor + total(figure.leftOut),
  capitalMinor:
    keepsCapital && figure.capitalMinor !== null
      ? figure.capitalMinor + capital(figure.leftOut)
      : null,
});

export const plus = (standing: Standing, moved: readonly Movement[]): Standing => ({
  totalMinor: standing.totalMinor + total(moved),
  capitalMinor: standing.capitalMinor === null ? null : standing.capitalMinor + capital(moved),
});

/**
 * What was in the fund at the end of a day: the latest of `figures` up to
 * then, and what moved after it. Null with no figure to start from.
 */
export function standingOn(
  day: string,
  figures: readonly AccountsFigure[],
  movements: readonly Movement[],
  keepsCapital: boolean,
): Standing | null {
  const figure = figures.reduce<AccountsFigure | null>(
    (latest, one) =>
      one.asAt <= day && (latest === null || one.asAt > latest.asAt) ? one : latest,
    null,
  );
  if (figure === null) return null;
  return plus(
    standingOf(figure, keepsCapital),
    movements.filter(({ on }) => on > figure.asAt && on <= day),
  );
}

/**
 * What may be spent: all of it, less the capital, and never more than all of
 * it. Null where the fund keeps capital and nobody has said how much.
 */
export const spendable = (
  { totalMinor, capitalMinor }: Standing,
  keepsCapital: boolean,
): number | null =>
  !keepsCapital
    ? totalMinor
    : capitalMinor === null
      ? null
      : totalMinor - Math.max(0, capitalMinor);

/**
 * The most that can be released from the capital on a day, or added to it from
 * what could be spent: the least there was from that day to the next figure,
 * which has whatever moved before it. Null where that is not known.
 */
export function mostToMove(
  kind: 'release' | 'keep',
  on: string,
  figures: readonly AccountsFigure[],
  movements: readonly Movement[],
): number | null {
  // A figure for the day itself already has the move in it.
  const earlier = figures.filter(({ asAt }) => asAt < on);
  const next = figures
    .map(({ asAt }) => asAt)
    .filter((asAt) => asAt >= on)
    .toSorted()[0];
  const days = movements
    .map((movement) => movement.on)
    .filter((day) => day > on && (next === undefined || day < next));
  const most = [on, ...days].map((day) => {
    const standing = standingOn(day, earlier, movements, true);
    if (standing === null || standing.capitalMinor === null) return null;
    return kind === 'release' ? standing.capitalMinor : standing.totalMinor - standing.capitalMinor;
  });
  return most.reduce<number | null>(
    (least, one) => (least === null || one === null ? null : Math.min(least, one)),
    Infinity,
  );
}

export const entryInputSchema = z
  .strictObject({
    kind: choice(entryKinds, fundsMessages.entryKind),
    on: dayInRange,
    amountMinor: amount(fundsMessages.amount),
    /** It goes into or out of the capital, in a fund that keeps some. */
    onCapital: z.boolean(),
    /** For a charge: the fund it is paid to. */
    toFundId: idSchema.nullable(),
    note: paragraphs(1000),
  })
  .refine(({ kind, toFundId }) => kind === 'charge' || toFundId === null, {
    ...says(fundsMessages.entryToFund),
    path: ['toFundId'],
  })
  .refine(({ kind, onCapital }) => !(onCapital && (kind === 'release' || kind === 'keep')), {
    ...says(fundsMessages.entryKind),
    path: ['onCapital'],
  })
  .refine(({ kind, note }) => kind !== 'charge' || note !== '', {
    ...says(fundsMessages.entryNote),
    path: ['note'],
  });

export type EntryInput = z.infer<typeof entryInputSchema>;

const named = z.object({ id: idSchema, name: z.string() });

/** An entry on a fund, or a charge on another fund that was paid to this one. */
export const entrySchema = z.object({
  id: idSchema,
  kind: z.enum([...entryKinds, 'charge_in']),
  on: dateSchema,
  amountMinor: z.int(),
  onCapital: z.boolean(),
  note: z.string(),
  /** The rule a charge was taken under, and the days it is for. Null for any other entry. */
  charge: z
    .object({
      name: z.string(),
      from: dateSchema,
      to: dateSchema,
      /** What it was worked out on: what was held or came in. Null for a set sum. */
      baseMinor: z.int().nullable(),
      /** What the rule came to. The amount differs where a member changed it, and the note says why. */
      workedMinor: z.int(),
    })
    .nullable(),
  /** The fund a charge was paid to, or the one it was taken from. */
  otherFund: named.nullable(),
  /** The accounts did not have it yet when their latest figure was copied. */
  leftOut: z.boolean(),
  /** Who added it. Null where they have left. */
  addedBy: z.string().nullable(),
  addedAt: timestampSchema,
});

export type EntryRow = z.infer<typeof entrySchema>;

/** What was recorded on a fund, latest day first. */
export const entryListSchema = z.object({
  currency: currencySchema,
  entries: z.array(entrySchema),
});

export type EntryList = z.infer<typeof entryListSchema>;
