// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Platform file contracts (ADR 0047): the `/files` subpath of the domain package.

import '../jitless/index.ts';

export {
  MAX_UPLOAD_BODIES_AT_ONCE,
  uploadBuckets,
  uploadCharge,
  uploadLimitMessage,
  uploadLimits,
  type UploadBucket,
  type UploadLimit,
} from './limits.ts';
export { exampleDocument } from './example.ts';
export {
  fileNameMessages,
  fileRefusalMessages,
  fileRefusals,
  fileWithheldMessages,
  type FileRefusal,
  scannerAwayMessage,
  scannerOffMessages,
} from './messages.ts';
export {
  decodeFileNameHeader,
  encodeFileNameHeader,
  fileNameHeader,
  fileNameMatchesType,
  fileTypeOfName,
  fileNameSchema,
  MAX_FILE_NAME_LENGTH,
} from './name.ts';
export {
  canChangeScanState,
  needsRescan,
  scanStateChanges,
  SIGNATURE_VERSION_TTL_SECONDS,
  signatureVersionSchema,
} from './scan.ts';
export {
  SNIFF_WINDOW_BYTES,
  sniffFileType,
  sniffLargeFileType,
  sniffStoredFileType,
} from './sniff.ts';
export {
  fileTypeExtensions,
  fileTypeLabels,
  fileTypes,
  importFileTypes,
  jobOutputTypes,
  largestOfType,
  MAX_FILE_BYTES,
  MAX_FILES_PER_FIELD,
  MAX_LARGE_FILE_BYTES,
  MAX_ZIPPED_FILE_BYTES,
  storedFileTypes,
  UPLOAD_PART_BYTES,
  type FileType,
  type ImportFileType,
  type JobOutputType,
  type StoredFileType,
} from './types.ts';
export {
  cleanPicture,
  MAX_PICTURE_SIDE,
  pictureTypes,
  type CleanPicture,
  type PictureType,
} from './picture.ts';
export { downloadJobFile, fileRoutes } from './routes.ts';
export {
  beginUploadBodySchema,
  largeUploadRoutes,
  partCount,
  partLength,
  uploadPlanSchema,
  uploadRefusals,
  uploadRefusalMessages,
  uploadStates,
  uploadStatusSchema,
  type UploadPlan,
  type UploadRefusal,
  type UploadState,
  type UploadStatus,
} from './large.ts';
export {
  fileViewSchema,
  isDownloadable,
  scanStateLabels,
  scanStates,
  type FileView,
  type ScanState,
} from './view.ts';
