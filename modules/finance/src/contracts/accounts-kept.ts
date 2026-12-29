// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the link to the accounts package keeps as JSON, checked as it is
// read back: the lines of a record, and the accounts chosen for the link.

import { z } from 'zod';

import { accountsPackageKeys } from './accounts-link.ts';

export const packageKeySchema = z.enum(accountsPackageKeys);

const optionSchema = z.object({
  categoryId: z.string(),
  category: z.string(),
  id: z.string(),
  name: z.string(),
  /** Its code, for one entered by hand. */
  code: z.string().nullable().default(null),
});

/** One of the package's options, with the category it belongs to. */
export type CodedOption = z.infer<typeof optionSchema>;

/** A line as it is kept and sent. On a journal, below nothing is a credit. */
const codedLineSchema = z.object({
  account: z.string(),
  /** Its name then, where the package's own list cannot be asked for it later. */
  name: z.string().nullable().default(null),
  bank: z.boolean(),
  amountMinor: z.int(),
  about: z.string(),
  options: z.array(optionSchema),
  /** The fund a part of some income is for, so a later change of fund is noticed. */
  fundId: z.string().nullable().optional(),
});

export type CodedLine = z.infer<typeof codedLineSchema>;

export const codedLinesSchema = z.array(codedLineSchema);

/** What some income came to when a member put the accounts right for it. */
export const keptSumsSchema = z.object({
  currency: z.string(),
  on: z.string(),
  funds: z.array(z.tuple([z.string(), z.int()])),
});

/** The accounts chosen for a link. One not chosen yet is null. */
export const linkAccountsSchema = z
  .object({
    grants: z.string().nullable().default(null),
    work: z.string().nullable().default(null),
    payable: z.string().nullable().default(null),
    bank: z.string().nullable().default(null),
    returned: z.string().nullable().default(null),
    receivable: z.string().nullable().default(null),
    donations: z.string().nullable().default(null),
    gift_aid: z.string().nullable().default(null),
    fees: z.string().nullable().default(null),
  })
  .strip();

/** A member's sign-in to the package: the code they came back with, then the tokens it was swapped for. */
export const keptSignInSchema = z.union([
  z.strictObject({ code: z.string().min(1), returnTo: z.string() }),
  z.strictObject({ accessToken: z.string().min(1), refreshToken: z.string().min(1) }),
]);

export type KeptSignIn = z.infer<typeof keptSignInSchema>;
