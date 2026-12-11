// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The countries where a grant's work happens and the countries whose people
// benefit (migration 0196). Each is an ISO 3166-1 alpha-2 code from the
// party contracts' list, so the console names it in the reader's own words.
// Staff who read a submission read them; staff who record decisions change
// them, replacing both lists whole, as they do a budget.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { isCountryCode } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

/** The most countries either list holds. */
export const MAX_COUNTRIES = 60;

export const countryMessages = {
  unknown: 'Choose a country from the list.',
  once: 'List each country only once.',
} as const;

const countryCodeSchema = z
  .string()
  .regex(/^[A-Z]{2}$/, { error: countryMessages.unknown })
  .refine((code): boolean => isCountryCode(code), { error: countryMessages.unknown });

const countryListSchema = z
  .array(countryCodeSchema)
  .max(MAX_COUNTRIES)
  .refine((codes) => new Set(codes).size === codes.length, { error: countryMessages.once });

/** Both lists, each in the order staff gave it. */
export const submissionCountriesSchema = z.object({
  work: z.array(z.string()),
  benefit: z.array(z.string()),
});

export type SubmissionCountries = z.infer<typeof submissionCountriesSchema>;

export const submissionCountriesInputSchema = z.strictObject({
  work: countryListSchema,
  benefit: countryListSchema,
});

export type SubmissionCountriesInput = z.infer<typeof submissionCountriesInputSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  params: z.strictObject({ submissionId: idSchema }),
} as const;

export const getSubmissionCountries = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/countries',
  summary: 'Read the countries where the work happens and the countries that benefit',
  responses: { 200: submissionCountriesSchema },
});

export const setSubmissionCountries = defineRoute({
  ...read,
  permission: 'grants.decisions.record',
  method: 'PUT',
  path: '/console/submissions/:submissionId/countries',
  summary: 'Replace the countries where the work happens and the countries that benefit',
  body: submissionCountriesInputSchema,
  responses: { 200: submissionCountriesSchema },
});

export const countryRoutes = { getSubmissionCountries, setSubmissionCountries } as const;
