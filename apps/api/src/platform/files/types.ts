// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a handler sees of the file service (ADR 0047), and the rows it reads.

import type { Readable } from 'node:stream';

import type {
  FileRefusal,
  FileType,
  FileView,
  JobOutputType,
  StoredFileType,
  UploadPlan,
  UploadRefusal,
  UploadStatus,
} from '@pixel-scientists/domain/files';

import type { RequestAudit } from '../../context.ts';
import type { TenantTransaction } from '../../database.ts';

export interface StoreInput {
  /** The name the person chose, from the `File-Name` header. Checked again here. */
  readonly name: string;
  readonly bytes: Uint8Array;
  /**
   * The types this record takes. A file of another type is refused, so text/csv is stored only
   * for a caller that names it: an import, never an attachment.
   */
  readonly allowedTypes: readonly StoredFileType[];
  /** At most the platform's 10 MiB. */
  readonly maxBytes: number;
}

/** A clean, stored file, or the reason it was not taken. */
export type StoreResult = { readonly file: FileView } | { readonly refusal: FileRefusal };

/** An upload in parts, and what it is for: a module's own words and ids for the record, such as a question on an application. */
export interface UploadRef {
  readonly uploadId: string;
  readonly target: string;
}

export interface BeginInput {
  readonly name: string;
  /** The whole file's size, more than the platform's 10 MiB for one request. */
  readonly bytes: number;
  readonly allowedTypes: readonly FileType[];
  /** At most the platform's 100 MiB. */
  readonly maxBytes: number;
  readonly target: string;
}

/** A clean file sent in parts, ready to attach, or the reason it was not taken. */
export type TakeResult =
  { readonly file: FileView } | { readonly refusal: FileRefusal | UploadRefusal };

/** Files of more than 10 MiB, sent in parts and scanned by the worker (ADR 0065). */
export interface RequestUploads {
  begin(
    input: BeginInput,
  ): Promise<{ readonly plan: UploadPlan } | { readonly refusal: FileRefusal }>;
  /** The plan again, for a begin that is asked twice. */
  plan(ref: UploadRef): Promise<UploadPlan>;
  sendPart(ref: UploadRef & { readonly partId: string }, bytes: Uint8Array): Promise<UploadStatus>;
  finish(ref: UploadRef): Promise<UploadStatus>;
  status(ref: UploadRef): Promise<UploadStatus>;
  cancel(ref: UploadRef): Promise<void>;
  /** A file that passed its scan, to link to its record in this transaction. A 409 while it is still being checked. */
  take(
    ref: UploadRef & { readonly allowedTypes: readonly FileType[]; readonly maxBytes: number },
  ): Promise<TakeResult>;
}

/** A raw route's answer: the file's bytes, streamed, with the headers that stop a browser running it. */
export interface FileReply<T extends FileType | JobOutputType = FileType> {
  readonly type: T;
  readonly body: Readable;
  readonly headers: Readonly<Record<string, string>>;
}

export interface RequestFiles {
  readonly uploads: RequestUploads;
  /** Checks, scans and stores a file in the request's transaction. Throws a 503 when too many stores run. */
  store(input: StoreInput): Promise<StoreResult>;
  /**
   * A clean file of the caller's tenant, as a raw answer. A missing, unclean
   * or other tenant's file is a 404. With `audit`, writes the staff download event.
   */
  send(fileId: string, options: { readonly audit: boolean }): Promise<FileReply>;
  /**
   * A clean job output (JSON or plain text, migration 0118) of the caller's
   * tenant, as a raw answer, never an upload. Writes the staff download
   * event. The caller checks the file is one made for them first.
   */
  sendOutput(fileId: string): Promise<FileReply<JobOutputType>>;
  /**
   * A staff member's deletion of a withheld file (ADR 0030): the file becomes
   * infected with no hash or key, its link stays, and the sweep removes the
   * object. Any other file is a 404. The caller checks the permission first.
   */
  deleteWithheld(fileId: string): Promise<void>;
}

/** What the service needs of the request it serves. */
export interface FileRequest {
  readonly tx: TenantTransaction;
  readonly tenant: string;
  /** The acting membership: who created the file. */
  readonly membershipId: string;
  readonly audit: RequestAudit;
  /** The request's id, which a job it queues carries. */
  readonly requestId?: string;
  /** Runs the work once the request has committed; a failure there answers the request. */
  afterCommit(work: () => Promise<void>): void;
}

/** The service: binds the file operations to one request. */
export type FileService = (request: FileRequest) => RequestFiles;

type Column<S, I = S> = { readonly __select__: S; readonly __insert__: I; readonly __update__: S };

/** app.file (migration 0008) as app_api may reach it. */
export type FileTables = {
  'app.file': {
    tenant_id: string;
    id: Column<string, string | undefined>;
    name: string;
    content_type: string;
    size_bytes: Column<string, number>;
    sha256: Buffer | null;
    storage_key: string | null;
    scan_state: Column<string, undefined>;
    scan_version: number | null;
    linked_at: Date | null;
    erased_at: Date | null;
    job_output: Column<boolean, undefined>;
    updated_by: string | null;
    created_by: string;
    created_at: Column<Date, undefined>;
  };
};
