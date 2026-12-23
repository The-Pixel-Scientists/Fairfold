// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading an organisation's open jobs before signing in (ADR 0019, ADR
// 0035, ADR 0077). Every field here is published, so each schema is strict:
// `people.public_vacancies(slug)` returns these columns and nothing else. No
// member, no candidate, no count of either, and never why the post is needed
// or what the panel looks for beyond the criteria the advert names.
//
// Not found is one answer. An unknown slug, a suspended tenant, one with
// Recruitment switched off, one with nothing open, and a job that is not
// open all get the API's one not-found problem. Reading public fields is not
// a sensitive read, so neither route is audited.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { slugSchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { amountMinorSchema } from './schemas.ts';
import { salaryPeriods } from './vacancies.ts';

/** The most open jobs the list holds. */
export const MAX_PUBLIC_JOBS = 200;

export const publicJobSchema = z.strictObject({
  id: idSchema,
  title: z.string().min(1).max(120),
  reference: z.string().max(40),
  summary: z.string().min(1).max(300),
  description: z.string().max(8000),
  place: z.string().max(200),
  hours: z.string().max(200),
  contract: z.string().max(100),
  salaryFromMinor: amountMinorSchema.nullable(),
  salaryToMinor: amountMinorSchema.nullable(),
  currency: z.string().nullable(),
  salaryPer: z.enum(salaryPeriods),
  salaryNote: z.string().max(200),
  posts: z.int(),
  closesAt: z.iso.datetime().nullable(),
  /** What the job asks for: what someone must show, and what would help. */
  essential: z.array(z.string().max(200)).max(30),
  desirable: z.array(z.string().max(200)).max(30),
  /** The files someone is asked for. */
  documents: z.array(z.string().max(100)).max(10),
});

export type PublicJob = z.infer<typeof publicJobSchema>;

/** Soonest to close first, under the organisation's own welcome. */
export const publicJobListSchema = z.strictObject({
  intro: z.string().max(2000),
  timeZone: z.string(),
  jobs: z.array(publicJobSchema).max(MAX_PUBLIC_JOBS),
});

export type PublicJobList = z.infer<typeof publicJobListSchema>;

const publicRoute = {
  audience: 'public',
  module: 'people',
  permission: null,
  scope: null,
  method: 'GET',
} as const;

export const listPublicJobs = defineRoute({
  ...publicRoute,
  path: '/public/tenants/:slug/jobs',
  summary: "List an active tenant's open jobs, soonest to close first, up to 200",
  params: z.strictObject({ slug: slugSchema }),
  responses: { 200: publicJobListSchema },
});

/** Every route with no permission here, for the API's checks and review. */
export const publicJobRoutes = { listPublicJobs } as const;
