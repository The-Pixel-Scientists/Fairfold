// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Risk signals, ratings and the check queue (issues 203 and 186).
//
// A funder sets its own rules: a country risk list with a threshold, the
// share of an organisation's income a grant may ask for, whether earlier
// reports still overdue show, and how long a finished check stays good.
// A null threshold switches its signal off. Signals are worked out when
// read, from the application's countries and budget and the organisation's
// latest income and earlier reports, so they always reflect the records as
// they are now. A signal never decides anything: it asks a member to look,
// and says what the funder's own rules ask for next.
//
// - `assure.checklists.manage` reads and changes the rules
//   (`assure.risk_settings.changed`, codes and counts only).
// - `assure.checklists.complete` reads an application's or organisation's
//   signals, the check queue, enters an income
//   (`assure.organisation.income_entered`) and rates an organisation
//   (`assure.organisation.rated`).

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { isCountryCode } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

import { answerConcernsSchema } from './checklists.ts';
import { assureMessages, says } from './messages.ts';
import { choice, dateSchema, timestampSchema, unique } from './schemas.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line that may be empty, such as an optional action. */
const optionalLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(assureMessages.hiddenCharacters));

export const riskRatings = ['low', 'medium', 'high'] as const;
export type RiskRating = (typeof riskRatings)[number];

export const signalKinds = ['screening', 'country', 'size', 'reports'] as const;
export type SignalKind = (typeof signalKinds)[number];

export const incomeSources = [
  'annual_accounts',
  'management_accounts',
  'applicant_stated',
] as const;

/** How far a check has got, for the queue. */
export const checkStatuses = ['in_progress', 'complete', 'expiring', 'expired'] as const;
export type CheckStatus = (typeof checkStatuses)[number];

/** The most countries a risk list holds. */
export const MAX_COUNTRY_SCORES = 300;

const countryCode = z
  .string()
  .refine((value): boolean => isCountryCode(value), says(assureMessages.country));

const countryScoreSchema = z.strictObject({
  countryCode,
  score: z.int().min(0).max(100),
});

export const riskSettingsInputSchema = z.strictObject({
  /** Countries scoring this or more raise the country signal; null switches it off. */
  countryFlagAt: z.int().min(1).max(100).nullable(),
  /** What the funder asks for when the country signal is raised. */
  countryAction: optionalLine(500),
  /** Where the scores came from, such as an index and its year. */
  countrySource: optionalLine(200),
  countries: z
    .array(countryScoreSchema)
    .max(MAX_COUNTRY_SCORES)
    .refine(...unique((item: { countryCode: string }) => item.countryCode)),
  /** The share of income, as a percentage, a grant may ask for; null switches it off. */
  sizePercent: z.int().min(1).max(1000).nullable(),
  sizeAction: optionalLine(500),
  reportsShown: z.boolean(),
  /** How long a finished check stays good; null means it never runs out. */
  checkValidMonths: z.int().min(1).max(120).nullable(),
  checkWarningDays: z.int().min(0).max(365),
});

export type RiskSettingsInput = z.infer<typeof riskSettingsInputSchema>;

export const riskSettingsSchema = riskSettingsInputSchema.extend({
  countries: z.array(countryScoreSchema),
  updatedAt: timestampSchema.nullable(),
});

export type RiskSettings = z.infer<typeof riskSettingsSchema>;

const moneySchema = z.strictObject({ minor: z.int().min(0), currency: z.string() });

export const incomeSchema = z.strictObject({
  incomeMinor: z.int().min(0),
  currency: z.string(),
  yearEnd: dateSchema,
  /** A register's figure, or one a member entered and where it came from. */
  source: z.enum(['registry', ...incomeSources]),
  recordedAt: timestampSchema,
});

export type Income = z.infer<typeof incomeSchema>;

export const countrySignalSchema = z.strictObject({
  kind: z.literal('country'),
  raised: z.boolean(),
  threshold: z.int(),
  action: z.string(),
  /** Every country of the work, highest score first; a null score is a country the list leaves out. */
  countries: z.array(z.strictObject({ countryCode: z.string(), score: z.int().nullable() })),
});

export const sizeSignalSchema = z.strictObject({
  kind: z.literal('size'),
  raised: z.boolean(),
  threshold: z.int(),
  action: z.string(),
  /** The amount asked: the budget's total, or the amount awarded when there is no budget. */
  asked: moneySchema.nullable(),
  income: incomeSchema.nullable(),
  /** The amount asked as a percentage of income, when both are known in one currency. */
  percent: z.int().nullable(),
});

export const reportsSignalSchema = z.strictObject({
  kind: z.literal('reports'),
  raised: z.boolean(),
  overdue: z.array(
    z.strictObject({ applicationId: idSchema, title: z.string(), dueOn: dateSchema }),
  ),
});

/** Sanctions matches a member confirmed. Shown only when there is one. */
export const screeningSignalSchema = z.strictObject({
  kind: z.literal('screening'),
  raised: z.boolean(),
  confirmed: z.int().min(1),
});

export const signalSchema = z.discriminatedUnion('kind', [
  screeningSignalSchema,
  countrySignalSchema,
  sizeSignalSchema,
  reportsSignalSchema,
]);

export type Signal = z.infer<typeof signalSchema>;

export const ratingSchema = z.strictObject({
  id: idSchema,
  rating: z.enum(riskRatings),
  /** The signals raised when the rating was given. */
  signals: z.array(z.enum(signalKinds)),
  ratedAt: timestampSchema,
});

export type Rating = z.infer<typeof ratingSchema>;

/**
 * The rating the raised signals suggest: none raised is low, one is medium,
 * more is high. A confirmed sanctions match is high on its own.
 */
export function suggestedRating(raised: readonly SignalKind[]): RiskRating {
  if (raised.includes('screening')) return 'high';
  return raised.length === 0 ? 'low' : raised.length === 1 ? 'medium' : 'high';
}

export const applicationRiskSchema = z.strictObject({
  applicationId: idSchema,
  /** Null for an individual's application (#209): ratings and income are kept for organisations. */
  organisationId: idSchema.nullable(),
  /** The organisation's name as it reads now, so the page can say whose application it is. */
  organisationName: z.string().nullable(),
  /** The round applied to, or empty where the round is not known. */
  roundName: z.string(),
  signals: z.array(signalSchema),
  rating: ratingSchema.nullable(),
  suggested: z.enum(riskRatings),
});

export type ApplicationRisk = z.infer<typeof applicationRiskSchema>;

export const organisationRiskSchema = z.strictObject({
  organisationId: idSchema,
  /** The organisation's name as it reads now, so its page can say whose it is. */
  organisationName: z.string(),
  /** The organisation's own signals: earlier reports still overdue. */
  signals: z.array(signalSchema),
  /** Each live application that raises a signal, with the kinds it raises. */
  applications: z.array(
    z.strictObject({
      applicationId: idSchema,
      /** The round applied to, to name the application. */
      roundName: z.string(),
      raised: z.array(z.enum(signalKinds)),
    }),
  ),
  incomes: z.array(incomeSchema),
  rating: ratingSchema.nullable(),
  /** Every rating given, newest first. */
  history: z.array(ratingSchema),
  suggested: z.enum(riskRatings),
});

export type OrganisationRisk = z.infer<typeof organisationRiskSchema>;

export const incomeInputSchema = z.strictObject({
  incomeMinor: z.int().min(0).max(100_000_000_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/),
  yearEnd: dateSchema,
  source: choice(incomeSources, assureMessages.incomeSource),
});

export type IncomeInput = z.infer<typeof incomeInputSchema>;

export const ratingInputSchema = z.strictObject({
  rating: choice(riskRatings, assureMessages.riskRating),
});

export const checkQuerySchema = z.strictObject({
  status: choice(checkStatuses, assureMessages.checkStatus).optional(),
  /** One organisation's checks only, for its own page. */
  organisationId: idSchema.optional(),
});

/** The most checks the queue lists at once. */
export const MAX_QUEUE = 500;

export const checkQueueSchema = z.strictObject({
  checks: z.array(
    z.strictObject({
      applicationId: idSchema,
      organisationId: idSchema,
      organisationName: z.string(),
      checklistId: idSchema,
      checklistName: z.string(),
      status: z.enum(checkStatuses),
      savedAt: timestampSchema,
      completedAt: timestampSchema.nullable(),
      concerns: answerConcernsSchema,
      /** When a finished check runs out, if the funder sets a time it stays good. */
      expiresOn: dateSchema.nullable(),
      rating: z.enum(riskRatings).nullable(),
    }),
  ),
  /** Counts by status across the whole queue, or one organisation's checks, whatever the status filter. */
  counts: z.strictObject({
    in_progress: z.int().min(0),
    complete: z.int().min(0),
    expiring: z.int().min(0),
    expired: z.int().min(0),
  }),
  /** Whether more checks match than the queue lists. */
  truncated: z.boolean(),
});

export type CheckQueue = z.infer<typeof checkQueueSchema>;

const manage = {
  audience: 'console',
  module: 'assure',
  scope: 'tenant',
  permission: 'assure.checklists.manage',
} as const;

const complete = { ...manage, permission: 'assure.checklists.complete' } as const;

const organisation = { params: z.strictObject({ organisationId: idSchema }) } as const;

export const getRiskSettings = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/risk-settings',
  summary: 'Read the rules the due diligence risk signals use, with the country risk list',
  responses: { 200: riskSettingsSchema },
});

export const setRiskSettings = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/risk-settings',
  summary: 'Set the rules the due diligence risk signals use, replacing the country risk list',
  body: riskSettingsInputSchema,
  responses: { 200: riskSettingsSchema },
});

export const getApplicationRisk = defineRoute({
  ...complete,
  method: 'GET',
  path: '/console/applications/:applicationId/risk',
  summary: "Read an application's risk signals and its organisation's rating",
  params: z.strictObject({ applicationId: idSchema }),
  responses: { 200: applicationRiskSchema },
});

export const getOrganisationRisk = defineRoute({
  ...complete,
  ...organisation,
  method: 'GET',
  path: '/console/organisations/:organisationId/risk',
  summary: "Read an organisation's risk signals, incomes and ratings",
  responses: { 200: organisationRiskSchema },
});

export const addOrganisationIncome = defineRoute({
  ...complete,
  ...organisation,
  method: 'POST',
  idempotent: true,
  path: '/console/organisations/:organisationId/incomes',
  summary: "Enter an organisation's income for a year, beside what the registers report",
  body: incomeInputSchema,
  responses: { 201: organisationRiskSchema },
});

export const rateOrganisation = defineRoute({
  ...complete,
  ...organisation,
  method: 'POST',
  idempotent: true,
  path: '/console/organisations/:organisationId/ratings',
  summary: 'Give an organisation a risk rating, keeping the signals raised at the time',
  body: ratingInputSchema,
  responses: { 201: organisationRiskSchema },
});

export const listChecks = defineRoute({
  ...complete,
  method: 'GET',
  path: '/console/checks',
  summary: 'List due diligence checks across applications by status and age, oldest first',
  query: checkQuerySchema,
  responses: { 200: checkQueueSchema },
});

export const riskRoutes = {
  getRiskSettings,
  setRiskSettings,
  getApplicationRisk,
  getOrganisationRisk,
  addOrganisationIncome,
  rateOrganisation,
  listChecks,
} as const;
