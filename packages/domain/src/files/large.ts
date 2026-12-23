// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending a file of more than 10 MiB (ADR 0065). The browser says what it
// will send, sends it a part at a time, and says when it is done; the worker
// then scans the whole file. Only a file that passed can be attached, by a
// route of the module that owns the record. The module declares the family
// under its own permission and scope, because it decides who may attach what.
//
//   POST   <path>                              begin: the parts to send
//   POST   <path>/:uploadId/parts/:partId/files  send one part
//   POST   <path>/:uploadId/finish             every part is sent: scan it
//   GET    <path>/:uploadId                    where it has got to
//   DELETE <path>/:uploadId                    stop
//
// Paths carry ids only. The name travels in the first request's body and is
// checked as any file's is.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import type { RouteContract } from '../api/route.ts';
import { idSchema } from '../id.ts';
import { fileRefusalMessages } from './messages.ts';
import { fileNameSchema } from './name.ts';
import { MAX_FILE_BYTES, MAX_LARGE_FILE_BYTES, UPLOAD_PART_BYTES } from './types.ts';

/** How many parts a file of `bytes` is sent in. */
export const partCount = (bytes: number): number => Math.ceil(bytes / UPLOAD_PART_BYTES);

/** How long part `index` (from 0) of a file of `bytes` is. */
export const partLength = (bytes: number, index: number): number =>
  Math.min(UPLOAD_PART_BYTES, bytes - index * UPLOAD_PART_BYTES);

export const beginUploadBodySchema = z.strictObject({
  name: fileNameSchema,
  /** The whole file's size. A smaller file goes in one request, to the route that takes one. */
  bytes: z
    .int()
    .min(MAX_FILE_BYTES + 1)
    .max(MAX_LARGE_FILE_BYTES),
});

export const uploadPlanSchema = z.strictObject({
  id: idSchema,
  /** Every part but the last is this long. */
  partBytes: z.literal(UPLOAD_PART_BYTES),
  /** Where each part goes, in order. */
  parts: z.array(idSchema).min(1),
});

export type UploadPlan = z.infer<typeof uploadPlanSchema>;

/** Parts are arriving; the worker has it to scan; it passed and can be attached; it was not taken. */
export const uploadStates = ['receiving', 'checking', 'ready', 'refused'] as const;

export type UploadState = (typeof uploadStates)[number];

export const uploadRefusals = [
  'type_not_allowed',
  'wrong_extension',
  'infected',
  'not_checked',
  'cancelled',
  'abandoned',
] as const;

export type UploadRefusal = (typeof uploadRefusals)[number];

const STOPPED = 'This upload was stopped before it finished. Choose the file again.';

export const uploadRefusalMessages: Readonly<Record<UploadRefusal, string>> = {
  type_not_allowed: fileRefusalMessages.type_not_allowed,
  wrong_extension: fileRefusalMessages.wrong_extension,
  infected: fileRefusalMessages.infected,
  not_checked: fileRefusalMessages.not_checked,
  cancelled: STOPPED,
  abandoned: STOPPED,
};

export const uploadStatusSchema = z.strictObject({
  id: idSchema,
  state: z.enum(uploadStates),
  /** Why it was refused; null in every other state. */
  refusal: z.enum(uploadRefusals).nullable(),
});

export type UploadStatus = z.infer<typeof uploadStatusSchema>;

type Member = Pick<
  Extract<RouteContract, { audience: 'console' | 'portal' }>,
  'audience' | 'module' | 'permission' | 'scope' | 'stepUp'
>;

/**
 * The routes of one place large files are sent to. `path` ends the module's
 * own address for it, such as `/portal/applications/:applicationId/uploads`,
 * and `params` names what it holds.
 */
export function largeUploadRoutes<const M extends Member, P extends z.ZodRawShape>(
  member: M,
  path: string,
  params: P,
) {
  const upload = z.strictObject({ ...params, uploadId: idSchema });
  return {
    beginUpload: defineRoute({
      ...member,
      method: 'POST',
      idempotent: true,
      path,
      summary: 'Begin sending a file of more than 10 MB in parts',
      params: z.strictObject(params),
      body: beginUploadBodySchema,
      responses: { 201: uploadPlanSchema },
    }),
    sendPart: defineRoute({
      ...member,
      method: 'POST',
      path: `${path}/:uploadId/parts/:partId/files`,
      summary: 'Send one part of a large file; sending it again replaces it',
      params: z.strictObject({ ...params, uploadId: idSchema, partId: idSchema }),
      body: { raw: ['application/octet-stream'], maxBytes: UPLOAD_PART_BYTES, part: true },
      responses: { 200: uploadStatusSchema },
    }),
    finishUpload: defineRoute({
      ...member,
      method: 'POST',
      path: `${path}/:uploadId/finish`,
      summary: 'Say every part of a large file is sent, so it is scanned',
      params: upload,
      responses: { 200: uploadStatusSchema },
    }),
    getUpload: defineRoute({
      ...member,
      method: 'GET',
      path: `${path}/:uploadId`,
      summary: 'Read whether a large file has been scanned, and what was found',
      params: upload,
      responses: { 200: uploadStatusSchema },
    }),
    cancelUpload: defineRoute({
      ...member,
      method: 'DELETE',
      path: `${path}/:uploadId`,
      summary: 'Stop sending a large file, and throw away what has arrived',
      params: upload,
      responses: { 204: null },
    }),
  } as const;
}
