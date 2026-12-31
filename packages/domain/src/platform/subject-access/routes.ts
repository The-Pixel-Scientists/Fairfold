// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Subject access and erasure requests (E3, ADR 0027). Each request is a
// job: it answers 202 with the request's id, and a status route reads it.
// Both requests are idempotent and need step-up. The file a subject access
// request makes is downloaded through the file download route, or as a
// document a person can read.

import { z } from 'zod';

import { defineRoute } from '../../api/route.ts';
import { idSchema } from '../../id.ts';
import {
  contactGrantsSchema,
  erasureRequestSchema,
  erasureStatusSchema,
  personErasurePreviewSchema,
} from './erasure.ts';
import {
  jobRequestSchema,
  requestAcceptedSchema,
  requestParamsSchema,
  subjectAccessRequestSchema,
} from './schemas.ts';

const subjectAccess = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.subject_access.request',
  scope: 'tenant',
} as const;

const erasure = { ...subjectAccess, permission: 'platform.erasure.request' } as const;

export const requestSubjectAccess = defineRoute({
  ...subjectAccess,
  method: 'POST',
  path: '/console/subject-access-requests',
  stepUp: true,
  idempotent: true,
  summary: "Ask for an export of one person's data, made as a file by a job",
  body: subjectAccessRequestSchema,
  responses: { 202: requestAcceptedSchema },
});

/** Only the member who asked reads it; any other member gets 404. */
export const readSubjectAccessRequest = defineRoute({
  ...subjectAccess,
  method: 'GET',
  path: '/console/subject-access-requests/:requestId',
  summary: 'Read the status of a subject access request you made, with its file once ready',
  params: requestParamsSchema,
  responses: { 200: jobRequestSchema },
});

/**
 * The same file, as a document to read, check and send. It answers whoever
 * may download the file itself, and anyone else gets the same 404.
 */
export const readSubjectAccessDocument = defineRoute({
  method: 'GET',
  path: '/console/files/:fileId/document',
  audience: 'console',
  module: 'platform',
  permission: 'platform.files.download',
  scope: 'tenant',
  summary: "Download a person's data you asked for as a Word document, recording the read",
  params: z.strictObject({ fileId: idSchema }),
  responses: {
    200: { raw: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'] },
  },
});

export const requestErasure = defineRoute({
  ...erasure,
  method: 'POST',
  path: '/console/erasure-requests',
  stepUp: true,
  idempotent: true,
  summary: "Ask to erase one party's personal data, with a reason and confirmation",
  body: erasureRequestSchema,
  responses: { 202: requestAcceptedSchema },
});

/** Members with the erasure permission in the tenant read it; anyone else gets 404. */
export const readErasureRequest = defineRoute({
  ...erasure,
  method: 'GET',
  path: '/console/erasure-requests/:requestId',
  summary: 'Read the status of an erasure request, with counts by table once done',
  params: requestParamsSchema,
  responses: { 200: erasureStatusSchema },
});

/** Read before anybody confirms. An organisation, an erased person and an unknown id all get 404. */
export const readErasurePreview = defineRoute({
  ...erasure,
  method: 'GET',
  path: '/console/people/:personId/erasure-preview',
  summary:
    'Read what would stop an erasure of a person, what it leaves and which requests are open',
  params: z.strictObject({ personId: idSchema }),
  responses: { 200: personErasurePreviewSchema },
});

/** Read before a person is erased, so somebody takes their grants over first (#1127). */
export const readContactGrants = defineRoute({
  ...erasure,
  method: 'GET',
  path: '/console/people/:personId/live-grants',
  summary: 'List the grants not closed that a person is the contact for, before erasing them',
  params: z.strictObject({ personId: idSchema }),
  responses: { 200: contactGrantsSchema },
});

export const subjectAccessRoutes = {
  requestSubjectAccess,
  readSubjectAccessRequest,
  readSubjectAccessDocument,
  requestErasure,
  readErasureRequest,
  readErasurePreview,
  readContactGrants,
} as const;
