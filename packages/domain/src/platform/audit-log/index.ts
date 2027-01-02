// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Audit log contracts: the `/platform/audit-log` subpath of the domain package.

import '../../jitless/index.ts';

export { auditActionLabel, auditClientWords, auditWordsWereOnRecord } from './label.ts';
export {
  auditLogRoutes,
  exportAuditEvents,
  listAuditEvents,
  readAuditExport,
  searchAuditEvents,
} from './routes.ts';
export {
  auditCursorSchema,
  auditEventPageSchema,
  auditEventQuerySchema,
  auditEventSchema,
  auditExportFiltersSchema,
  auditSearchEventSchema,
  auditSearchPageSchema,
  auditSearchSchema,
  changedFieldSchema,
  fieldChangeSchema,
  recordHistoryQuerySchema,
  type AuditEvent,
  type AuditEventPage,
  type AuditEventQuery,
  type AuditExportFilters,
  type AuditSearch,
  type AuditSearchEvent,
  type AuditSearchPage,
  type RecordHistoryQuery,
} from './schemas.ts';
export { isViewAction, VIEW_ACTION_PATTERN } from './views.ts';
