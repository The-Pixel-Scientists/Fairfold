// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The countries where a grant's work happens and the countries whose people
// benefit (migration 0196). Each is an ISO 3166-1 alpha-2 code from the
// party contracts' list, so the console names it in the reader's own words.
// Staff who read a submission read them; staff who record decisions change
// them, replacing both lists whole, as they do a budget. Where a round asks
// (migration 0197), its applicants give them while the application is a
// draft, as they give a project budget.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { catalogueParams } from '@pixel-scientists/domain/platform';
import { isCountryCode } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

import { countriesRequestSchema } from '../programme/lists.ts';

/** The most countries either list holds. */
export const MAX_COUNTRIES = 60;

export const countryMessages = {
  unknown: 'Choose a country from the list.',
  once: 'List each country only once.',
  notAsked: 'This round does not ask for countries.',
  required:
    'Add at least one country where the work happens and one that benefits before you submit.',
  fixed:
    'This application has been submitted, so its countries can no longer change here. Send the funder a message if they need to change.',
} as const;

/** Options that attach a catalogue message to a check, so the API sends its words. */
const says = (message: (typeof countryMessages)[keyof typeof countryMessages]) => ({
  error: message,
  params: catalogueParams,
});

const countryCodeSchema = z
  .string()
  .regex(/^[A-Z]{2}$/, says(countryMessages.unknown))
  .refine((code): boolean => isCountryCode(code), says(countryMessages.unknown));

const countryListSchema = z
  .array(countryCodeSchema)
  .max(MAX_COUNTRIES)
  .refine((codes) => new Set(codes).size === codes.length, says(countryMessages.once));

/** Both lists, each in the order staff gave it. */
export const submissionCountriesSchema = z.object({
  work: z.array(z.string()),
  benefit: z.array(z.string()),
  /** When either list was last saved (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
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
  refusesStale: true,
  summary: 'Replace the countries where the work happens and the countries that benefit',
  body: submissionCountriesInputSchema,
  responses: { 200: submissionCountriesSchema },
});

/** An application's countries as its applicant sees them: what the round asks, and whether they can still change. */
export const applicantCountriesSchema = submissionCountriesSchema.extend({
  request: countriesRequestSchema,
  canChange: z.boolean(),
});

export type ApplicantCountries = z.infer<typeof applicantCountriesSchema>;

const own = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
  params: z.strictObject({ applicationId: idSchema }),
} as const;

export const getApplicantCountries = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/applications/:applicationId/countries',
  summary: "Read the countries of one of the caller's applications",
  responses: { 200: applicantCountriesSchema },
});

export const setApplicantCountries = defineRoute({
  ...own,
  method: 'PUT',
  path: '/portal/applications/:applicationId/countries',
  refusesStale: true,
  summary: "Replace a draft application's countries, where its round asks for them",
  body: submissionCountriesInputSchema,
  responses: { 200: applicantCountriesSchema },
});
