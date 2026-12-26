// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The file service (ADR 0047, ADR 0030): the scanner, the object store and
// the operations a handler uses, bound to one request. Only this folder
// imports the signer's code or reads the storage keys.

import type { JobSender } from '@pixel-scientists/db/jobs';

import { cachedVersion, scan, scanStream, signatureVersion, type Verdict } from './clamd.ts';
import { jobCopies, type JobCopies } from './job-copy.ts';
import { jobOutputs, type JobOutputs } from './job-output.ts';
import { jobFiles, type JobFiles } from './job-read.ts';
import { publicFiles, type PublicFiles } from './public-read.ts';
import { LARGE_SCAN_TIMEOUT_MS, type ScanStream } from './large.ts';
import type { FileSettings } from './settings.ts';
import { sendJobOutput, sendStoredFile } from './send.ts';
import { createSlots } from './slots.ts';
import { createStore } from './store.ts';
import {
  createRemovalStorage,
  createScannerStorage,
  createStorage,
  createUploadStorage,
  type Storage,
  type UploadStorage,
} from './storage.ts';
import type { RecheckDependencies } from './recheck.ts';
import type { SweepStorage } from './sweep.ts';
import type { FileService } from './types.ts';
import { createUploads } from './uploads.ts';
import type { UploadScanDependencies } from './upload-scan.ts';
import { deleteWithheld } from './withhold.ts';

export { loadFileSettings, type FileSettings } from './settings.ts';
export {
  createScannerStorage,
  createStorage,
  createUploadStorage,
  type UploadStorage,
} from './storage.ts';
export { uploadRoutes, type UploadPlace } from './upload-routes.ts';
export { uploadGate, type Admission, type UploadGate } from './upload-gate.ts';
export type {
  FileReply,
  FileRequest,
  FileService,
  RequestFiles,
  RequestUploads,
  StoreInput,
  StoreResult,
  TakeResult,
  UploadRef,
} from './types.ts';

/**
 * How long a scanner has to say it is still there after a scan it could not
 * finish. The upload's transaction is open and idle meanwhile, and the
 * database closes one idle for 60 seconds.
 */
const STILL_THERE_MS = 3000;

/** What this deployment checks files with. */
interface Scanner {
  /** Whether the operator runs none (ADR 0094). It then passes nothing, and says it is not there. */
  readonly off: boolean;
  readonly scan: (bytes: Uint8Array) => Promise<Verdict>;
  /** For a file too large to hold, with longer to send and scan it. */
  readonly scanStream: ScanStream;
  /** clamd's signature version, kept for a minute, or null if it cannot say. */
  readonly version: () => Promise<number | null>;
  /** The same, always asked of clamd itself, within `timeoutMs`. */
  readonly versionNow: (timeoutMs?: number) => Promise<number | null>;
}

function createScanner({ clamd }: FileSettings): Scanner {
  if (clamd === null) {
    const none = () => Promise.resolve(null);
    const refuse = () => Promise.resolve<Verdict>('error');
    return { off: true, scan: refuse, scanStream: refuse, version: none, versionNow: none };
  }
  return {
    off: false,
    scan: (bytes) => scan(clamd, bytes),
    scanStream: (content) => scanStream(clamd, content, LARGE_SCAN_TIMEOUT_MS),
    version: cachedVersion(() => signatureVersion(clamd)),
    versionNow: (timeoutMs = clamd.timeoutMs) =>
      signatureVersion({ ...clamd, timeoutMs: Math.min(clamd.timeoutMs, timeoutMs) }),
  };
}

export function createFileService(
  settings: FileSettings,
  storage: Storage = createStorage(settings.storage),
  scanner: Storage = createScannerStorage(settings.storage),
  /** What files in parts need: where they wait, and the queue their scan goes on. */
  parts: { readonly storage?: UploadStorage; readonly jobs?: JobSender } = {},
): FileService {
  const slots = createSlots(settings.maxStores);
  const check = createScanner(settings);
  const store = createStore({
    storage,
    scan: check.scan,
    scannerOff: check.off,
    slots,
    version: check.version,
    versionNow: () => check.versionNow(STILL_THERE_MS),
  });
  const sending = {
    storage,
    scanner,
    scan: check.scan,
    scanStream: check.scanStream,
    scannerOff: check.off,
    version: check.version,
    slots,
  };
  const uploads = createUploads({
    storage: parts.storage ?? createUploadStorage(settings.storage),
    scannerOff: check.off,
    ...(parts.jobs === undefined ? {} : { jobs: parts.jobs }),
  });
  return (request) => ({
    store: (input) => store(request, input),
    send: (fileId, options) => sendStoredFile(sending, request, fileId, options),
    sendOutput: (fileId) => sendJobOutput(sending, request, fileId),
    deleteWithheld: (fileId) => deleteWithheld(request, fileId),
    uploads: {
      begin: (input) => uploads.begin(request, input),
      plan: (ref) => uploads.plan(request, ref),
      sendPart: (ref, bytes) => uploads.sendPart(request, ref, bytes),
      finish: (ref) => uploads.finish(request, ref),
      status: (ref) => uploads.status(request, ref),
      cancel: (ref) => uploads.cancel(request, ref),
      take: (ref) => uploads.take(request, ref),
    },
  });
}

export {
  jobOutputs,
  type JobOutput,
  type JobOutputDependencies,
  type JobOutputs,
} from './job-output.ts';
export { jobCopies, type JobCopies } from './job-copy.ts';
export { downloadJobFileHandler, ownOutput } from './download.ts';
export { jobFiles, type JobFileDependencies, type JobFiles } from './job-read.ts';
export { recheckTenant, type RecheckCounts, type RecheckDependencies } from './recheck.ts';
export { scanUpload, type UploadScanDependencies } from './upload-scan.ts';
export { uploadScanQueue } from './uploads.ts';
export { sweepTenant, type SweepCounts, type SweepStorage } from './sweep.ts';

export { publicFiles, type PublicFiles } from './public-read.ts';

/** What a public page's pictures are read with: the read key alone. */
export function createPublicFiles(
  settings: FileSettings,
  fetchImpl: typeof fetch = fetch,
): PublicFiles {
  return publicFiles(createStorage(settings.storage, fetchImpl));
}

/** What a job reads a clean file with: the read key and clamd, for crm's import parse job. */
export function createJobFiles(settings: FileSettings, fetchImpl: typeof fetch = fetch): JobFiles {
  const { scan, version } = createScanner(settings);
  return jobFiles({ storage: createStorage(settings.storage, fetchImpl), scan, version });
}

/** What a job keeps its output file with: the write key and clamd, for insight's publication job. */
export function createJobOutputs(
  settings: FileSettings,
  fetchImpl: typeof fetch = fetch,
): JobOutputs {
  const { scan, version, off } = createScanner(settings);
  return jobOutputs({
    storage: createStorage(settings.storage, fetchImpl),
    scan,
    version,
    scannerOff: off,
  });
}

/** What a job stores a copied file's bytes with: the write key, for passport's document copy job. */
export const createJobCopies = (
  settings: FileSettings,
  fetchImpl: typeof fetch = fetch,
): JobCopies => jobCopies(createStorage(settings.storage, fetchImpl));

/** What the worker's tenant files job uses: the removal, scanner and write keys, and clamd. */
export type FilesJobDependencies = SweepStorage & RecheckDependencies & UploadScanDependencies;

export function createFilesJob(
  settings: FileSettings,
  fetchImpl: typeof fetch = fetch,
): FilesJobDependencies {
  const { scan, scanStream, version, versionNow } = createScanner(settings);
  return {
    removal: createRemovalStorage(settings.storage, fetchImpl),
    scanner: createScannerStorage(settings.storage, fetchImpl),
    restore: createStorage(settings.storage, fetchImpl),
    uploads: createUploadStorage(settings.storage, fetchImpl),
    scanStream,
    scan,
    version,
    versionNow: () => versionNow(),
  };
}
export type { Verdict } from './clamd.ts';
export { contentDisposition } from './send.ts';
