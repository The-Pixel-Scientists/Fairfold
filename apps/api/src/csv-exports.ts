// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The saved view CSV export queue and its job (ADR 0009, "Jobs that act for
// a user"; S12-49). Asking for an export writes a job request and queues one
// job holding the request's id and nothing else, in the request's
// transaction. The worker runs the grants module's export maker for it, as
// the system acting for the member whose request caused it, and keeps the
// file through the job output store: every cell that could start a formula
// is escaped by the platform's CSV writer, and a file larger than the
// platform's limit is not made.

import { defineQueue, JobError, sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  makeCsvExport,
  type CsvExportDependencies,
  type CsvExportJobDependencies,
} from '@pixel-scientists/grants/server';
import { z } from 'zod';

import { createJobRequest } from './audit/job-request.ts';
import { recordAudit } from './audit/writer.ts';
import { csvChunks } from './platform/csv/index.ts';
import type { JobOutputs } from './platform/files/index.ts';
import { jobActor } from './worker/job-actor.ts';
import type { ModuleJob } from './worker/registry.ts';

/** Migration 0029's tenant queue; its payload is the request's id and nothing else. */
export const csvExportQueue = defineQueue(
  'platform.view_csv_export',
  'tenant',
  z.strictObject({ jobRequest: idSchema }),
);

/**
 * The grants module's way to ask for an export: the request, its audit event and its job share
 * the request's transaction, so all three commit or none does.
 */
export function queueCsvExport(sender: JobSender): CsvExportDependencies['queueCsvExport'] {
  return async (tx, by, { filters, fieldIds, answerClasses }) => {
    const requestId = await createJobRequest(
      tx,
      { kind: 'user', ...by },
      {
        kind: 'view_csv_export',
        permission: 'grants.applications.export',
        filters,
        fieldIds,
        answerClasses,
      },
      'grants.export.requested',
    );
    await sendJob(
      tx,
      csvExportQueue,
      { jobRequest: requestId },
      { sender, requestId: by.requestId, causingUserId: by.membershipId },
      { singletonOn: ['jobRequest'] },
    );
    return requestId;
  };
}

/** Writes the rows as CSV through the job output store, refusing a file over the platform's limit. */
export function storeCsv(outputs: JobOutputs): CsvExportJobDependencies['store'] {
  return async (tx, { heading, rows, fileName, requesterId }) => {
    const encoder = new TextEncoder();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of csvChunks(heading, rows)) {
      const bytes = encoder.encode(chunk);
      size += bytes.length;
      if (size > MAX_FILE_BYTES) throw new JobError('precondition_failed');
      chunks.push(bytes);
    }
    return outputs.store(tx, {
      name: fileName,
      contentType: 'text/csv',
      bytes: Buffer.concat(chunks),
      createdBy: requesterId,
    });
  };
}

/** The worker's handler. A request that cannot be made ends `failed` with a code, so only a missing one fails the job. */
export function csvExportJob(
  deps: Pick<CsvExportJobDependencies, 'tenantTimeZone'> & { readonly outputs: JobOutputs },
): ModuleJob {
  const make = makeCsvExport({
    tenantTimeZone: deps.tenantTimeZone,
    store: storeCsv(deps.outputs),
  });
  return {
    queue: csvExportQueue,
    handler: async (trx, job) => {
      const payload = csvExportQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await make(trx, {
        jobRequestId: payload.data.jobRequest,
        audit: (event) => recordAudit(trx, jobActor(job), event),
        recordsFailure: job.recordsFailure,
      });
      if (outcome === 'missing') throw new JobError('not_found');
    },
  };
}
