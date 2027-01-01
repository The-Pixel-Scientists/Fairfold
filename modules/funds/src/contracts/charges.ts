// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Charges for looking after a fund (ADR 0133). Each organisation sets its
// own: a share of what is held, a share of the gifts, or a set sum, every
// month, quarter, half year or year. Fairfold works out what is due and
// shows how. Nothing is taken until a member has checked it.
//
// How a rule works never changes, so a charge already taken can always be
// explained. For another rate, archive the rule and add a new one.

import { idSchema } from '@pixel-scientists/domain';
import { addDays, addMonths, currencySchema, splitMinor } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { fundsMessages, says } from './messages.ts';
import {
  amount,
  choice,
  dateSchema,
  dayInRange,
  line,
  paragraphs,
  timestampSchema,
  whole,
} from './schemas.ts';

export const chargeBases = ['held', 'gifts', 'set'] as const;

export type ChargeBasis = (typeof chargeBases)[number];

export const chargeBasisLabels: Readonly<Record<ChargeBasis, string>> = {
  held: 'A share of what is in the fund, for a year',
  gifts: 'A share of the gifts that come in',
  set: 'A set sum for a year',
};

/** The figure a share of what is held is taken of. */
export const chargeMeasures = ['start', 'end', 'average'] as const;

export type ChargeMeasure = (typeof chargeMeasures)[number];

export const chargeMeasureLabels: Readonly<Record<ChargeMeasure, string>> = {
  start: 'What was in it just before the first day',
  end: 'What was in it at the end of the last day',
  average: 'Halfway between the two',
};

export const chargeEvery = ['month', 'quarter', 'half_year', 'year'] as const;

export type ChargeEvery = (typeof chargeEvery)[number];

export const chargeEveryLabels: Readonly<Record<ChargeEvery, string>> = {
  month: 'Every month',
  quarter: 'Every three months',
  half_year: 'Every six months',
  year: 'Every year',
};

const monthsIn: Readonly<Record<ChargeEvery, number>> = {
  month: 1,
  quarter: 3,
  half_year: 6,
  year: 12,
};

/** The most a share can be: 100%, in hundredths of a per cent. */
export const MAX_RATE = 10_000;

export const chargeRuleInputSchema = z
  .strictObject({
    name: line(80, fundsMessages.chargeName),
    currency: currencySchema,
    basis: choice(chargeBases, fundsMessages.chargeBasis),
    /** Hundredths of a per cent: 150 is 1.5%. */
    rate: whole(1, MAX_RATE, fundsMessages.chargeRate).nullable(),
    amountMinor: amount(fundsMessages.amount).nullable(),
    measured: choice(chargeMeasures, fundsMessages.chargeMeasured).nullable(),
    countsGiftAid: z.boolean(),
    every: choice(chargeEvery, fundsMessages.chargeEvery),
    /** Taken from the capital, in a fund that keeps some. */
    fromCapital: z.boolean(),
    toFundId: idSchema.nullable(),
  })
  .refine(({ basis, rate }) => (basis === 'set') === (rate === null), {
    ...says(fundsMessages.chargeRate),
    path: ['rate'],
  })
  .refine(({ basis, amountMinor }) => (basis === 'set') === (amountMinor !== null), {
    ...says(fundsMessages.amount),
    path: ['amountMinor'],
  })
  .refine(({ basis, measured }) => (basis === 'held') === (measured !== null), {
    ...says(fundsMessages.chargeMeasured),
    path: ['measured'],
  })
  .refine(({ basis, countsGiftAid }) => basis === 'gifts' || !countsGiftAid, {
    ...says(fundsMessages.chargeBasis),
    path: ['countsGiftAid'],
  });

export type ChargeRuleInput = z.infer<typeof chargeRuleInputSchema>;

/** The only things about a rule that change: its name, and whether it is still offered. */
export const chargeRuleChangeSchema = z.strictObject({
  name: line(80, fundsMessages.chargeName),
  archived: z.boolean(),
});

export type ChargeRuleChange = z.infer<typeof chargeRuleChangeSchema>;

const named = z.object({ id: idSchema, name: z.string() });

export const chargeRuleSchema = z.object({
  id: idSchema,
  name: z.string(),
  currency: currencySchema,
  basis: z.enum(chargeBases),
  rate: z.int().nullable(),
  amountMinor: z.int().nullable(),
  measured: z.enum(chargeMeasures).nullable(),
  countsGiftAid: z.boolean(),
  every: z.enum(chargeEvery),
  fromCapital: z.boolean(),
  toFund: named.nullable(),
  archived: z.boolean(),
  updatedAt: timestampSchema,
  /** How many open funds are charged under it now. */
  funds: z.int(),
});

export type ChargeRule = z.infer<typeof chargeRuleSchema>;

/** By name, those archived last. */
export const chargeRuleListSchema = z.object({
  rules: z.array(chargeRuleSchema),
  /** The open funds a charge can be paid to. */
  funds: z.array(
    named.extend({
      currency: currencySchema,
      /** The latest day it has a figure from its accounts for. Null for none. */
      latestFigure: dateSchema.nullable(),
    }),
  ),
  currencies: z.array(currencySchema),
});

export type ChargeRuleList = z.infer<typeof chargeRuleListSchema>;

/** Hundredths of a per cent in words: 150 is `1.5%`. */
export const rateWords = (rate: number): string =>
  `${String(Math.trunc(rate / 100))}${
    rate % 100 === 0
      ? ''
      : `.${String(rate % 100)
          .padStart(2, '0')
          .replace(/0$/, '')}`
  }%`;

/** The days one charge is for. */
export interface Stretch {
  /** Which one it is, counting from 0 at the first. */
  readonly index: number;
  readonly from: string;
  readonly to: string;
}

type Term = {
  readonly every: ChargeEvery;
  readonly startsOn: string;
  /** The last day charged for. Null while it goes on. */
  readonly endsOn: string | null;
};

/** One stretch of a charge, by its place from the first. */
export function stretchAt({ every, startsOn }: Omit<Term, 'endsOn'>, index: number): Stretch {
  const months = monthsIn[every];
  return {
    index,
    from: addMonths(startsOn, index * months),
    to: addDays(addMonths(startsOn, (index + 1) * months), -1),
  };
}

/** Every stretch that is over: its last day is before `today`, and no later than the charge's own last day. */
export function stretchesOver(term: Term, today: string): Stretch[] {
  const found: Stretch[] = [];
  for (let index = 0; ; index += 1) {
    const stretch = stretchAt(term, index);
    if (stretch.to >= today || (term.endsOn !== null && stretch.to > term.endsOn)) return found;
    found.push(stretch);
  }
}

/** What a charge is worked out from. */
export interface Measured {
  /** In the fund at the end of the day before the stretch. Null with no figure from the accounts by then. */
  readonly beforeMinor: number | null;
  /** In the fund at the end of the stretch, before any charge dated that day. */
  readonly afterMinor: number | null;
  /** Gifts in the stretch, less any given back, with the Gift Aid where the rule counts it. */
  readonly giftsMinor: number;
}

export type Working = {
  /** What the share was taken of, never below zero. Null for a set sum. */
  readonly baseMinor: number | null;
  readonly amountMinor: number;
};

/** A whole number divided, with a half rounded up. Neither is below zero. */
const divided = (top: bigint, bottom: bigint): number =>
  Number((top * 2n + bottom) / (bottom * 2n));

/**
 * What one stretch is charged. Null where the fund has no figure from its
 * accounts to work it out from. A fund with nothing in it is charged nothing.
 */
export function workedCharge(
  rule: Pick<ChargeRule, 'basis' | 'rate' | 'amountMinor' | 'measured' | 'every'>,
  { index }: Pick<Stretch, 'index'>,
  { beforeMinor, afterMinor, giftsMinor }: Measured,
): Working | null {
  const inYear = 12 / monthsIn[rule.every];
  const share = (baseMinor: number, parts: number): Working => ({
    baseMinor,
    amountMinor: divided(BigInt(baseMinor) * BigInt(rule.rate ?? 0), BigInt(MAX_RATE * parts)),
  });
  if (rule.basis === 'set') {
    // The year's parts add up to the set sum to the penny.
    const parts = splitMinor(rule.amountMinor ?? 0, Array<number>(inYear).fill(1));
    return { baseMinor: null, amountMinor: parts[index % inYear] ?? 0 };
  }
  if (rule.basis === 'gifts') return share(Math.max(0, giftsMinor), 1);
  if (
    (rule.measured !== 'end' && beforeMinor === null) ||
    (rule.measured !== 'start' && afterMinor === null)
  ) {
    return null;
  }
  const [before, after] = [beforeMinor ?? 0, afterMinor ?? 0];
  const sum =
    rule.measured === 'start' ? before * 2 : rule.measured === 'end' ? after * 2 : before + after;
  return share(divided(BigInt(Math.max(0, sum)), 2n), inYear);
}

/** Gifts given back beyond those that came in, and what the rule comes to on them. */
export interface GivenBack {
  readonly giftsMinor: number;
  readonly chargeMinor: number;
}

/**
 * Where more was given back than came in, so a share of gifts comes to
 * nothing. Whether to give back a charge already taken on those gifts is the
 * organisation's choice, so it is told and nothing is taken off. Null otherwise.
 */
export function chargeGivenBack(
  rule: Pick<ChargeRule, 'basis' | 'rate'>,
  { giftsMinor }: Pick<Measured, 'giftsMinor'>,
): GivenBack | null {
  if (rule.basis !== 'gifts' || giftsMinor >= 0) return null;
  return {
    giftsMinor: -giftsMinor,
    chargeMinor: divided(BigInt(-giftsMinor) * BigInt(rule.rate ?? 0), BigInt(MAX_RATE)),
  };
}

/** Puts a fund under a rule, from a day no later than the 28th of its month. */
export const fundChargeInputSchema = z.strictObject({
  ruleId: idSchema,
  startsOn: dayInRange.refine((day) => Number(day.slice(8)) <= 28, says(fundsMessages.chargeStart)),
});

export type FundChargeInput = z.infer<typeof fundChargeInputSchema>;

/** Ends a charge after one of its stretches, or before the first. Null lets it go on. */
export const fundChargeEndSchema = z.strictObject({ endsOn: dateSchema.nullable() });

export type FundChargeEnd = z.infer<typeof fundChargeEndSchema>;

export const fundChargeSchema = z.object({
  id: idSchema,
  rule: chargeRuleSchema.omit({ funds: true }),
  startsOn: dateSchema,
  endsOn: dateSchema.nullable(),
  /** The days a charge can be made to end after, the soonest first. */
  ends: z.array(dateSchema),
  /** The days the next one is for. Null once it has ended. */
  next: z.object({ from: dateSchema, to: dateSchema }).nullable(),
  /** When it last changed, for a save made from an older copy (ADR 0089). */
  updatedAt: timestampSchema,
});

export type FundCharge = z.infer<typeof fundChargeSchema>;

export const fundChargesSchema = z.object({
  currency: currencySchema,
  charges: z.array(fundChargeSchema),
  /** The rules it can be put under. */
  rules: z.array(chargeRuleSchema.omit({ funds: true })),
});

export type FundCharges = z.infer<typeof fundChargesSchema>;

/** A charge that is due, worked out and not taken yet. */
export const dueChargeSchema = z.object({
  fundChargeId: idSchema,
  fund: named,
  currency: currencySchema,
  rule: chargeRuleSchema.omit({ funds: true }),
  from: dateSchema,
  to: dateSchema,
  baseMinor: z.int().nullable(),
  /** Null where the fund has no figure from its accounts to work it out from. */
  workedMinor: z.int().nullable(),
  /** For a share of gifts where more went back than came in: how much more, and the charge on it. */
  givenBack: z.object({ giftsMinor: z.int(), chargeMinor: z.int() }).nullable(),
  /** The latest day the fund has a figure from its accounts for. Null for none. */
  latestFigure: dateSchema.nullable(),
  /** The same for the fund the charge is paid to. Null where it is paid to none, too. */
  latestFigurePaidTo: dateSchema.nullable(),
});

export type DueCharge = z.infer<typeof dueChargeSchema>;

/** By fund, then the oldest first. */
export const dueChargeListSchema = z.object({ today: dateSchema, due: z.array(dueChargeSchema) });

export type DueChargeList = z.infer<typeof dueChargeListSchema>;

export const dueQuerySchema = z.strictObject({ fund: idSchema.optional() });

export const MAX_CHARGES_AT_ONCE = 200;

/** Takes charges that are due. `workedMinor` is what the member saw, and a charge that has changed since is refused. */
export const takeChargesSchema = z.strictObject({
  /** The day they are taken. */
  on: dateSchema,
  charges: z
    .array(
      z.strictObject({
        fundChargeId: idSchema,
        from: dateSchema,
        workedMinor: amount(fundsMessages.figureAmount, 0),
        amountMinor: amount(fundsMessages.figureAmount, 0),
        /** Why the amount is not what the rule came to. */
        note: paragraphs(1000),
      }),
    )
    .min(1, says(fundsMessages.chargeSome))
    .max(MAX_CHARGES_AT_ONCE, says(fundsMessages.chargeLimit))
    .refine(
      (charges) =>
        new Set(charges.map(({ fundChargeId, from }) => `${fundChargeId} ${from}`)).size ===
        charges.length,
      says(fundsMessages.chargeSome),
    ),
});

export type TakeCharges = z.infer<typeof takeChargesSchema>;

export const chargesTakenSchema = dueChargeListSchema.extend({
  taken: z.int(),
  takenAt: timestampSchema,
});

export type ChargesTaken = z.infer<typeof chargesTakenSchema>;
