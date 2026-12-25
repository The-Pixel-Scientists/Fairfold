// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's set-up as a file (./file.ts): read one programme's, or make a
// new draft programme from one. Both need `grants.programmes.manage`, as the
// rest of programme set-up does. An import writes every configuration
// version and audit event that making the same programme by hand would.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { programmeFileSchema, programmeImportSchema } from './file.ts';

const manage = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
} as const;

export const exportProgrammeFile = defineRoute({
  ...manage,
  params: z.strictObject({ programmeId: idSchema }),
  /**
   * The business case, and what the programme holds in the funder's own
   * fields, are a funder's own thinking, so each goes only where it is asked for.
   */
  query: z.strictObject({ case: z.stringbool().optional(), values: z.stringbool().optional() }),
  method: 'GET',
  path: '/console/programmes/:programmeId/file',
  summary: "Read a programme's set-up as a file, to import into another programme",
  responses: { 200: programmeFileSchema },
});

export const importProgrammeFile = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/programme-files',
  summary: 'Make a new draft programme from a set-up file',
  body: programmeFileSchema,
  responses: { 201: programmeImportSchema },
});

export const programmeFileRoutes = { exportProgrammeFile, importProgrammeFile } as const;
