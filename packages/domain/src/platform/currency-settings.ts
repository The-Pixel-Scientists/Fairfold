// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's currencies (#144): the base currency totals are given in, the
// currencies it awards in, and the exchange rates that turn an amount into
// the base currency. Rates are a history: a new rate is recorded from the
// day it takes effect and never changes, so a payment always shows the rate
// it was made with. The base currency is fixed once any payment has been
// asked for, as every payment's base amount is in it.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import { idSchema } from '../id.ts';
import { currencySchema, rateSchema } from './money.ts';

/** The most currencies a funder awards in. */
export const MAX_AWARD_CURRENCIES = 20;

/** The most rates one read lists, newest first. */
export const MAX_LISTED_RATES = 200;

export const currencyMessages = {
  awardCurrencies: 'Choose at least one currency you award in, and no more than 20.',
  repeated: 'Each currency is listed once.',
  baseFixed:
    'Payments have been asked for in the base currency, so it can no longer change. Totals would no longer add up.',
  inUse: (code: string) =>
    `Rounds award in ${code}, so it stays one of the currencies you award in until they are closed.`,
  notAwarded: 'Record rates only for a currency you award in.',
  isBase: 'The base currency needs no rate.',
  effectiveOn: 'Enter the date the rate takes effect.',
} as const;

export const currencySettingsInputSchema = z.strictObject({
  base: currencySchema,
  awardCurrencies: z
    .array(currencySchema)
    .min(1, { error: currencyMessages.awardCurrencies })
    .max(MAX_AWARD_CURRENCIES, { error: currencyMessages.awardCurrencies })
    .refine((codes) => new Set(codes).size === codes.length, {
      error: currencyMessages.repeated,
    }),
});

export type CurrencySettingsInput = z.infer<typeof currencySettingsInputSchema>;

/** The funder's currencies; `baseFixed` once a payment has been asked for. */
export const currencySettingsSchema = z.strictObject({
  base: z.string(),
  awardCurrencies: z.array(z.string()),
  baseFixed: z.boolean(),
  /** When any of the organisation's own settings last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type CurrencySettings = z.infer<typeof currencySettingsSchema>;

export const exchangeRateInputSchema = z.strictObject({
  currency: currencySchema,
  rate: rateSchema,
  /** `YYYY-MM-DD`: the rate is used for payments asked for on or after this day. */
  effectiveOn: z.iso.date({ error: currencyMessages.effectiveOn }),
});

export type ExchangeRateInput = z.infer<typeof exchangeRateInputSchema>;

/** One recorded rate: `rate` units of `base` buy one unit of `currency`. */
export const exchangeRateSchema = z.strictObject({
  id: idSchema,
  currency: z.string(),
  base: z.string(),
  rate: z.string(),
  effectiveOn: z.string(),
  recordedAt: z.string(),
  recordedBy: z.string(),
});

export type ExchangeRate = z.infer<typeof exchangeRateSchema>;

/**
 * The rate in use today for each currency the funder awards in other than
 * the base (null where none is recorded yet), and the history, newest first.
 */
export const exchangeRateListSchema = z.strictObject({
  base: z.string(),
  current: z.array(z.strictObject({ currency: z.string(), rate: exchangeRateSchema.nullable() })),
  history: z.array(exchangeRateSchema).max(MAX_LISTED_RATES),
});

export type ExchangeRateList = z.infer<typeof exchangeRateListSchema>;

const settings = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.settings.manage',
  scope: 'tenant',
} as const;

const rates = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.rates.manage',
  scope: 'tenant',
} as const;

export const getCurrencySettings = defineRoute({
  ...settings,
  method: 'GET',
  path: '/console/settings/currencies',
  summary: 'Read the base currency and the currencies the funder awards in',
  responses: { 200: currencySettingsSchema },
});

export const updateCurrencySettings = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: '/console/settings/currencies',
  summary: 'Change the base currency and the currencies the funder awards in',
  body: currencySettingsInputSchema,
  responses: { 200: currencySettingsSchema },
});

export const listExchangeRates = defineRoute({
  ...rates,
  method: 'GET',
  path: '/console/exchange-rates',
  summary: 'Read the exchange rates in use and those recorded before',
  responses: { 200: exchangeRateListSchema },
});

export const recordExchangeRate = defineRoute({
  ...rates,
  method: 'POST',
  idempotent: true,
  path: '/console/exchange-rates',
  summary: 'Record an exchange rate from the day it takes effect',
  body: exchangeRateInputSchema,
  responses: { 201: exchangeRateSchema },
});

export const currencyRoutes = {
  getCurrencySettings,
  updateCurrencySettings,
  listExchangeRates,
  recordExchangeRate,
} as const;
