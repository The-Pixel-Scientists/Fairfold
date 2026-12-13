// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The register of interests: what a person has declared, in the
// organisation's own word for the kind of interest. An interest that no
// longer holds is ended, not removed, so the register shows what was known
// when a decision was made. Removing is for an entry made in error.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import { dateSchema, line, paragraphs, timestampSchema } from './schemas.ts';

/** Offered when recording an interest. Any other word is as good. */
export const suggestedInterestNatures = [
  'Financial',
  'Employment',
  'Family or close relationship',
  'Role with another organisation',
  'Gift or hospitality',
] as const;

const entry = {
  nature: line(100, governanceMessages.nature),
  summary: paragraphs(2000).refine(
    (value) => value !== '',
    says(governanceMessages.interestSummary),
  ),
  declaredOn: dateSchema,
  endedOn: dateSchema.nullable(),
  /** The organisation the interest is in, where it is in one: votes on decisions about it are checked. */
  organisationId: idSchema.nullable().default(null),
};

/** ISO dates compare as text. */
const inOrder = ({ declaredOn, endedOn }: { declaredOn: string; endedOn: string | null }) =>
  endedOn === null || endedOn >= declaredOn;
const endProblem = { ...says(governanceMessages.interestEnd), path: ['endedOn'] };

/** Recording an interest a person has declared. */
export const interestInputSchema = z
  .strictObject({ personId: idSchema, ...entry })
  .refine(inOrder, endProblem);

export type InterestInput = z.infer<typeof interestInputSchema>;

/** An interest stays with its person. */
export const interestUpdateSchema = z.strictObject(entry).refine(inOrder, endProblem);

export type InterestUpdate = z.infer<typeof interestUpdateSchema>;

export const interestSchema = z.object({
  id: idSchema,
  personId: idSchema,
  /** Null for a person with no name on record, or whose record was erased. */
  personName: z.string().nullable(),
  nature: z.string(),
  summary: z.string(),
  declaredOn: dateSchema,
  endedOn: dateSchema.nullable(),
  organisationId: idSchema.nullable(),
  /** Null where there is no organisation, or its record is gone. */
  organisationName: z.string().nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Interest = z.infer<typeof interestSchema>;

/** The register: interests that still hold first, then ended ones, latest first. */
export const interestListSchema = z.object({ interests: z.array(interestSchema) });

export type InterestList = z.infer<typeof interestListSchema>;
