// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The answers of Xero's accounting API, as much of each as is read. Any
// other field is let through and not looked at.

import { z } from 'zod';

const text = z.string().nullish();
const itemSchema = z.looseObject({
  InvoiceID: text,
  PaymentID: text,
  BankTransactionID: text,
  ManualJournalID: text,
  ContactID: text,
  InvoiceNumber: text,
  Reference: text,
  Narration: text,
  Status: text,
  IsReconciled: z.boolean().nullish(),
  FullyPaidOnDate: text,
});

/** Its chart of accounts. */
export const xeroAccountsSchema = z.array(
  z.looseObject({
    AccountID: z.string(),
    Code: text,
    Name: z.string(),
    Type: text,
    Class: text,
    Status: text,
    SystemAccount: text,
  }),
);
/** Its tracking categories, each with its options. */
export const xeroCategoriesSchema = z.array(
  z.looseObject({
    TrackingCategoryID: z.string(),
    Name: z.string(),
    Status: text,
    Options: z
      .array(z.looseObject({ TrackingOptionID: z.string(), Name: z.string(), Status: text }))
      .nullish(),
  }),
);
/** Why it refused something. */
export const xeroErrorSchema = z.looseObject({
  Message: text,
  Detail: text,
  error: text,
  Elements: z
    .array(
      z.looseObject({
        ValidationErrors: z.array(z.looseObject({ Message: text })).nullish(),
      }),
    )
    .nullish(),
});

/** An invoice, payment, bank transaction, journal or contact. */
export type XeroItem = z.infer<typeof itemSchema>;
export const xeroItemsSchema = z.array(itemSchema);

/** The set of accounts the app opens. */
export const xeroOrganisationsSchema = z.array(
  z.looseObject({ Name: z.string(), BaseCurrency: z.string() }),
);

export const xeroTokenSchema = z.looseObject({ access_token: z.string().min(1) });
/** Every answer is an object that holds a list under the name of what was asked for. */
export const xeroAnswerSchema = z.record(z.string(), z.unknown());

/** What reads a list out of an answer. */
export type XeroSchema<T> = z.ZodType<T>;
