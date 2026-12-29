// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The answers of Stripe, PayPal and GoCardless, as much of each as is read
// (ADR 0103). Any other field, a card's or a bank account's among them, is
// dropped as the answer is read, and kept nowhere.

import { z } from 'zod';

const text = z.string().nullish();
const whole = z.number().int();

// Stripe, API version 2026-09-30.

const stripeSource = z.object({
  id: z.string(),
  object: text,
  /** The charge a refund or a dispute is about. */
  charge: z.union([z.string(), z.object({ id: z.string() })]).nullish(),
  description: text,
  billing_details: z.object({ name: text, email: text }).nullish(),
  receipt_email: text,
  /** What a subscription's payments have in common. */
  customer: z.union([z.string(), z.object({ id: z.string(), name: text, email: text })]).nullish(),
});

const stripeEntry = z.object({
  id: z.string(),
  type: z.string(),
  reporting_category: text,
  amount: whole,
  fee: whole,
  net: whole,
  currency: z.string(),
  created: whole,
  description: text,
  source: z.union([z.string(), stripeSource]).nullish(),
});

export type StripeEntry = z.infer<typeof stripeEntry>;

export const stripeEntriesSchema = z.object({
  data: z.array(stripeEntry),
  has_more: z.boolean(),
});

const stripePayout = z.object({
  id: z.string(),
  amount: whole,
  arrival_date: whole,
  automatic: z.boolean(),
  created: whole,
  currency: z.string(),
  status: z.string(),
  statement_descriptor: text,
  reconciliation_status: text,
});

export type StripePayout = z.infer<typeof stripePayout>;

export const stripeOnePayoutSchema = stripePayout;

export const stripePayoutsSchema = z.object({
  data: z.array(stripePayout),
  has_more: z.boolean(),
});

// PayPal, Transaction Search v1.

export const paypalTokenSchema = z.object({
  access_token: z.string().min(1),
  /** What the app may do, each a URL, with a space between. */
  scope: text,
});

const paypalMoney = z.object({ currency_code: z.string(), value: z.string() });

const paypalTransaction = z.object({
  transaction_info: z.object({
    transaction_id: z.string(),
    paypal_reference_id: text,
    paypal_reference_id_type: text,
    transaction_event_code: z.string(),
    transaction_initiation_date: z.string(),
    transaction_amount: paypalMoney,
    fee_amount: paypalMoney.nullish(),
    transaction_status: text,
    transaction_subject: text,
    transaction_note: text,
  }),
  payer_info: z
    .object({
      email_address: text,
      payer_name: z
        .object({ given_name: text, surname: text, alternate_full_name: text })
        .nullish(),
    })
    .nullish(),
});

export type PaypalTransaction = z.infer<typeof paypalTransaction>;

export const paypalTransactionsSchema = z.object({
  transaction_details: z.array(paypalTransaction).nullish(),
  total_pages: whole.nullish(),
});

// GoCardless, API version 2015-07-06.

const cursors = z.object({
  cursors: z.object({ after: text }).nullish(),
});

const gocardlessPayment = z.object({
  id: z.string(),
  amount: whole,
  charge_date: text,
  currency: z.string(),
  description: text,
  status: z.string(),
  links: z.object({ mandate: text, subscription: text, payout: text }),
});

export type GocardlessPayment = z.infer<typeof gocardlessPayment>;

export const gocardlessPaymentSchema = z.object({ payments: gocardlessPayment });

const gocardlessEvent = z.object({
  id: z.string(),
  action: z.string(),
  created_at: z.string(),
  links: z.object({ payment: text, refund: text, payout: text }),
});

export type GocardlessEvent = z.infer<typeof gocardlessEvent>;

export const gocardlessEventsSchema = z.object({
  events: z.array(gocardlessEvent),
  meta: cursors.nullish(),
  linked: z.object({ payments: z.array(gocardlessPayment).nullish() }).nullish(),
});

const gocardlessRefund = z.object({
  id: z.string(),
  amount: whole,
  created_at: z.string(),
  currency: z.string(),
  status: text,
  links: z.object({ payment: text, mandate: text }),
});

export type GocardlessRefund = z.infer<typeof gocardlessRefund>;

export const gocardlessRefundSchema = z.object({ refunds: gocardlessRefund });

export const gocardlessMandateSchema = z.object({
  mandates: z.object({ id: z.string(), links: z.object({ customer: text }) }),
});

export const gocardlessCustomerSchema = z.object({
  customers: z.object({
    id: z.string(),
    given_name: text,
    family_name: text,
    company_name: text,
    email: text,
  }),
});

const gocardlessPayout = z.object({
  id: z.string(),
  amount: whole,
  arrival_date: text,
  created_at: z.string(),
  currency: z.string(),
  reference: text,
  status: z.string(),
});

export type GocardlessPayout = z.infer<typeof gocardlessPayout>;

export const gocardlessOnePayoutSchema = z.object({ payouts: gocardlessPayout });

export const gocardlessPayoutsSchema = z.object({
  payouts: z.array(gocardlessPayout),
  meta: cursors.nullish(),
});

export const gocardlessItemsSchema = z.object({
  payout_items: z.array(
    z.object({
      /** Minor units, with one decimal place. */
      amount: z.string(),
      type: z.string(),
      links: z.object({ payment: text, refund: text }).nullish(),
    }),
  ),
  meta: cursors.nullish(),
});
