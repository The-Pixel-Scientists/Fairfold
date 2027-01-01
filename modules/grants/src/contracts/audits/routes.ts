// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Random audit samples of grants (#210, migration 0282). Staff who record
// decisions draw a sample from the grants a funder has made, narrowed by
// programme, year of decision and award band, and record the outcome of
// each audit. Staff who can read submissions see samples and, on a grant,
// whether it was picked.
//
// A draw is reproducible: each grant in the pool is ranked by the SHA-256
// of the seed, a colon and the grant's id, written in lower-case hex, and
// the first ones are taken. The seed, the rules, the method and the size of
// the pool are kept with the sample, so anyone can check the draw was fair.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

export const AUDIT_METHOD = 'sha256_rank_v1';

export const auditOutcomes = {
  to_do: 'To do',
  in_progress: 'In progress',
  no_issues: 'No issues found',
  issues_found: 'Issues found',
  referred: 'Referred on',
} as const;

export type AuditOutcome = keyof typeof auditOutcomes;

export const auditOutcomeSchema = z.enum(
  Object.keys(auditOutcomes) as [AuditOutcome, ...AuditOutcome[]],
);

/**
 * The rules a draw keeps, all optional: a programme, a year of decision and an award band in the base
 * currency's minor unit.
 */
export const auditRulesSchema = z.strictObject({
  programmeId: idSchema.nullable().default(null),
  decidedYear: z.int().min(2000).max(2100).nullable().default(null),
  minAwardMinor: z.int().min(0).nullable().default(null),
  maxAwardMinor: z.int().min(0).nullable().default(null),
});

export type AuditRules = z.infer<typeof auditRulesSchema>;

export const auditSeedSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const drawInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  rules: auditRulesSchema,
  size: z.int().min(1).max(1000),
  /** Leave out for a random seed; give one to draw a sample again. */
  seed: auditSeedSchema.optional(),
});

export type DrawInput = z.input<typeof drawInputSchema>;

const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

export const auditPickSchema = z.object({
  id: idSchema,
  position: z.int(),
  outcome: auditOutcomeSchema,
  note: z.string(),
  recordedBy: member.nullable(),
  recordedAt: z.iso.datetime().nullable(),
  /** When this was last recorded, or the sample drawn (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
  submission: z.object({
    id: idSchema,
    organisation: z.object({ id: idSchema, name: z.string() }),
    programme: z.object({ id: idSchema, title: z.string() }),
    round: z.object({ id: idSchema, title: z.string() }),
    awardMinor: z.int(),
    /** The round's currency, which the award is in. */
    currency: currencySchema,
    decidedOn: z.iso.date(),
  }),
});

export type AuditPick = z.infer<typeof auditPickSchema>;

export const auditSampleSummarySchema = z.object({
  id: idSchema,
  title: z.string(),
  rules: auditRulesSchema,
  /** A programme in the rules, by title, where there is one. */
  programmeTitle: z.string().nullable(),
  method: z.literal(AUDIT_METHOD),
  seed: z.string(),
  requested: z.int(),
  population: z.int(),
  drawnBy: member,
  drawnAt: z.iso.datetime(),
  /** Grants picked, and how many have an outcome other than to do or in progress. */
  picked: z.int(),
  done: z.int(),
  issues: z.int(),
});

export type AuditSampleSummary = z.infer<typeof auditSampleSummarySchema>;

export const auditSampleSchema = auditSampleSummarySchema.extend({
  /** In the order the draw picked them. */
  grants: z.array(auditPickSchema),
});

export type AuditSample = z.infer<typeof auditSampleSchema>;

export const auditPoolSchema = z.object({
  /** Grants the rules keep, and what they were awarded. */
  population: z.int(),
  awardedMinor: z.int(),
  /** The base currency, which `awardedMinor` and the band are in, at today's rates. */
  currency: currencySchema,
  /** Currencies with no rate recorded: their awards are left out of the sum, and fit no band. */
  missingRates: z.array(currencySchema),
  /** Every programme and year of decision with a grant made, whatever the rules, to choose from. */
  programmes: z.array(z.object({ id: idSchema, title: z.string(), grants: z.int() })),
  years: z.array(z.int()),
});

export type AuditPool = z.infer<typeof auditPoolSchema>;

export const auditResultInputSchema = z.strictObject({
  outcome: auditOutcomeSchema,
  note: z.string().trim().max(4000).default(''),
});

export type AuditResultInput = z.input<typeof auditResultInputSchema>;

/** The samples a grant was picked for, for its own page. */
export const grantAuditsSchema = z.object({
  audits: z.array(
    z.object({
      sampleId: idSchema,
      title: z.string(),
      drawnAt: z.iso.datetime(),
      outcome: auditOutcomeSchema,
      note: z.string(),
      recordedAt: z.iso.datetime().nullable(),
    }),
  ),
});

export type GrantAudits = z.infer<typeof grantAuditsSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.decisions.record' } as const;

const sample = z.strictObject({ sampleId: idSchema });

export const listAuditSamples = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/audit-samples',
  summary: 'List the audit samples drawn, newest first, with how far each has got',
  responses: { 200: z.object({ samples: z.array(auditSampleSummarySchema) }) },
});

export const previewAuditPool = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/audit-samples/pool',
  summary: 'Count the grants a set of rules would draw a sample from, drawing nothing',
  body: auditRulesSchema,
  responses: { 200: auditPoolSchema },
});

export const drawAuditSample = defineRoute({
  ...change,
  method: 'POST',
  idempotent: true,
  path: '/console/audit-samples',
  summary: 'Draw a random sample of grants for audit, keeping the seed and rules',
  body: drawInputSchema,
  responses: { 201: auditSampleSchema },
});

export const getAuditSample = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/audit-samples/:sampleId',
  summary: 'Read an audit sample: its rules, seed and each grant picked',
  params: sample,
  responses: { 200: auditSampleSchema },
});

export const recordAuditResult = defineRoute({
  ...change,
  method: 'PUT',
  refusesStale: true,
  path: '/console/audit-samples/:sampleId/grants/:submissionId',
  summary: 'Record where the audit of one grant in a sample stands',
  params: z.strictObject({ sampleId: idSchema, submissionId: idSchema }),
  body: auditResultInputSchema,
  responses: { 200: auditSampleSchema },
});

export const listGrantAudits = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/audits',
  summary: 'List the audit samples a grant was picked for, with each outcome',
  params: z.strictObject({ submissionId: idSchema }),
  responses: { 200: grantAuditsSchema },
});

export const auditSampleRoutes = {
  listAuditSamples,
  previewAuditPool,
  drawAuditSample,
  getAuditSample,
  recordAuditResult,
  listGrantAudits,
} as const;

export const auditMessages = {
  emptyPool: 'No grants match these rules, so there is nothing to draw. Widen the rules.',
  band: 'The smallest award must be no more than the largest.',
} as const;
