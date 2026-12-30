// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The answers of Sage Intacct's REST API, as much of each as is read. Any
// other field is dropped as the answer is read, and kept nowhere.

import { z } from 'zod';

const text = z.string().nullish();
/** It says yes and no in either form, depending on where it is asked. */
const flag = z.union([z.boolean(), z.stringbool()]).nullish();

export const intacctTokenSchema = z.object({ access_token: z.string().min(1) });

/** A row of a query's answer. A field of a field comes back under its whole name. */
const rowSchema = z.object({
  key: text,
  id: text,
  name: text,
  state: text,
  referenceNumber: text,
  accountType: text,
  normalBalance: text,
  disallowDirectPosting: flag,
  'accounting.glAccount.id': text,
});

export type IntacctRow = z.infer<typeof rowSchema>;

export const intacctRowsSchema = z.object({
  'ia::result': z.array(rowSchema),
  'ia::meta': z.object({ next: z.number().nullish() }).nullish(),
});

/** A way of sorting an entry: one of Sage's own, or one the company added. */
const dimensionSchema = z.object({
  dimensionLabel: text,
  termName: text,
  isUserDefinedDimension: flag,
  isEnabledInGL: flag,
  dimensionEndpoint: text,
});

export const intacctDimensionsSchema = z.object({ 'ia::result': z.array(dimensionSchema) });

export const intacctMadeSchema = z.object({ 'ia::result': z.object({ key: z.string().min(1) }) });

const errorSchema = z.object({
  code: text,
  message: text,
  details: z.array(z.object({ message: text })).nullish(),
});

/** Why it refused something, which it says in one of two places. */
export const intacctErrorSchema = z.object({
  'ia::error': errorSchema.nullish(),
  'ia::result': z.object({ 'ia::error': errorSchema.nullish() }).nullish(),
});
