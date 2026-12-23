// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What needs doing, and how bids have gone over time. Money is added up in
// the workspace's own currency; bids in another are counted and said so,
// never converted. A win rate is bids won out of those won or lost: one
// that was dropped, or is still with the funder, is in neither.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { finderMessages, says } from './messages.ts';
import { choice, currencySchema, dateSchema, minorSchema } from './schemas.ts';
import { stageLabelSchema } from './setup.ts';

const count = z.int().min(0);

/** What a member may need to do, the most pressing kind first. */
export const todoKinds = [
  'sign_off',
  'bid_late',
  'report_late',
  'bid_due',
  'report_due',
  'answer_overdue',
  'fund_closing',
  'answer_review',
] as const;
export type TodoKind = (typeof todoKinds)[number];

export const todoItemSchema = z.strictObject({
  kind: z.enum(todoKinds),
  /** The bid, the fund or the kept answer it is about. */
  id: idSchema,
  name: z.string(),
  /** Whose fund or bid it is; null for a kept answer. */
  funder: z.string().nullable(),
  on: dateSchema.nullable(),
});
export type TodoItem = z.infer<typeof todoItemSchema>;
export const MAX_TODO = 50;

export const finderTodoSchema = z.strictObject({
  /** The first `MAX_TODO`, most pressing first. */
  items: z.array(todoItemSchema),
  /** How many of each kind there are, listed or not. */
  counts: z.strictObject(
    Object.fromEntries(todoKinds.map((kind) => [kind, count])) as Record<TodoKind, typeof count>,
  ),
});
export type FinderTodo = z.infer<typeof finderTodoSchema>;

const tallySchema = z.strictObject({
  sent: count,
  won: count,
  lost: count,
  /** Won out of won and lost, out of 100; null where neither has happened. */
  winRate: z.int().min(0).max(100).nullable(),
  askedMinor: minorSchema,
  wonMinor: minorSchema,
});
export type Tally = z.infer<typeof tallySchema>;

export const overviewSchema = z.strictObject({
  /** False until somebody writes the usual stages, questions and lists. */
  setUp: z.boolean(),
  currency: currencySchema,
  todo: finderTodoSchema,
  stages: z.array(
    z.strictObject({ stage: stageLabelSchema, bids: count, askedMinor: minorSchema }),
  ),
  /** This financial year so far, and the whole of the last. */
  thisYear: z.strictObject({ name: z.string(), ...tallySchema.shape }),
  lastYear: z.strictObject({ name: z.string(), ...tallySchema.shape }),
  /** What bids with a funder now would bring if every one were won. */
  waitingMinor: minorSchema,
  waiting: count,
});
export type Overview = z.infer<typeof overviewSchema>;

export const figureSplits = ['funder', 'reason', 'owner'] as const;
export type FigureSplit = (typeof figureSplits)[number];

export const figuresQuerySchema = z
  .strictObject({
    /** The calendar years the first and last financial years start in. */
    from: z.coerce.number().int().min(2000).max(2100).optional(),
    to: z.coerce.number().int().min(2000).max(2100).optional(),
    by: choice(figureSplits, finderMessages.choice).optional(),
  })
  .refine(({ from, to }) => from === undefined || to === undefined || from <= to, {
    ...says(finderMessages.years),
    path: ['to'],
  });
export type FiguresQuery = z.infer<typeof figuresQuerySchema>;

export const figuresSchema = z.strictObject({
  currency: currencySchema,
  from: z.int(),
  to: z.int(),
  /** Every financial year there is a bid in, to choose from. */
  years: z.array(z.strictObject({ year: z.int(), name: z.string(), ...tallySchema.shape })),
  total: tallySchema,
  /** Typical days from sending a bid to hearing, or null where none has been decided. */
  daysToHear: count.nullable(),
  by: z.enum(figureSplits),
  rows: z.array(
    z.strictObject({
      /** The funder, reason or member; null for bids with none. */
      id: idSchema.nullable(),
      name: z.string(),
      ...tallySchema.shape,
    }),
  ),
  /** Bids in another currency, counted in the numbers and left out of the money. */
  otherCurrencies: count,
});
export type Figures = z.infer<typeof figuresSchema>;
