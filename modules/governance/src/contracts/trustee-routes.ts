// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The trustees' pages in the portal (#394, ADR 0069). Joining takes up an
// invitation. Every other route finds the person by the caller's access,
// and reaches only the groups that person holds an open seat on
// (`own_board`): another group's meeting or decision reads as missing.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { commentInputSchema } from './comments.ts';
import { policyLibrarySchema, policyReadSchema, policyToReadSchema } from './policies.ts';
import {
  joinBoardSchema,
  ownInterestInputSchema,
  ownInterestsSchema,
  trusteeDecisionsQuerySchema,
  trusteeDecisionsSchema,
  trusteeHomeSchema,
  trusteeMeetingSchema,
  trusteeMeetingsQuerySchema,
  trusteeMeetingsSchema,
} from './trustees.ts';

const board = {
  audience: 'portal',
  module: 'governance',
  permission: 'governance.boards.attend',
  scope: 'own_board',
} as const;
const join = { ...board, permission: 'governance.boards.join', scope: 'own_person' } as const;

const meeting = { params: z.strictObject({ meetingId: idSchema }) } as const;
const policy = { params: z.strictObject({ policyId: idSchema }) } as const;

export const joinBoard = defineRoute({
  ...join,
  method: 'POST',
  path: '/portal/board/join',
  summary: "Take up an invitation to the trustees' pages",
  body: joinBoardSchema,
  responses: { 200: z.object({ joined: z.literal(true) }) },
});

export const getTrusteeHome = defineRoute({
  ...board,
  method: 'GET',
  path: '/portal/board',
  summary: "Read the caller's groups, next meetings and what is asked of them",
  responses: { 200: trusteeHomeSchema },
});

export const listTrusteeMeetings = defineRoute({
  ...board,
  method: 'GET',
  path: '/portal/board/meetings',
  summary: "List the meetings of the caller's groups",
  query: trusteeMeetingsQuerySchema,
  responses: { 200: trusteeMeetingsSchema },
});

export const getTrusteeMeeting = defineRoute({
  ...board,
  ...meeting,
  method: 'GET',
  path: '/portal/board/meetings/:meetingId',
  summary: "Read a meeting of one of the caller's groups, with its minutes once approved",
  responses: { 200: trusteeMeetingSchema },
});

export const commentOnTrusteeMeeting = defineRoute({
  ...board,
  ...meeting,
  method: 'POST',
  path: '/portal/board/meetings/:meetingId/comments',
  summary: "Say something about a meeting's papers, where the whole group can read it",
  body: commentInputSchema,
  responses: { 200: trusteeMeetingSchema },
});

export const downloadTrusteePack = defineRoute({
  ...board,
  ...meeting,
  method: 'GET',
  path: '/portal/board/meetings/:meetingId/pack',
  summary: "Download the pack for a meeting of one of the caller's groups",
  responses: { 200: { raw: ['application/pdf'] } },
});

export const listTrusteeDecisions = defineRoute({
  ...board,
  method: 'GET',
  path: '/portal/board/decisions',
  summary: "List the decisions of the caller's groups, latest first",
  query: trusteeDecisionsQuerySchema,
  responses: { 200: trusteeDecisionsSchema },
});

export const getTrusteePolicies = defineRoute({
  ...board,
  method: 'GET',
  path: '/portal/board/policies',
  summary: 'List the policies in force, saying which the caller is asked to read',
  responses: { 200: policyLibrarySchema },
});

export const readTrusteePolicy = defineRoute({
  ...board,
  ...policy,
  method: 'GET',
  path: '/portal/board/policies/:policyId',
  summary: 'Read a policy in force',
  responses: { 200: policyToReadSchema },
});

export const downloadTrusteePolicy = defineRoute({
  ...board,
  ...policy,
  method: 'GET',
  path: '/portal/board/policies/:policyId/file',
  summary: 'Download the file of a policy in force, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const confirmTrusteePolicyRead = defineRoute({
  ...board,
  ...policy,
  method: 'POST',
  path: '/portal/board/policies/:policyId/read',
  summary: 'Say that the caller has read the version in force',
  body: policyReadSchema,
  responses: { 200: policyToReadSchema },
});

export const getTrusteeInterests = defineRoute({
  ...board,
  method: 'GET',
  path: '/portal/board/interests',
  summary: 'Read what the caller has declared, and when they last confirmed it',
  responses: { 200: ownInterestsSchema },
});

export const declareTrusteeInterest = defineRoute({
  ...board,
  method: 'POST',
  path: '/portal/board/interests',
  summary: 'Declare an interest of the caller',
  body: ownInterestInputSchema,
  responses: { 200: ownInterestsSchema },
});

export const endTrusteeInterest = defineRoute({
  ...board,
  params: z.strictObject({ interestId: idSchema }),
  method: 'POST',
  path: '/portal/board/interests/:interestId/end',
  summary: 'End an interest the caller declared, from today',
  responses: { 200: ownInterestsSchema },
});

export const confirmTrusteeInterests = defineRoute({
  ...board,
  method: 'POST',
  path: '/portal/board/interests/confirm',
  summary: 'Confirm that what the register holds about the caller is right',
  responses: { 200: ownInterestsSchema },
});

export const trusteeRoutes = {
  joinBoard,
  getTrusteeHome,
  listTrusteeMeetings,
  getTrusteeMeeting,
  commentOnTrusteeMeeting,
  downloadTrusteePack,
  listTrusteeDecisions,
  getTrusteePolicies,
  readTrusteePolicy,
  downloadTrusteePolicy,
  confirmTrusteePolicyRead,
  getTrusteeInterests,
  declareTrusteeInterest,
  endTrusteeInterest,
  confirmTrusteeInterests,
} as const;
