// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The database package's public entry point. trustedTenantId() is left out
// on purpose: only the trusted tenant sources may create a TenantId.

export type {
  Expression,
  ExpressionBuilder,
  Generated,
  Kysely,
  StringReference,
  Transaction,
} from 'kysely';

export {
  insertAuditEvent,
  type AuditChanges,
  type EarlierValues,
  type AuditEventRow,
  type FieldChange,
} from './audit.ts';
export {
  answersAtOrBelow,
  answerCells,
  answersShown,
  classifyAnswers,
  pinnedDefinitions,
  type ClassifiedAnswer,
} from './classification-answers.ts';
export { customChoicesHeld, type ChoiceHeld } from './custom-choices.ts';
export {
  CLIENT_ROLES,
  createDatabase,
  type ClientRole,
  type DatabaseLog,
  type DatabaseSettings,
  type DatabaseTls,
} from './database.ts';
export { DEMO_MARK, isDemoDatabase } from './demo.ts';
export { tenantRoleRows, type TenantRoleRow } from './tenant-roles.ts';
export {
  lockLastChange,
  lockSettingsChange,
  lockTenantChange,
  theMember,
  type CheckedTable,
  type SettingsTable,
} from './last-change.ts';
export { setLocalLockTimeout } from './lock-timeout.ts';
export { nameLikeness, nameMatches } from './name-search.ts';
export { offlineDatabase, offlineTransaction } from './offline.ts';
export {
  chargeRateLimits,
  EMAIL_SCOPES,
  refundSignIn,
  SIGN_IN_SCOPES,
  signInScopes,
  type RateLimitCharge,
  type RateLimitClient,
  type RateLimitScope,
} from './rate-limits.ts';
export { asMailLogger, asOperator, asWarehouseReader, withOperator } from './operator.ts';
export { recordNames, type IdsByField, type NamesByField } from './record-names.ts';
export { recordsByPurpose, recordsOfProcessing } from './records-of-processing.ts';
export { attempt } from './savepoint.ts';
export { moveRows, type PartyColumn } from './move-rows.ts';
export { figureGroups, figuresOn, type RecordFigures } from './figures.ts';
export { funderDays, funderFormats, funderToday } from './funder-day.ts';
export { drawSample, randomSeed, rankOf } from './sample.ts';
export { sessionContext, touchSession, type SessionContextRow } from './sessions.ts';
export { isLoopbackHost, readSecret, readSetting, type Env } from './settings.ts';
export {
  allowLongWaits,
  currentTenant,
  markPartyImport,
  nameApiClient,
  nameSessionToken,
  TenantLeakError,
  withTenant,
  type MemberSource,
  type TenantId,
} from './tenant-context.ts';
export {
  createTenant,
  currentRestore,
  publicTenant,
  publicPortalCss,
  publicTenantLogo,
  sessionMemberships,
  type PublicTenantRow,
  type Restore,
  type SessionMembership,
  withTenantAt,
} from './tenant-functions.ts';
