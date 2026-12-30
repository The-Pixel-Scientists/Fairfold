// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who the funder knows, and how well: when it last spoke to each
// organisation, set against whether it funds it, and how organisations are
// linked. Every figure is a count of the organisations its own list shows.
// Organisations are named. A person is counted and never named.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { cursorSchema, dateSchema } from './schemas.ts';

/** What an organisation is to the funder, the closest first. */
export const standings = {
  live: { label: 'Has a live grant', of: 'with a live grant' },
  funded: { label: 'Awarded a grant, none live', of: 'awarded a grant, with none live' },
  applied: { label: 'Applied, never awarded', of: 'that applied and were never awarded a grant' },
  never: { label: 'Never applied', of: 'that never applied' },
} as const;

export type Standing = keyof typeof standings;

export const standingKeys = Object.keys(standings) as [Standing, ...Standing[]];

export const standingSchema = z.enum(standingKeys);

/** How long ago somebody last spoke to an organisation, by whole months back from today. */
export const spokenBands = {
  three: { label: 'Last 3 months', months: 3 },
  six: { label: '3 to 6 months ago', months: 6 },
  year: { label: '6 to 12 months ago', months: 12 },
  older: { label: 'Over a year ago', months: null },
  never: { label: 'No contact recorded', months: null },
} as const;

export type SpokenBand = keyof typeof spokenBands;

export const spokenKeys = Object.keys(spokenBands) as [SpokenBand, ...SpokenBand[]];

/** The kinds of contact that count as speaking to somebody. A note is not one. */
export const spokenKinds = ['call', 'meeting', 'email'] as const;

export type SpokenKind = (typeof spokenKinds)[number];

const count = z.int().min(0);

/** How many organisations each part of the page lists before it opens the whole list. */
export const REACH_LISTED = 8;

const namedSchema = z.strictObject({ id: idSchema, name: z.string() });

export const reachSchema = z.strictObject({
  /** The funder's own day the figures were worked out for. */
  today: dateSchema,
  /** Whether grants could be read. Without them every organisation is in one group. */
  grants: z.boolean(),
  /** A line for each standing, or one for every organisation where there are no grants to read. */
  groups: z.array(
    z.strictObject({
      standing: standingSchema.nullable(),
      organisations: count,
      spoken: z.record(z.enum(spokenKeys), count),
    }),
  ),
  /** What was recorded in each of the last twelve months, this one last. */
  months: z.array(z.strictObject({ month: z.string(), call: count, meeting: count, email: count })),
  /** Links open today, by kind, the most common first. */
  links: z.array(
    z.strictObject({
      label: z.string(),
      /** What the link runs from. It always runs to an organisation. */
      from: z.enum(['person', 'organisation']),
      links: count,
      /** The different organisations with a link of this kind. */
      organisations: count,
    }),
  ),
  /** Organisations linked to another organisation today. */
  linked: count,
  /** Organisations never awarded a grant that are linked to one that was. */
  introductions: z.strictObject({
    organisations: count,
    first: z.array(
      z.strictObject({
        id: idSchema,
        name: z.string(),
        standing: z.enum(['applied', 'never']),
        through: z.array(namedSchema),
      }),
    ),
  }),
});

export type Reach = z.infer<typeof reachSchema>;

export const reachQuerySchema = z.object({
  /** A standing, or `unfunded`: never awarded a grant, whether or not it applied. */
  standing: z.enum([...standingKeys, 'unfunded']).optional(),
  /** A band, or `recent`: in the last 12 months, or `quiet`: not in the last 12 months. */
  spoken: z.enum([...spokenKeys, 'recent', 'quiet']).optional(),
  /** `any`: linked to another organisation. `funded`: never awarded, and linked to one that was. */
  linked: z.enum(['any', 'funded']).optional(),
});

export type ReachQuery = z.infer<typeof reachQuerySchema>;

export const reachedOrganisationSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  standing: standingSchema.nullable(),
  lastSpoken: z.strictObject({ on: dateSchema, kind: z.enum(spokenKinds) }).nullable(),
  /** The organisations it is linked to today, by name. */
  linkedTo: z.array(namedSchema),
});

export type ReachedOrganisation = z.infer<typeof reachedOrganisationSchema>;

export const reachedPageSchema = z.strictObject({
  /** Every organisation that matches, not only this page's. */
  total: count,
  organisations: z.array(reachedOrganisationSchema),
  nextCursor: z.string().nullable(),
});

export type ReachedPage = z.infer<typeof reachedPageSchema>;

const base = {
  audience: 'console',
  module: 'crm',
  permission: 'crm.records.read',
  scope: 'tenant',
  method: 'GET',
} as const;

export const getReach = defineRoute({
  ...base,
  path: '/console/crm/reach',
  summary: 'Read when you last spoke to each group of organisations, and how they are linked',
  responses: { 200: reachSchema },
});

export const listReachedOrganisations = defineRoute({
  ...base,
  path: '/console/crm/reach/organisations',
  summary: 'List the organisations behind a figure, those least recently spoken to first',
  query: reachQuerySchema.extend({ cursor: cursorSchema.optional() }).strict(),
  responses: { 200: reachedPageSchema },
});
