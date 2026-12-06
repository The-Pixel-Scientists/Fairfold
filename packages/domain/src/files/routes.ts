// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The file download route for a job's output (ADR 0009, "Jobs that act for a
// user"; ADR 0047). A subject access export, an audit log export and the
// other files a job makes for one member are downloaded here. Only the
// member who asked for the file downloads it, while its request is ready and
// unexpired and they still hold the permission it was made under. Anyone
// else, and any other file, gets the same 404. Every download is audited.

import { z } from 'zod';

import { idSchema } from '../id.ts';
import { defineRoute } from '../api/route.ts';
import { jobOutputTypes } from './types.ts';

export const downloadJobFile = defineRoute({
  method: 'GET',
  path: '/console/files/:fileId',
  audience: 'console',
  module: 'platform',
  permission: 'platform.files.download',
  scope: 'tenant',
  summary: 'Download a file a job made for you, recording the read',
  params: z.strictObject({ fileId: idSchema }),
  responses: { 200: { raw: jobOutputTypes } },
});

export const fileRoutes = { downloadJobFile } as const;
