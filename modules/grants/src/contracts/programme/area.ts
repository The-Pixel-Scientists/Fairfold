// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a programme funds (migration 0531, ADR 0116): in words, and as UK
// postcode areas (NE) or districts (DH1). Both are published while the
// programme has an open round, so a visitor can see whether it fits before
// signing in. Neither stops an application: the form's own eligibility
// questions do that.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { formatNumber, inOurWords } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { MAX_AREA_WORDS } from '../public/checks.ts';
import { isPostcodePlace, MAX_AREA_POSTCODES } from '../public/postcodes.ts';
import { programmeMessages, says } from './messages.ts';

export const areaMessages = {
  tooLong: () => `Keep it to ${formatNumber(MAX_AREA_WORDS)} characters.`,
  place: 'Use the start of a UK postcode, like NE or DH1, with a comma between each.',
  tooMany: () => `List up to ${formatNumber(MAX_AREA_POSTCODES)} postcode areas and districts.`,
  words: 'Say in words where these postcodes are, for applicants to read.',
} as const;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

export const programmeAreaInputSchema = z
  .strictObject({
    /** Shown to applicants. Empty says nothing about where. */
    words: z
      .string()
      .trim()
      .refine((value) => value.length <= MAX_AREA_WORDS, { error: areaMessages.tooLong })
      .refine((value) => !HIDDEN.test(value), says(programmeMessages.hiddenCharacters)),
    /** Areas and districts, in capitals. None asks nobody for a postcode. */
    postcodes: z
      .array(z.string())
      .max(MAX_AREA_POSTCODES, { error: areaMessages.tooMany, abort: true })
      .refine((places) => places.every(isPostcodePlace), {
        ...inOurWords(areaMessages.place),
        abort: true,
      })
      .refine(
        (places) => new Set(places).size === places.length,
        says(programmeMessages.listedOnce),
      ),
  })
  .refine(({ words, postcodes }) => postcodes.length === 0 || words !== '', {
    ...inOurWords(areaMessages.words),
    path: ['words'],
  });

export type ProgrammeAreaInput = z.infer<typeof programmeAreaInputSchema>;

export const programmeAreaSchema = z.object({
  words: z.string(),
  postcodes: z.array(z.string()),
  /** Null until it is first written. */
  updatedAt: z.iso.datetime().nullable(),
});

export type ProgrammeArea = z.infer<typeof programmeAreaSchema>;

const area = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
  path: '/console/programmes/:programmeId/area',
  params: z.strictObject({ programmeId: idSchema }),
  responses: { 200: programmeAreaSchema },
} as const;

export const getProgrammeArea = defineRoute({
  ...area,
  method: 'GET',
  summary: 'Read where a programme funds',
});

export const saveProgrammeArea = defineRoute({
  ...area,
  method: 'PUT',
  refusesStale: true,
  summary: 'Say where a programme funds, for applicants to read before they sign in',
  body: programmeAreaInputSchema,
});

export const programmeAreaRoutes = { getProgrammeArea, saveProgrammeArea } as const;
