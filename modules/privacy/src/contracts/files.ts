// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files handed to the person who sent a rights request from the portal
// (migration 0467, ADR 0070). Staff export what is held, check it, and add
// the checked file to the request. The person is emailed that it is waiting
// and downloads it after confirming their sign-in. A request staff logged
// themselves has nobody to hand a file to here.
//
// A file goes 90 days after it was added, and sooner if staff take it back:
// it is a second copy of data that is held elsewhere.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { requestParamsSchema } from './requests.ts';
import { dateSchema, timestampSchema } from './schemas.ts';

/** How long a file waits for the person, as migration 0467's sweep has it. */
export const REQUEST_FILE_DAYS = 90;

/** The most files one request holds at a time. */
export const MAX_REQUEST_FILES = 10;

/** A spreadsheet as well as a document: somebody taking their data elsewhere needs one. */
export const requestFileTypes = fileTypes;

export const requestFileSchema = fileViewSchema.extend({
  /** When the person first downloaded it, or null. */
  openedAt: timestampSchema.nullable(),
  /** The last day it is there to download. */
  until: dateSchema,
});

export type RequestFile = z.infer<typeof requestFileSchema>;

export const requestFileListSchema = z.strictObject({ files: z.array(requestFileSchema) });

const manage = {
  audience: 'console',
  module: 'privacy',
  permission: 'privacy.requests.manage',
  scope: 'tenant',
} as const;

const own = {
  audience: 'portal',
  module: 'privacy',
  permission: 'privacy.requests.send',
  scope: 'own_person',
} as const;

const file = { params: requestParamsSchema.extend({ fileId: idSchema }) } as const;

export const listRequestFiles = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/rights-requests/:requestId/files',
  summary: 'List the files handed to the person who sent a request from the portal',
  params: requestParamsSchema,
  responses: { 200: requestFileListSchema },
});

export const addRequestFile = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/rights-requests/:requestId/files',
  summary: 'Hand a checked file to the person who sent a request, scanned before it is stored',
  params: requestParamsSchema,
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: requestFileSchema },
});

export const downloadRequestFile = defineRoute({
  ...manage,
  ...file,
  method: 'GET',
  path: '/console/rights-requests/:requestId/files/:fileId',
  summary: 'Download a file handed to the person, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const removeRequestFile = defineRoute({
  ...manage,
  ...file,
  method: 'DELETE',
  path: '/console/rights-requests/:requestId/files/:fileId',
  summary: 'Take a file back from the person and delete it',
  responses: { 204: null },
});

export const openPortalRequestFile = defineRoute({
  ...own,
  ...file,
  method: 'POST',
  stepUp: true,
  idempotent: true,
  path: '/portal/rights-requests/:requestId/files/:fileId/opening',
  summary: 'Confirm it is you before you download a file handed to you',
  responses: { 204: null },
});

export const downloadPortalRequestFile = defineRoute({
  ...own,
  ...file,
  method: 'GET',
  stepUp: true,
  path: '/portal/rights-requests/:requestId/files/:fileId',
  summary: 'Download a file handed to you, after confirming it is you',
  responses: { 200: { raw: fileTypes } },
});

export const requestFileRoutes = {
  listRequestFiles,
  addRequestFile,
  downloadRequestFile,
  removeRequestFile,
  openPortalRequestFile,
  downloadPortalRequestFile,
} as const;
