// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The shared warehouse's model, contributions and snapshot route: the
// `/warehouse` subpath of the domain package.

import '../jitless/index.ts';

export {
  columnSignature,
  dataContractChanges,
  dataContractClasses,
  dataContractProblems,
  defineDataContract,
  publishDataContract,
  type DataContract,
  type DataContractClass,
  type DataContractClasses,
  type DataContractColumn,
  type DataContractTable,
  type PublishedDataContract,
} from './contract.ts';
export {
  contributionProblems,
  dataContracts,
  type DataContractModule,
  type DataContractVersion,
} from './registry.ts';
export {
  warehouseTypes,
  type SourceColumn,
  type WarehouseColumn,
  type WarehouseTable,
  type WarehouseType,
} from './model.ts';
export { ownFieldRows, warehouseOwnFields, type OwnFieldRow } from './own-fields.ts';
export { identifierColumnSchemes } from './shared.ts';
export {
  currentView,
  keepsHistory,
  refColumn,
  starColumns,
  starKey,
  starKinds,
  starName,
  starTables,
  type StarColumn,
  type StarKind,
  type StarSource,
  type StarTable,
} from './star.ts';
export { getWarehouseSnapshot, MAX_SNAPSHOT_BYTES, warehouseRoutes } from './routes.ts';
export {
  archiveWarehouseFeed,
  bigQueryTargetSchema,
  changeFeedSchema,
  changeWarehouseFeed,
  createFeedSchema,
  createWarehouseFeed,
  feedCredentials,
  feedKinds,
  feedMessages,
  feedProblemMessages,
  feedProblems,
  feedRunSchema,
  feedSchedules,
  listWarehouseFeedRuns,
  listWarehouseFeeds,
  MAX_FEEDS,
  postgresTargetSchema,
  runWarehouseFeed,
  warehouseFeedRoutes,
  warehouseFeedSchema,
  warehouseFeedsSchema,
  type BigQueryTarget,
  type ChangeFeed,
  type CreateFeed,
  type FeedCredential,
  type FeedKind,
  type FeedProblem,
  type FeedRun,
  type FeedRunStatus,
  type FeedSchedule,
  type PostgresTarget,
  type WarehouseFeed,
  type WarehouseFeeds,
} from './feeds.ts';
export {
  chooseWarehousePersonalData,
  getWarehousePersonalData,
  personalColumns,
  personalDataInputSchema,
  personalDataMessages,
  personalDataSchema,
  personalTableLabel,
  personalTableNames,
  personalTables,
  warehousePersonalRoutes,
  type PersonalContribution,
  type PersonalRow,
  type PersonalTableName,
  type WarehousePersonalData,
} from './personal.ts';
export {
  warehouseColumns,
  warehouseModelVersion,
  offeredWarehouseTableNames,
  warehouseTableNames,
  warehouseTables,
  type ClassificationLookup,
  type WarehouseContribution,
  type WarehouseRow,
  type WarehouseTableName,
  type WarehouseTableOf,
  type WarehouseTenant,
} from './tables.ts';
