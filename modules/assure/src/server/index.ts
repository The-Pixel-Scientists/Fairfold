// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The assure module's server entry point (ADR 0016). `registryHandlers`
// serves the lookup routes, and `registryRefresh` is the handler of the
// `assure.registry_refresh` queue (REFRESH_QUEUE), both for
// apps/api/src/modules.ts and the worker alone: apps/api defines the queue
// and passes in what sends to it. `assureSubjectData` and `assureErasure`
// serve subject access and erasure, and run whether or not a tenant has the
// module on. `readRegistryKeys` and `createRegistryAdapters` build the
// adapters at start-up, and `registersOff` names the registers a deployment
// cannot reach. `screeningHandlers` serves the screening and match routes,
// `screeningJob` is the handler of the `assure.screening` queue (SCREENING_QUEUE),
// `submissionSubscriber` of the event queue's submission events (wired
// through defineEventHandler('assure', ...)) and
// `sanctionsListRefresh` of the daily list download, all for apps/api alone,
// as `registerRefresh` is for the Scottish and Northern Irish charity registers.
// `templateHandlers` and `responseHandlers` serve the checklist routes,
// `duplicateHandlers` the duplicate flag routes and `visitHandlers` the
// monitoring visit routes and `riskHandlers` the risk signal, rating and
// check queue routes. `uploadedFile`, `isVisitEvidence` and `isChecklistFile`
// serve the visit and checklist file routes, which apps/api answers with the
// file service. `assureRepoint` is assure's entry in the party
// re-point registry, registered whether or not a tenant has assure on, and
// `closeMergedFlags` closes a merged party's open duplicate flags, and
// `reopenMergedFlags` reopens them when the merge is undone. `matchCountsOf` is
// for apps/api alone, which tells Payments how a payee's matches stand.

export {
  createRegistryAdapters,
  readRegisterUrls,
  readRegistryKeys,
  REGISTER_URLS,
  registerRefresh,
  registersOff,
  REFRESH_QUEUE,
  registryHandlers,
  registryRefresh,
  type QueueRefresh,
  type RefreshAuditEvent,
  type RefreshDependencies,
  type RefreshFailureCode,
  type RefreshJob,
  type RegisterDependencies,
  type RegisterUrls,
  type RegistryAdapters,
  type RegistryContext,
  type RegistryDependencies,
  type RegistryKeys,
} from './registries/index.ts';
export {
  LIST_URL,
  matchCountsOf,
  readListUrl,
  sanctionsListRefresh,
  SCREENING_QUEUE,
  screeningHandlers,
  screeningJob,
  submissionSubscriber,
  type Fetcher as ListFetcher,
  type IngestDependencies,
  type IngestFailureCode,
  type IngestJob,
  type InTransaction,
  type MatchFound,
  type PartyName,
  type PartyReader,
  type RunAuditEvent,
  type ScreeningContext,
  type ScreeningDependencies,
  type ScreeningFailureCode,
  type ScreeningJob,
  type ScreeningRouteDependencies,
  type SubmissionDependencies,
  type SubmissionJob,
} from './screening/index.ts';
export {
  isChecklistFile,
  isVisitEvidence,
  responseHandlers,
  templateHandlers,
  uploadedFile,
  type Applicant,
  type ChecklistContext,
  type ChecklistDependencies,
} from './checklists/index.ts';
export {
  duplicateHandlers,
  type DuplicateContext,
  type DuplicateDependencies,
  type NamedParty,
} from './duplicates/index.ts';
export {
  openFollowUps,
  VISIT_KIND,
  visitCalendar,
  visitFieldSource,
  visitHandlers,
  visitProposal,
  type VisitDependencies,
} from './visits/index.ts';
export {
  riskHandlers,
  type ApplicationFacts,
  type Report as OverdueReport,
  type RiskDependencies,
} from './risk/index.ts';
export { assureErasure } from './erasure.ts';
export { assureRepoint, closeMergedFlags, reopenMergedFlags } from './party-repoint.ts';
export { assureSubjectData } from './subject-data.ts';
export { assureWarehouse } from './warehouse.ts';
