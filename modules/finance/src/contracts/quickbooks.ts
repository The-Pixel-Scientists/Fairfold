// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The answers of QuickBooks Online's accounting API, as much of each as is
// read. Any other field is dropped as the answer is read, and kept nowhere.

import { z } from 'zod';

const text = z.string().nullish();
const amount = z.number().nullish();
/** How QuickBooks names one record in another. */
const reference = z.object({ value: z.string() }).nullish();

/** A transaction, an account, a class, an item, a vendor or a customer: whatever was asked for. */
const itemSchema = z.object({
  Id: text,
  DocNumber: text,
  PaymentRefNum: text,
  PrivateNote: text,
  TotalAmt: amount,
  Balance: amount,
  VendorRef: reference,
  CustomerRef: reference,
  IncomeAccountRef: reference,
  Line: z.array(z.object({ Amount: amount })).nullish(),
  Name: text,
  FullyQualifiedName: text,
  AcctNum: text,
  AccountType: text,
  Classification: text,
  CompanyName: text,
  Country: text,
  AccountingInfoPrefs: z.object({ ClassTrackingPerTxnLine: z.boolean().nullish() }).nullish(),
  CurrencyPrefs: z.object({ HomeCurrency: reference }).nullish(),
});

export type QuickbooksItem = z.infer<typeof itemSchema>;

const items = z.array(itemSchema).nullish();

/** A query's answer, with a list under the name of what was asked for. */
export const quickbooksQuerySchema = z.object({
  QueryResponse: z.object({
    Account: items,
    Bill: items,
    BillPayment: items,
    Class: items,
    CompanyInfo: items,
    Customer: items,
    Deposit: items,
    Invoice: items,
    Item: items,
    JournalEntry: items,
    Payment: items,
    Preferences: items,
    Purchase: items,
    Vendor: items,
  }),
});

export type QuickbooksEntity = keyof z.infer<typeof quickbooksQuerySchema>['QueryResponse'];

const one = itemSchema.nullish();

/** What it answers when a record is made: the record, under its name. */
export const quickbooksMadeSchema = z.object({
  Bill: one,
  BillPayment: one,
  Customer: one,
  Deposit: one,
  Invoice: one,
  Item: one,
  JournalEntry: one,
  Payment: one,
  Purchase: one,
  Vendor: one,
});

export type QuickbooksMade = keyof z.infer<typeof quickbooksMadeSchema>;

/** Why it refused something. */
export const quickbooksFaultSchema = z.object({
  Fault: z.object({
    Error: z.array(z.object({ Message: text, Detail: text, code: text })).nullish(),
  }),
});

export const quickbooksTokensSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
});

export const quickbooksTokenErrorSchema = z.object({ error: text });
