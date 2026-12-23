// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The answers of Xero's accounting API, as much of each as is read. Any
// other field is dropped as the answer is read, and kept nowhere.

import { z } from 'zod';

const text = z.string().nullish();
const itemSchema = z.object({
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
const accountsSchema = z.array(
  z.object({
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
const categoriesSchema = z.array(
  z.object({
    TrackingCategoryID: z.string(),
    Name: z.string(),
    Status: text,
    Options: z
      .array(z.object({ TrackingOptionID: z.string(), Name: z.string(), Status: text }))
      .nullish(),
  }),
);
/** Why it refused something. */
export const xeroErrorSchema = z.object({
  Message: text,
  Detail: text,
  error: text,
  Elements: z
    .array(
      z.object({
        ValidationErrors: z.array(z.object({ Message: text })).nullish(),
      }),
    )
    .nullish(),
});

/** An invoice, payment, bank transaction, journal or contact. */
export type XeroItem = z.infer<typeof itemSchema>;

/** The set of accounts the app opens. */
const organisationsSchema = z.array(z.object({ Name: z.string(), BaseCurrency: z.string() }));
const itemsSchema = z.array(itemSchema);

export const xeroTokenSchema = z.object({ access_token: z.string().min(1) });
/** Every answer is an object that holds a list under the name of what was asked for. */
export const xeroAnswerSchema = z.object({
  Accounts: accountsSchema.nullish(),
  BankTransactions: itemsSchema.nullish(),
  Contacts: itemsSchema.nullish(),
  Invoices: itemsSchema.nullish(),
  ManualJournals: itemsSchema.nullish(),
  Organisations: organisationsSchema.nullish(),
  Payments: itemsSchema.nullish(),
  TrackingCategories: categoriesSchema.nullish(),
});
export type XeroAnswer = z.infer<typeof xeroAnswerSchema>;
