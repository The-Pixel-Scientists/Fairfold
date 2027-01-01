// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Route contracts and the apps' API client: the `/api` subpath of the domain package.

import '../jitless/index.ts';

export {
  isProjectedAnswersSchema,
  projectedAnswers,
  projectedAnswersSchemas,
  type ProjectedAnswers,
} from './answers/projection.ts';
export {
  apiBasePath,
  call,
  upload,
  type CallInput,
  type CallOptions,
  type CallResult,
  type Fetch,
  type UploadFile,
  type UploadInput,
  type UploadOptions,
  type UploadRequest,
  type UploadSignal,
} from './call.ts';
export { isOutside, NAME_WITHHELD, withholdsNames, type OutsideCaller } from './outside-caller.ts';
export type { Proposable, ProposedRecord, ProposedValues } from './proposal.ts';
export { uploadInParts, type SliceableFile, type UploadInPartsOptions } from './upload-parts.ts';
export { rawUploadRequestBody } from './json-schema.ts';
export {
  fieldProblemSchema,
  idempotencyProblems,
  ProblemError,
  problemSchema,
  problemTypes,
  staleProblem,
  type Problem,
  type ProblemType,
} from './problem.ts';
export {
  authSessions,
  neverProposed,
  PROPOSAL_REASON,
  TOOL_NAME,
  type AuthSession,
} from './access-rules.ts';
export {
  audiences,
  checkRoute,
  clientChange,
  clientReach,
  defineRoute,
  idempotencyHeadersSchema,
  idempotencyKeyHeader,
  idempotencyKeySchema,
  inboundMailBodySchema,
  INBOUND_MAIL_MAX_BYTES,
  methods,
  clientTokenBodySchema,
  clientTokenSchema,
  oneClickUnsubscribeBodySchema,
  openedAtHeader,
  openedAtHeadersSchema,
  saveIdHeader,
  unansweredSavesHeader,
  outsideCeilings,
  proposalName,
  proposalOf,
  uncheckedProblems,
  toolName,
  toolReach,
  type Audience,
  type ClientToken,
  type ClientTokenBody,
  type InboundMailBody,
  type JsonRouteContract,
  type MemberRoute,
  type Method,
  type Outside,
  type OutsideCeiling,
  type Proposes,
  type RouteContract,
  type UploadRouteContract,
} from './route.ts';
export {
  isRawBody,
  rawContentTypes,
  rawUploadContentType,
  type RawBody,
  type RawContentType,
  type RawUploadBody,
  type RequestBody,
  type ResponseBody,
} from './schema-rules.ts';
