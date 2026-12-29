// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The payment services and giving sites that money comes in through
// (ADR 0103).

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

/** The services Fairfold can read for itself. */
export const paymentServices = ['stripe', 'paypal', 'gocardless'] as const;

export type PaymentService = (typeof paymentServices)[number];

/** Everywhere a payment can come from: those, and the giving sites whose files are taken in. */
export const paymentPlatforms = [...paymentServices, 'justgiving', 'enthuse'] as const;

export type PaymentPlatform = (typeof paymentPlatforms)[number];

/** Those whose files are taken in. PayPal is here for a charity that has not connected it. */
export const filePlatforms = ['justgiving', 'enthuse', 'paypal'] as const;

export type FilePlatform = (typeof filePlatforms)[number];

export const paymentPlatformLabels: Readonly<Record<PaymentPlatform, string>> = {
  stripe: 'Stripe',
  paypal: 'PayPal',
  gocardless: 'GoCardless',
  justgiving: 'JustGiving',
  enthuse: 'Enthuse',
};

/** The payment a gift was, as the gift's own page shows it. */
export const giftPaymentSchema = z.object({
  id: idSchema,
  platform: z.enum(paymentPlatforms),
  /** The connection it was read from; null for one from a file. */
  source: z.string().nullable(),
  reference: z.string(),
  feeMinor: z.int(),
});

export type GiftPayment = z.infer<typeof giftPaymentSchema>;
