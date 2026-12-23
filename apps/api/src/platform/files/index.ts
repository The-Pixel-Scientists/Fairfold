// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The file service (ADR 0047, ADR 0030): the scanner, the object store and
// the operations a handler uses, bound to one request. Only this folder
// imports the signer's code or reads the storage keys.

import { cachedVersion, scan, signatureVersion } from './clamd.ts';
import { jobCopies, type JobCopies } from './job-copy.ts';
import { jobOutputs, type JobOutputs } from './job-output.ts';
import { jobFiles, type JobFiles } from './job-read.ts';
import { publicFiles, type PublicFiles } from './public-read.ts';
import type { FileSettings } from './settings.ts';
import { sendJobOutput, sendStoredFile } from './send.ts';
import { createSlots } from './slots.ts';
import { createStore } from './store.ts';
import {
  createRemovalStorage,
  createScannerStorage,
  createStorage,
  type Storage,
} from './storage.ts';
import type { RecheckDependencies } from './recheck.ts';
import type { SweepStorage } from './sweep.ts';
import type { FileService } from './types.ts';
import { deleteWithheld } from './withhold.ts';

export { loadFileSettings, type FileSettings } from './settings.ts';
export { createScannerStorage, createStorage } from './storage.ts';
export { uploadGate, type Admission, type UploadGate } from './upload-gate.ts';
export type {
  FileReply,
  FileRequest,
  FileService,
  RequestFiles,
  StoreInput,
  StoreResult,
} from './types.ts';

export function createFileService(
  settings: FileSettings,
  storage: Storage = createStorage(settings.storage),
  scanner: Storage = createScannerStorage(settings.storage),
): FileService {
  const slots = createSlots(settings.maxStores);
  const version = cachedVersion(() => signatureVersion(settings.clamd));
  const scanBytes = (bytes: Uint8Array) => scan(settings.clamd, bytes);
  const store = createStore({ storage, scan: scanBytes, slots, version });
  const sending = { storage, scanner, scan: scanBytes, version, slots };
  return (request) => ({
    store: (input) => store(request, input),
    send: (fileId, options) => sendStoredFile(sending, request, fileId, options),
    sendOutput: (fileId) => sendJobOutput(sending, request, fileId),
    deleteWithheld: (fileId) => deleteWithheld(request, fileId),
  });
}

export {
  jobOutputs,
  type JobOutput,
  type JobOutputDependencies,
  type JobOutputs,
} from './job-output.ts';
export { jobCopies, type JobCopies } from './job-copy.ts';
export { downloadJobFileHandler } from './download.ts';
export { jobFiles, type JobFileDependencies, type JobFiles } from './job-read.ts';
export { recheckTenant, type RecheckCounts, type RecheckDependencies } from './recheck.ts';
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
  return jobFiles({
    storage: createStorage(settings.storage, fetchImpl),
    scan: (bytes) => scan(settings.clamd, bytes),
    version: cachedVersion(() => signatureVersion(settings.clamd)),
  });
}

/** What a job keeps its output file with: the write key and clamd, for insight's publication job. */
export function createJobOutputs(
  settings: FileSettings,
  fetchImpl: typeof fetch = fetch,
): JobOutputs {
  return jobOutputs({
    storage: createStorage(settings.storage, fetchImpl),
    scan: (bytes) => scan(settings.clamd, bytes),
    version: cachedVersion(() => signatureVersion(settings.clamd)),
  });
}

/** What a job stores a copied file's bytes with: the write key, for passport's document copy job. */
export const createJobCopies = (
  settings: FileSettings,
  fetchImpl: typeof fetch = fetch,
): JobCopies => jobCopies(createStorage(settings.storage, fetchImpl));

/** What the worker's tenant files job uses: the removal, scanner and write keys, and clamd. */
export type FilesJobDependencies = SweepStorage & RecheckDependencies;

export function createFilesJob(
  settings: FileSettings,
  fetchImpl: typeof fetch = fetch,
): FilesJobDependencies {
  return {
    removal: createRemovalStorage(settings.storage, fetchImpl),
    scanner: createScannerStorage(settings.storage, fetchImpl),
    restore: createStorage(settings.storage, fetchImpl),
    scan: (bytes) => scan(settings.clamd, bytes),
    version: cachedVersion(() => signatureVersion(settings.clamd)),
  };
}
export type { Verdict } from './clamd.ts';
