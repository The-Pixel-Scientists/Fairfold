// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A donor's statement (ADR 0133): what was in their fund at the start, every
// kind of money in and out, what was awarded from it, and what is in it at
// the end. It is worked out when someone opens it and kept nowhere.
//
// It always adds up: what was in it, and each line, come to what is in it
// now. Where a figure from the accounts within the days differs from what
// Fairfold had made it, the difference is a line of its own, never hidden.
//
// It is made to be given to the donor, so it names no other giver, no
// applicant who was turned down, and nobody who was given a grant as a
// person.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import {
  movementKinds,
  plus,
  standingOf,
  standingOn,
  type AccountsFigure,
  type Movement,
  type Standing,
} from './held.ts';
import { fundsMessages, says } from './messages.ts';
import { dateSchema } from './schemas.ts';

export const statementLineKinds = [...movementKinds, 'difference'] as const;

export type StatementLineKind = (typeof statementLineKinds)[number];

/** Each line, in the words a donor reads, in the order it is shown. */
export const statementLineLabels: Readonly<Record<StatementLineKind, string>> = {
  gift: 'Gifts',
  gift_aid: 'Gift Aid',
  gift_back: 'Gifts given back',
  gift_aid_back: 'Gift Aid given back',
  fee: 'Fees taken by payment services',
  fee_back: 'Payment fees given back',
  income: 'Income from investments',
  gain: 'Investments gained value',
  loss: 'Investments lost value',
  charge_in: 'Charges paid in from other funds',
  returned: 'Paid back by those it was awarded to',
  spent: 'Paid out in grants and projects',
  charge: 'Charges for looking after the fund',
  release: 'Released from the capital to spend',
  keep: 'Added to the capital',
  difference: 'Other changes in the accounts',
};

const order = Object.keys(statementLineLabels) as StatementLineKind[];

export interface StatementSums {
  readonly opening: Standing;
  readonly lines: readonly {
    readonly kind: StatementLineKind;
    readonly totalMinor: number;
    readonly capitalMinor: number | null;
  }[];
  readonly closing: Standing;
  /** Each day the accounts said something other than Fairfold had made it. */
  readonly differences: readonly { readonly on: string; readonly totalMinor: number }[];
}

/** The first day a statement can start: the day after the earliest figure. */
export const startsAfter = (figures: readonly AccountsFigure[]): string | null =>
  figures.reduce<string | null>(
    (first, { asAt }) => (first === null || asAt < first ? asAt : first),
    null,
  );

/**
 * The sums of a statement over the days from the one after `before` to
 * `to`. Null with no figure from the accounts to start from. Capital is told
 * only where it is known at both ends and at every figure between.
 */
export function statementSums(
  { before, to }: { readonly before: string; readonly to: string },
  figures: readonly AccountsFigure[],
  movements: readonly Movement[],
  keepsCapital: boolean,
): StatementSums | null {
  const opening = standingOn(before, figures, movements, keepsCapital);
  const closing = standingOn(to, figures, movements, keepsCapital);
  if (opening === null || closing === null) return null;
  const within = figures
    .filter(({ asAt }) => asAt > before && asAt <= to)
    .toSorted((a, b) => a.asAt.localeCompare(b.asAt));
  const gaps = within.map((figure) => {
    const earlier = figures.filter(({ asAt }) => asAt < figure.asAt);
    const expected = standingOn(figure.asAt, earlier, movements, keepsCapital) ?? opening;
    const said = standingOf(figure, keepsCapital);
    return {
      on: figure.asAt,
      totalMinor: said.totalMinor - expected.totalMinor,
      capitalMinor:
        said.capitalMinor === null || expected.capitalMinor === null
          ? null
          : said.capitalMinor - expected.capitalMinor,
    };
  });
  const known =
    opening.capitalMinor !== null &&
    closing.capitalMinor !== null &&
    gaps.every(({ capitalMinor }) => capitalMinor !== null);
  const moved = movements.filter(({ on }) => on > before && on <= to);
  const sums = [
    ...moved.map(({ kind, totalMinor, capitalMinor }) => ({ kind, totalMinor, capitalMinor })),
    ...gaps.map(({ totalMinor, capitalMinor }) => ({
      kind: 'difference' as const,
      totalMinor,
      capitalMinor: capitalMinor ?? 0,
    })),
  ];
  const nothing: Standing = { totalMinor: 0, capitalMinor: 0 };
  return {
    opening: known ? opening : { ...opening, capitalMinor: null },
    closing: known ? closing : { ...closing, capitalMinor: null },
    lines: order.flatMap((kind) => {
      const some = sums.filter((sum) => sum.kind === kind);
      const { totalMinor, capitalMinor } = plus(
        nothing,
        some.map((sum) => ({ ...sum, kind: 'gift', on: '' })),
      );
      // A move between the capital and the rest shows only where the two are told apart.
      const shown = totalMinor !== 0 || (known && capitalMinor !== 0);
      return shown ? [{ kind, totalMinor, capitalMinor: known ? capitalMinor : null }] : [];
    }),
    differences: gaps.flatMap(({ on, totalMinor }) =>
      totalMinor === 0 ? [] : [{ on, totalMinor }],
    ),
  };
}

export const statementQuerySchema = z
  .strictObject({ from: dateSchema, to: dateSchema })
  .refine(({ from, to }) => to >= from, { ...says(fundsMessages.statementTo), path: ['to'] });

export type StatementQuery = z.infer<typeof statementQuerySchema>;

const standingSchema = z.object({ totalMinor: z.int(), capitalMinor: z.int().nullable() });

export const statementSchema = z.object({
  fund: z.object({
    id: idSchema,
    name: z.string(),
    /** What the donor asked for. */
    restriction: z.string(),
    /** The donor's name. Null where the fund has none. */
    donor: z.string().nullable(),
    keepsCapital: z.boolean(),
  }),
  currency: currencySchema,
  from: dateSchema,
  to: dateSchema,
  opening: standingSchema,
  lines: z.array(
    z.object({
      kind: z.enum(statementLineKinds),
      totalMinor: z.int(),
      capitalMinor: z.int().nullable(),
    }),
  ),
  closing: standingSchema,
  differences: z.array(z.object({ on: dateSchema, totalMinor: z.int() })),
  /** The charges taken in these days, the first first. */
  charges: z.array(
    z.object({
      on: dateSchema,
      name: z.string(),
      /** The days it was for. Null for one taken by hand. */
      from: dateSchema.nullable(),
      to: dateSchema.nullable(),
      amountMinor: z.int(),
    }),
  ),
  /** What the fund awarded, paid or still had to pay in these days, largest first. */
  awards: z.array(
    z.object({
      id: idSchema,
      /** Who it was awarded to. Null for a person, who is not named to a donor. */
      name: z.string().nullable(),
      programme: z.string().nullable(),
      awardedOn: dateSchema.nullable(),
      /** This fund's part of the award as it stands. */
      awardMinor: z.int(),
      /** Paid from this fund in these days, less what came back. */
      paidMinor: z.int(),
      /** Still to pay from this fund at the end of them. */
      toPayMinor: z.int(),
    }),
  ),
  /** Awarded from this fund and not yet paid, at the end of these days. */
  promisedMinor: z.int(),
  /** What may be spent, less what is promised. Null where nobody has said how much is capital. */
  freeMinor: z.int().nullable(),
});

export type Statement = z.infer<typeof statementSchema>;
