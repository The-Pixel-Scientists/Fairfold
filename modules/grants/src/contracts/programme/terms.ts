// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's standard agreement terms (migration 0575, #736): the words an
// agreement for one of its awards starts from. Staff change them for each
// award, so they are nothing the grantee sees until an agreement is offered.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { MAX_TERMS, standardTermsText } from '../award/routes.ts';

export { MAX_TERMS };

export const programmeTermsInputSchema = z.strictObject({
  /** Empty is none: an agreement then starts empty. */
  terms: standardTermsText,
});

export type ProgrammeTermsInput = z.infer<typeof programmeTermsInputSchema>;

export const programmeTermsSchema = z.object({
  terms: z.string(),
  /** Null until they are first written. */
  updatedAt: z.iso.datetime().nullable(),
});

export type ProgrammeTerms = z.infer<typeof programmeTermsSchema>;

const terms = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
  path: '/console/programmes/:programmeId/terms',
  params: z.strictObject({ programmeId: idSchema }),
  responses: { 200: programmeTermsSchema },
} as const;

export const getProgrammeTerms = defineRoute({
  ...terms,
  method: 'GET',
  summary: "Read the standard terms a programme's agreements start from",
});

export const saveProgrammeTerms = defineRoute({
  ...terms,
  method: 'PUT',
  refusesStale: true,
  summary: "Write the standard terms a programme's agreements start from",
  body: programmeTermsInputSchema,
});

export const programmeTermsRoutes = { getProgrammeTerms, saveProgrammeTerms } as const;
