// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments found on a bank statement. The browser reads the file and sends
// only the money that came in. The service says which member each payment
// looks like it is from and what it would pay, and records nothing until a
// person has looked. What is not recorded is not kept.

import { idSchema } from '@pixel-scientists/domain';
import { columnsNamed } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { chargeKinds } from './money.ts';
import { memberLabelSchema } from './members.ts';
import { membershipMessages, says } from './messages.ts';
import { amountMinorSchema, countSchema, optionalLine } from './schemas.ts';

/** The payments looked for at a time. */
export const MAX_STATEMENT_ROWS = 1000;

/** The payments recorded at a time. */
export const MAX_STATEMENT_PAYMENTS = 200;

export const statementFields = ['paidOn', 'amount', 'words', 'more'] as const;

export type StatementField = (typeof statementFields)[number];

export const statementLabels: Readonly<Record<StatementField, string>> = {
  paidOn: 'Day',
  amount: 'Money in',
  words: 'Description or reference',
  more: 'Another column that says who paid',
};

/** Words a bank's heading is known by, for a first guess at which column is which. */
const headings: Readonly<Record<StatementField, readonly string[]>> = {
  paidOn: ['date', 'transaction date', 'posting date', 'completed date', 'date completed', 'day'],
  amount: [
    'credit amount',
    'paid in',
    'money in',
    'credit',
    'credits',
    'amount',
    'value',
    'amount (gbp)',
    'paid in (£)',
    'money in (£)',
  ],
  words: [
    'transaction description',
    'description',
    'details',
    'narrative',
    'transaction details',
    'reference',
    'memo',
  ],
  more: ['counter party', 'counterparty', 'name', 'payer', 'payee', 'notes'],
};

/** Which column of a statement holds what, by its heading. */
export const guessStatementColumns = (
  row: readonly string[],
): Partial<Record<StatementField, number>> => columnsNamed(row, headings);

const paid = {
  paidOn: z.iso.date(says(membershipMessages.paidOn)),
  amountMinor: amountMinorSchema.refine((value) => value > 0, says(membershipMessages.money)),
};

export const statementCheckSchema = z.strictObject({
  rows: z
    .array(z.strictObject({ ...paid, words: optionalLine(300) }))
    .min(1, says(membershipMessages.statementRows))
    .max(MAX_STATEMENT_ROWS, says(membershipMessages.statementRows)),
});

export type StatementCheck = z.infer<typeof statementCheckSchema>;

/** A member a payment could be from, and what it would pay. */
export const statementMatchSchema = z.object({
  member: memberLabelSchema,
  /** How they were found. A name alone is a guess for a person to check. */
  by: z.enum(['number', 'name']),
  /** What it goes towards, the longest due first, or nothing where it is more than they owe. */
  pays: z.array(
    z.object({
      chargeId: idSchema,
      kind: z.enum(chargeKinds),
      words: z.string(),
      amountMinor: countSchema,
      /** What is still to pay of it afterwards. */
      leftMinor: countSchema,
    }),
  ),
  /** What they owe before it. */
  owedMinor: countSchema,
});

export type StatementMatch = z.infer<typeof statementMatchSchema>;

/** What was found for each payment, in the order they were sent. */
export const statementCheckedSchema = z.object({
  rows: z.array(
    z.object({
      /** The likeliest first. */
      matches: z.array(statementMatchSchema),
      /** The member it is clearly from, which the payments after it allow for. */
      suggested: idSchema.nullable(),
      /** Who the same payment is recorded for already. */
      recorded: memberLabelSchema.nullable(),
    }),
  ),
});

export type StatementChecked = z.infer<typeof statementCheckedSchema>;

export const statementPaymentsSchema = z.strictObject({
  methodId: idSchema.nullable(),
  rows: z
    .array(
      z.strictObject({
        ...paid,
        memberId: idSchema,
        reference: optionalLine(100),
        /**
         * What the member owed when the statement was checked, before any of
         * these. If that has changed, somebody has recorded a payment since,
         * and it may be this one.
         */
        owedMinor: countSchema,
      }),
    )
    .min(1, says(membershipMessages.statementPayments))
    .max(MAX_STATEMENT_PAYMENTS, says(membershipMessages.statementPayments)),
});

export type StatementPayments = z.infer<typeof statementPaymentsSchema>;
