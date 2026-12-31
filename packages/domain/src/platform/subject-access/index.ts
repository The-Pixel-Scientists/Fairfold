// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Subject access and erasure contracts: the `/platform/subject-access` subpath
// of the domain package.

import '../../jitless/index.ts';

export type {
  ErasureContribution,
  ErasureHold,
  ErasureSubject,
  SubjectDataContribution,
} from './contribution.ts';
export {
  contactGrantsSchema,
  erasureCountsSchema,
  erasureReasons,
  erasureRequestSchema,
  erasureStatuses,
  erasureStatusSchema,
  type ContactGrants,
  type ErasureCounts,
  type ErasureReason,
  type ErasureRequest,
  type ErasureStatus,
} from './erasure.ts';
export {
  erasureKeptSchema,
  keepBases,
  keepBasisSchema,
  type ErasureKept,
  type KeepBasisId,
} from './keep.ts';
export {
  readContactGrants,
  readErasureRequest,
  readSubjectAccessDocument,
  readSubjectAccessRequest,
  requestErasure,
  requestSubjectAccess,
  subjectAccessRoutes,
} from './routes.ts';
export {
  failureCodeSchema,
  jobRequestSchema,
  jobRequestStatuses,
  requestAcceptedSchema,
  requestParamsSchema,
  shownValueSchema,
  subjectAccessExportSchema,
  subjectAccessRequestSchema,
  subjectAuditEventSchema,
  subjectDataCellSchema,
  subjectDataRowSchema,
  subjectDataSchema,
  subjectFieldIdSchema,
  tableNameSchema,
  type JobRequest,
  type JobRequestStatus,
  type ShownValue,
  type SubjectAccessExport,
  type SubjectAccessRequest,
  type SubjectData,
  type SubjectDataRow,
} from './schemas.ts';
