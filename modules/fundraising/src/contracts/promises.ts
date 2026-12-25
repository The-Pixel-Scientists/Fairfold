// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gifts promised: a regular gift, which is the same amount again and again,
// or a pledge, which is a total by set days. Fairfold takes no payment
// (ADR 0041). It works out what should have come in by now, sets it
// against the gifts recorded, and says what is missing.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema, formatMoney, type Money } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { keyedSchema, namedSchema, staffSchema, sumSchema, supporterNameSchema } from './gifts.ts';
import { fundraisingMessages, says } from './messages.ts';
import {
  amount,
  choice,
  dateSchema,
  day,
  inOrder,
  keyOf,
  line,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
} from './schemas.ts';
import { daysAfter, monthsAfter } from './years.ts';

export const PROMISES_PAGE_SIZE = 25;
export const MAX_PLEDGE_DATES = 60;

export const promiseKinds = ['regular', 'pledge'] as const;

export type PromiseKind = (typeof promiseKinds)[number];

export const promiseKindLabels: Readonly<Record<PromiseKind, string>> = {
  regular: 'Regular gift',
  pledge: 'Pledge',
};

export const frequencies = ['weekly', 'monthly', 'quarterly', 'yearly'] as const;

export type Frequency = (typeof frequencies)[number];

export const frequencyLabels: Readonly<Record<Frequency, string>> = {
  weekly: 'Every week',
  monthly: 'Every month',
  quarterly: 'Every three months',
  yearly: 'Every year',
};

/** What to call a promise, such as "£20 every month" or "Pledge of £5,000". */
export const promiseName = ({
  frequency,
  ...money
}: Money & { readonly frequency: Frequency | null }): string =>
  frequency === null
    ? `Pledge of ${formatMoney(money)}`
    : `${formatMoney(money)} ${frequencyLabels[frequency].toLowerCase()}`;

/** Payments in a year, to compare regular gifts with each other. */
export const paymentsInYear: Readonly<Record<Frequency, number>> = {
  weekly: 52,
  monthly: 12,
  quarterly: 4,
  yearly: 1,
};

export const promiseDateSchema = z.strictObject({
  dueOn: day(fundraisingMessages.dueOn),
  amountMinor: amount(fundraisingMessages.amount),
});

export type PromiseDate = z.infer<typeof promiseDateSchema>;

const promise = {
  donorId: idSchema,
  /** Each payment of a regular gift, and the whole of a pledge. */
  amountMinor: amount(fundraisingMessages.amount),
  currency: currencySchema,
  frequency: choice(frequencies, fundraisingMessages.frequency).nullable(),
  methodKey: keyOf(fundraisingMessages.method),
  startsOn: day(fundraisingMessages.startsOn),
  endsOn: day(fundraisingMessages.endsOn).nullable(),
  /** The days a pledge is due. A regular gift has none. */
  dates: z.array(promiseDateSchema).max(MAX_PLEDGE_DATES, says(fundraisingMessages.pledgeDates)),
  campaignId: idSchema.nullable(),
  fundId: idSchema.nullable(),
  askId: idSchema.nullable(),
  note: paragraphs(2000),
};

export const promiseInputSchema = z
  .strictObject({ kind: choice(promiseKinds, fundraisingMessages.promiseKind), ...promise })
  .refine(({ kind, frequency }) => (kind === 'regular') === (frequency !== null), {
    ...says(fundraisingMessages.frequency),
    path: ['frequency'],
  })
  .refine(({ startsOn, endsOn }) => inOrder(startsOn, endsOn), {
    ...says(fundraisingMessages.endsOn),
    path: ['endsOn'],
  })
  .refine(
    ({ kind, dates, amountMinor }) =>
      kind === 'regular'
        ? dates.length === 0
        : dates.length > 0 &&
          new Set(dates.map(({ dueOn }) => dueOn)).size === dates.length &&
          dates.reduce((sum, date) => sum + date.amountMinor, 0) === amountMinor,
    { ...says(fundraisingMessages.pledgeDates), path: ['dates'] },
  );

export type PromiseInput = z.infer<typeof promiseInputSchema>;

export const stopPromiseSchema = z.strictObject({
  stoppedOn: day(fundraisingMessages.stoppedOn),
  reason: line(200, fundraisingMessages.stopReason),
});

export type StopPromise = z.infer<typeof stopPromiseSchema>;

export const promiseStates = ['missed', 'on_track', 'finished', 'stopped'] as const;

export type PromiseState = (typeof promiseStates)[number];

export const promiseStateLabels: Readonly<Record<PromiseState, string>> = {
  missed: 'Payment missed',
  on_track: 'On track',
  finished: 'Finished',
  stopped: 'Stopped',
};

export const promiseRowSchema = z.object({
  id: idSchema,
  kind: z.enum(promiseKinds),
  donor: supporterNameSchema,
  amountMinor: z.int(),
  currency: currencySchema,
  frequency: z.enum(frequencies).nullable(),
  method: keyedSchema,
  startsOn: dateSchema,
  endsOn: dateSchema.nullable(),
  campaign: namedSchema.nullable(),
  state: z.enum(promiseStates),
  receivedMinor: z.int(),
  /** Due by now, less what has come in. */
  missedMinor: z.int(),
  next: promiseDateSchema.nullable(),
});

export type PromiseRow = z.infer<typeof promiseRowSchema>;

export const dueDateSchema = z.object({
  dueOn: dateSchema,
  amountMinor: z.int(),
  /** Counting what has come in against the earliest day first. */
  state: z.enum(['paid', 'part', 'missed', 'coming']),
});

export type DueDate = z.infer<typeof dueDateSchema>;

export const promiseSchema = promiseRowSchema.extend({
  fund: namedSchema.nullable(),
  ask: namedSchema.nullable(),
  note: z.string(),
  stoppedOn: dateSchema.nullable(),
  stopReason: z.string(),
  /** The last 12 days it was due and the next 6. */
  dates: z.array(dueDateSchema),
  /** The days a pledge was made with, to change them. */
  planned: z.array(promiseDateSchema),
  gifts: z.int(),
  waivedMinor: z.int(),
  recordedBy: staffSchema,
  recordedAt: timestampSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type PromiseRecord = z.infer<typeof promiseSchema>;

export const promiseShows = ['live', 'missed', 'due', 'ended', 'all'] as const;

export type PromiseShow = (typeof promiseShows)[number];

export const promiseShowLabels: Readonly<Record<PromiseShow, string>> = {
  live: 'Still going',
  missed: 'A payment is missing',
  due: 'Due soon',
  ended: 'Finished or stopped',
  all: 'Everything promised',
};

export const promiseQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(promiseShows).default('live'),
  kind: z.enum(['', ...promiseKinds]).default(''),
  donor: idSchema.optional(),
  campaign: idSchema.optional(),
  page: pageSchema,
});

export type PromiseQuery = z.input<typeof promiseQuerySchema>;

/** The same with every default filled in. */
export type PromiseFilter = z.output<typeof promiseQuerySchema>;

export const promiseListSchema = z.object({
  promises: z.array(promiseRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  /** What the regular gifts found come to in a year. */
  yearly: z.array(sumSchema),
  missed: z.array(sumSchema),
});

export type PromiseList = z.infer<typeof promiseListSchema>;

/** What a promise is worked out from. */
export interface PromiseFacts {
  readonly kind: PromiseKind;
  readonly amountMinor: number;
  readonly frequency: Frequency | null;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly stoppedOn: string | null;
  readonly planned: readonly PromiseDate[];
  readonly receivedMinor: number;
  /** What was missed and is no longer waited for. */
  readonly waivedMinor: number;
}

/** The day of a regular gift's payment number `index`, from 0. */
function paymentDay(startsOn: string, frequency: Frequency, index: number): string {
  if (frequency === 'weekly') return daysAfter(startsOn, index * 7);
  const months = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12;
  return monthsAfter(startsOn, index * months);
}

/** Every day it is due up to `until`, and the `ahead` after that, earliest first. */
export function dueDays(facts: PromiseFacts, until: string, ahead = 0): PromiseDate[] {
  const last = [facts.endsOn, facts.stoppedOn].filter((on) => on !== null).toSorted()[0];
  const days: PromiseDate[] = [];
  let after = 0;
  const take = (dueOn: string, amountMinor: number): boolean => {
    // Nothing is due from the day it stopped, or after its last day.
    if (last !== undefined && (dueOn > last || dueOn === facts.stoppedOn)) return false;
    if (dueOn > until && (after += 1) > ahead) return false;
    days.push({ dueOn, amountMinor });
    return true;
  };
  if (facts.frequency === null) {
    for (const date of facts.planned.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn))) {
      if (!take(date.dueOn, date.amountMinor)) break;
    }
    return days;
  }
  for (let index = 0; ; index += 1) {
    if (!take(paymentDay(facts.startsOn, facts.frequency, index), facts.amountMinor)) return days;
  }
}

export interface PromiseStanding {
  readonly state: PromiseState;
  readonly missedMinor: number;
  readonly next: PromiseDate | null;
}

/**
 * Where a promise stands on `today`. A payment counts as missed once it is
 * more than `lateDays` past its day, because a bank takes a few days and a
 * person takes a few more to record it.
 */
export function promiseStanding(
  facts: PromiseFacts,
  today: string,
  lateDays: number,
): PromiseStanding {
  const due = dueDays(facts, daysAfter(today, -lateDays - 1));
  const dueMinor = due.reduce((sum, date) => sum + date.amountMinor, 0);
  const missedMinor =
    facts.stoppedOn === null ? Math.max(0, dueMinor - facts.receivedMinor - facts.waivedMinor) : 0;
  // What has come in counts against the earliest day first.
  let left = facts.receivedMinor + facts.waivedMinor;
  const lateFrom = daysAfter(today, -lateDays);
  const next =
    dueDays(facts, today, MAX_PLEDGE_DATES).find(({ dueOn, amountMinor }) => {
      left -= amountMinor;
      return left < 0 && dueOn >= lateFrom;
    }) ?? null;
  const state: PromiseState =
    facts.stoppedOn !== null
      ? 'stopped'
      : missedMinor > 0
        ? 'missed'
        : next === null
          ? 'finished'
          : 'on_track';
  return { state, missedMinor, next: facts.stoppedOn === null ? next : null };
}

/** The last `back` days it was due and the next `ahead`, each with what came in for it. */
export function dueDates(
  facts: PromiseFacts,
  today: string,
  lateDays: number,
  back = 12,
  ahead = 6,
): DueDate[] {
  let left = facts.receivedMinor + facts.waivedMinor;
  const lateFrom = daysAfter(today, -lateDays);
  const all = dueDays(facts, today, ahead).map(({ dueOn, amountMinor }): DueDate => {
    const paid = Math.min(Math.max(left, 0), amountMinor);
    left -= amountMinor;
    const late = dueOn < lateFrom;
    return {
      dueOn,
      amountMinor,
      state: paid === amountMinor ? 'paid' : paid > 0 ? 'part' : late ? 'missed' : 'coming',
    };
  });
  const coming = all.filter(({ dueOn }) => dueOn > today).length;
  return all.slice(Math.max(0, all.length - coming - back));
}
