// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files sent in parts (ADR 0065), in the request's transaction: begun, sent,
// finished, watched, cancelled and at last attached. Each part goes to
// quarantine/ as it arrives. Finishing puts them together there and queues
// the worker's scan; this process never says such a file is clean, and the
// database refuses it if it tries (migration 0430). An upload is reached only
// by the member who began it, and only at the target it was begun for.

import { randomUUID } from 'node:crypto';

import { defineQueue, sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  fileNameSchema,
  fileTypeOfName,
  largestOfType,
  partCount,
  partLength,
  scannerOffMessages,
  uploadRefusals,
  UPLOAD_PART_BYTES,
  type FileRefusal,
  type FileType,
  type FileView,
  type UploadPlan,
  type UploadRefusal,
  type UploadStatus,
} from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { ApiError } from '../../problems.ts';
import { dropUpload, quarantineKey, type UploadStorage } from './storage.ts';
import type { BeginInput, FileRequest, FileTables, TakeResult, UploadRef } from './types.ts';
import { notFound } from './withhold.ts';

/** The scan of one finished upload (migration 0430). */
export const uploadScanQueue = defineQueue(
  'platform.upload_scan',
  'tenant',
  z.strictObject({ fileId: idSchema }),
);

/** The most uploads one member may have on their way at once. */
export const MAX_OPEN_UPLOADS = 10;

export interface UploadDependencies {
  readonly storage: UploadStorage;
  /** Without one, as in a worker, uploads in parts are not offered. */
  readonly jobs?: JobSender;
  /** Whether the operator runs no scanner, so nothing is taken (ADR 0094). */
  readonly scannerOff?: boolean;
}

export type UploadTables = FileTables & {
  'app.file_upload': {
    tenant_id: string;
    id: string;
    created_by: string;
    target: string;
    storage_upload_id: string;
    part_bytes: number;
    parts: number;
    finished_at: Date | null;
    refusal: string | null;
    created_at: {
      readonly __select__: Date;
      readonly __insert__: undefined;
      readonly __update__: undefined;
    };
  };
  'app.file_upload_part': {
    tenant_id: string;
    id: {
      readonly __select__: string;
      readonly __insert__: undefined;
      readonly __update__: undefined;
    };
    file_id: string;
    part: number;
    etag: string | null;
  };
};

const storageDown = (cause: unknown): ApiError =>
  new ApiError(503, undefined, {
    cause,
    reason: 'storage_unavailable',
    headers: { 'retry-after': '5' },
  });

/** Storage's failure as the answer a person can act on: try again. */
const stored = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch (error) {
    throw storageDown(error);
  }
};

interface OpenUpload {
  readonly id: string;
  readonly storage_upload_id: string;
  readonly parts: number;
  readonly finished_at: Date | null;
  readonly refusal: string | null;
  readonly scan_state: string;
  readonly size_bytes: string;
}

function statusOf(upload: OpenUpload): UploadStatus {
  const refusal = uploadRefusals.find((reason) => reason === upload.refusal) ?? null;
  const id = upload.id;
  if (refusal !== null) return { id, state: 'refused', refusal };
  if (upload.scan_state === 'clean') return { id, state: 'ready', refusal: null };
  // Judged with no reason kept, or withheld since: not a file to attach.
  if (upload.scan_state !== 'pending') return { id, state: 'refused', refusal: 'not_checked' };
  return { id, state: upload.finished_at === null ? 'receiving' : 'checking', refusal: null };
}

export function createUploads(deps: UploadDependencies) {
  const { storage } = deps;
  const tables = (request: FileRequest) => request.tx.$extendTables<UploadTables>();

  /** The caller's own upload at this target, locked, or a 404. */
  async function open(request: FileRequest, { uploadId, target }: UploadRef): Promise<OpenUpload> {
    if (!idSchema.safeParse(uploadId).success) throw notFound('upload_not_found');
    const upload = await tables(request)
      .selectFrom('app.file_upload as u')
      .innerJoin('app.file as f', 'f.id', 'u.id')
      .select([
        'u.id',
        'u.storage_upload_id',
        'u.parts',
        'u.finished_at',
        'u.refusal',
        'f.scan_state',
        'f.size_bytes',
      ])
      .where('u.id', '=', uploadId)
      .where('u.target', '=', target)
      .where('u.created_by', '=', request.membershipId)
      .where('f.erased_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (upload === undefined) throw notFound('upload_not_found');
    return upload;
  }

  const receiving = (upload: OpenUpload): OpenUpload => {
    if (statusOf(upload).state !== 'receiving') {
      throw new ApiError(409, 'This upload has already finished.', { reason: 'upload_finished' });
    }
    return upload;
  };

  async function planOf(request: FileRequest, ref: UploadRef): Promise<UploadPlan> {
    const upload = await open(request, ref);
    const parts = await tables(request)
      .selectFrom('app.file_upload_part')
      .select('id')
      .where('file_id', '=', upload.id)
      .orderBy('part')
      .execute();
    return { id: upload.id, partBytes: UPLOAD_PART_BYTES, parts: parts.map(({ id }) => id) };
  }

  return {
    plan: planOf,

    async begin(
      request: FileRequest,
      input: BeginInput,
    ): Promise<{ readonly plan: UploadPlan } | { readonly refusal: FileRefusal }> {
      if (deps.scannerOff === true) {
        // Not a 503, which a phone or the mail job would keep trying.
        throw new ApiError(400, scannerOffMessages.upload, { reason: 'scanner_off' });
      }
      const name = fileNameSchema.safeParse(input.name);
      if (!name.success) {
        throw new ApiError(400, name.error.issues[0]?.message, { reason: 'bad_file_name' });
      }
      // Held to its name's type now, so a file nobody could take is refused before it is sent.
      const type = fileTypeOfName(name.data);
      if (type === null || !input.allowedTypes.includes(type)) {
        return { refusal: 'type_not_allowed' };
      }
      if (input.bytes > Math.min(input.maxBytes, largestOfType(type))) {
        return { refusal: 'too_large' };
      }
      const db = tables(request);
      const { waiting } = await db
        .selectFrom('app.file_upload as u')
        .innerJoin('app.file as f', 'f.id', 'u.id')
        .select((eb) => eb.fn.countAll<string>().as('waiting'))
        .where('u.created_by', '=', request.membershipId)
        .where('f.scan_state', '=', 'pending')
        .executeTakeFirstOrThrow();
      if (Number(waiting) >= MAX_OPEN_UPLOADS) {
        throw new ApiError(429, 'Wait for your other files to finish, then try again.', {
          reason: 'too_many_uploads',
          headers: { 'retry-after': '60' },
        });
      }

      const id = randomUUID();
      await db
        .insertInto('app.file')
        .values({
          tenant_id: request.tenant,
          id,
          name: name.data,
          content_type: type,
          size_bytes: input.bytes,
          created_by: request.membershipId,
        })
        .execute();
      const upload = await stored(storage.begin(quarantineKey(request.tenant, id)));
      const parts = partCount(input.bytes);
      await db
        .insertInto('app.file_upload')
        .values({
          tenant_id: request.tenant,
          id,
          created_by: request.membershipId,
          target: input.target,
          storage_upload_id: upload,
          part_bytes: UPLOAD_PART_BYTES,
          parts,
        })
        .execute();
      await db
        .insertInto('app.file_upload_part')
        .values(
          Array.from({ length: parts }, (_, index) => ({
            tenant_id: request.tenant,
            file_id: id,
            part: index + 1,
          })),
        )
        .execute();
      return { plan: await planOf(request, { uploadId: id, target: input.target }) };
    },

    async sendPart(
      request: FileRequest,
      ref: UploadRef & { readonly partId: string },
      bytes: Uint8Array,
    ): Promise<UploadStatus> {
      const upload = receiving(await open(request, ref));
      const db = tables(request);
      const part = await db
        .selectFrom('app.file_upload_part')
        .select('part')
        .where('id', '=', ref.partId)
        .where('file_id', '=', upload.id)
        .executeTakeFirst();
      if (part === undefined) throw notFound('part_not_found');
      if (bytes.length !== partLength(Number(upload.size_bytes), part.part - 1)) {
        throw new ApiError(400, 'This part of the file is not the length it should be.', {
          reason: 'bad_part_length',
        });
      }
      const receipt = await stored(
        storage.putPart(
          quarantineKey(request.tenant, upload.id),
          upload.storage_upload_id,
          part.part,
          bytes,
        ),
      );
      await db
        .updateTable('app.file_upload_part')
        .set({ etag: receipt })
        .where('id', '=', ref.partId)
        .execute();
      return statusOf(upload);
    },

    async finish(request: FileRequest, ref: UploadRef): Promise<UploadStatus> {
      const upload = await open(request, ref);
      // Said twice, as after an answer that was lost: where it has got to.
      if (upload.finished_at !== null || statusOf(upload).state !== 'receiving') {
        return statusOf(upload);
      }
      const { jobs } = deps;
      if (jobs === undefined) throw new Error('Files in parts need the job queue.');
      const db = tables(request);
      const parts = await db
        .selectFrom('app.file_upload_part')
        .select('etag')
        .where('file_id', '=', upload.id)
        .orderBy('part')
        .execute();
      const receipts = parts.flatMap(({ etag }) => (etag === null ? [] : [etag]));
      if (receipts.length !== upload.parts) {
        throw new ApiError(409, 'Some of the file has not arrived yet.', {
          reason: 'parts_missing',
        });
      }
      await stored(
        storage.complete(
          quarantineKey(request.tenant, upload.id),
          upload.storage_upload_id,
          receipts,
        ),
      );
      const { finished_at } = await db
        .updateTable('app.file_upload')
        .set((eb) => ({ finished_at: eb.fn<Date>('now', []) }))
        .where('id', '=', upload.id)
        .returning('finished_at')
        .executeTakeFirstOrThrow();
      await sendJob(
        request.tx,
        uploadScanQueue,
        { fileId: upload.id },
        {
          sender: jobs,
          requestId: request.requestId ?? randomUUID(),
          causingUserId: request.membershipId,
        },
        { singletonOn: ['fileId'] },
      );
      return statusOf({ ...upload, finished_at });
    },

    async status(request: FileRequest, ref: UploadRef): Promise<UploadStatus> {
      return statusOf(await open(request, ref));
    },

    async cancel(request: FileRequest, ref: UploadRef): Promise<void> {
      const upload = await open(request, ref);
      // A file already judged is left for the sweep, as nothing links it.
      if (upload.scan_state !== 'pending') return;
      await giveUp(request, upload.id, 'cancelled');
      await stored(dropUpload(storage, quarantineKey(request.tenant, upload.id), upload));
    },

    /** A file that passed, to attach to its record in this transaction. */
    async take(
      request: FileRequest,
      ref: UploadRef & { readonly allowedTypes: readonly FileType[]; readonly maxBytes: number },
    ): Promise<TakeResult> {
      const upload = await open(request, ref);
      const { state, refusal } = statusOf(upload);
      if (state === 'refused') return { refusal: refusal ?? 'not_checked' };
      if (state !== 'ready') {
        throw new ApiError(409, 'We are still checking this file. Wait a moment, then try again.', {
          reason: 'upload_not_ready',
        });
      }
      const row = await tables(request)
        .selectFrom('app.file')
        .select(['name', 'content_type', 'size_bytes', 'created_at', 'linked_at'])
        .where('id', '=', upload.id)
        .executeTakeFirstOrThrow();
      if (row.linked_at !== null) throw notFound('upload_attached');
      // Asked again: the question may have changed since the upload began.
      const type = ref.allowedTypes.find((allowed) => allowed === row.content_type);
      if (type === undefined) return { refusal: 'type_not_allowed' };
      if (Number(row.size_bytes) > ref.maxBytes) return { refusal: 'too_large' };
      const file: FileView = {
        id: upload.id,
        name: row.name,
        type,
        bytes: Number(row.size_bytes),
        uploadedAt: row.created_at.toISOString(),
      };
      return { file };
    },
  };

  async function giveUp(request: FileRequest, id: string, refusal: UploadRefusal): Promise<void> {
    const db = tables(request);
    await db.updateTable('app.file').set({ scan_state: 'error' }).where('id', '=', id).execute();
    await db.updateTable('app.file_upload').set({ refusal }).where('id', '=', id).execute();
  }
}

export type Uploads = ReturnType<typeof createUploads>;
