// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The audit log export job (ADR 0009, "Jobs that act for a user"; ADR 0032;
// ADR 0037): the one place the export's file is made, as app_worker in the
// request's tenant transaction. It trusts nothing in its payload but the
// request's id. The requester's permissions are resolved again when it runs
// and are the set the read uses, so an event withheld from them stays out
// of the file. A requester who is no longer an active member holding both
// `platform.audit.export` and `platform.audit.read` gets no file: the
// request ends `failed` with a code, nothing is stored, and the refusal is
// audited with that code. The file is
// built a page at a time, stored through the job output store, and its
// making is recorded as a sensitive read. The file and the request's status
// are made in a savepoint, so a failure leaves neither. A request that is
// no longer queued is left alone, since delivery is at least once.

import { attempt, tenantRoleRows } from '@pixel-scientists/db';
import { JobError, type JobErrorCode } from '@pixel-scientists/db/jobs';
import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  funderRolesFrom,
  permissionsFor,
  todayIn,
  type Permission,
} from '@pixel-scientists/domain/platform';
import { auditExportFiltersSchema } from '@pixel-scientists/domain/platform/audit-log';

import { recordAudit } from '../../audit/writer.ts';
import { jobActor } from '../../worker/job-actor.ts';
import type { ModuleJob } from '../../worker/registry.ts';
import { csvChunks } from '../csv/index.ts';
import type { JobOutputs } from '../files/index.ts';
import { auditLogExportQueue } from './export.ts';
import { readAuditPage } from './handler.ts';
import { AUDIT_EXPORT_HEADING, auditExportRows } from './rows.ts';

const KIND = 'audit_log_export';

/** What the requester must hold, when the job runs, for a file to be made. */
const REQUIRED: readonly Permission[] = ['platform.audit.export', 'platform.audit.read'];

type Tables = {
  'app.job_request': {
    id: string;
    kind: string;
    status: 'queued' | 'running' | 'ready' | 'failed' | 'expired';
    filters: unknown;
    requested_by: string;
    failure_code: JobErrorCode | null;
    output_file_id: string | null;
  };
  'app.membership': { id: string; status: string; roles: string[] };
  'app.tenant': { timezone: string };
};

export function auditLogExportJob(
  outputs: JobOutputs,
): ModuleJob<(typeof auditLogExportQueue)['data']> {
  return {
    queue: auditLogExportQueue,
    handler: async (trx, job) => {
      const db = trx.$extendTables<Tables>();
      const requestId = job.data.jobRequest;
      const request = await db
        .selectFrom('app.job_request')
        .select(['status', 'filters', 'requested_by'])
        .where('id', '=', requestId)
        .where('kind', '=', KIND)
        .forUpdate()
        .executeTakeFirst();
      if (request === undefined) throw new JobError('not_found');
      if (request.status !== 'queued') return;

      await db
        .updateTable('app.job_request')
        .set({ status: 'running' })
        .where('id', '=', requestId)
        .execute();
      // Only the code is kept: no filter, name or library message. A refused
      // or failed export still leaves an event, since the attempt was a
      // privileged read.
      const fail = async (code: JobErrorCode): Promise<void> => {
        await db
          .updateTable('app.job_request')
          .set({ status: 'failed', failure_code: code })
          .where('id', '=', requestId)
          .execute();
        await recordAudit(trx, jobActor(job), {
          action: 'platform.audit_log.exported',
          entityId: requestId,
          changes: { 'app.job_request.failure_code': { after: code } },
        });
      };
      /** Nothing broke: what was asked is not allowed, or is no longer there. */
      const refuse = (code: JobErrorCode): Promise<void> => {
        job.recordsFailure?.(code);
        return fail(code);
      };

      const filters = auditExportFiltersSchema.safeParse(request.filters);
      if (!filters.success) return refuse('invalid_payload');
      const member = await db
        .selectFrom('app.membership')
        .select(['status', 'roles'])
        .where('id', '=', request.requested_by)
        .executeTakeFirst();
      const permissions = new Set<Permission>(
        member?.status === 'active'
          ? permissionsFor(member.roles, 'console', funderRolesFrom(await tenantRoleRows(trx)))
          : [],
      );
      if (!REQUIRED.every((permission) => permissions.has(permission))) {
        return refuse('precondition_failed');
      }

      let code: JobErrorCode = 'internal';
      const made = await attempt(trx, async () => {
        try {
          const { timezone } = await db
            .selectFrom('app.tenant')
            .select('timezone')
            .executeTakeFirstOrThrow();
          const rows = auditExportRows(
            (search) => readAuditPage(trx, search, permissions),
            filters.data,
            timezone,
          );
          const encoder = new TextEncoder();
          const chunks: Uint8Array[] = [];
          let size = 0;
          for await (const chunk of csvChunks(AUDIT_EXPORT_HEADING, rows)) {
            const bytes = encoder.encode(chunk);
            size += bytes.length;
            if (size > MAX_FILE_BYTES) throw new JobError('precondition_failed');
            chunks.push(bytes);
          }
          const fileId = await outputs.store(trx, {
            // The day in the file's name is the funder's own, as the first column's times are.
            name: `audit-log-${todayIn(timezone)}.csv`,
            contentType: 'text/plain',
            bytes: Buffer.concat(chunks),
            createdBy: request.requested_by,
          });
          await db
            .updateTable('app.job_request')
            .set({ status: 'ready', output_file_id: fileId })
            .where('id', '=', requestId)
            .execute();
          await recordAudit(trx, jobActor(job), {
            action: 'platform.audit_log.exported',
            entityId: requestId,
            changes: { 'app.file.id': { after: fileId } },
          });
        } catch (error) {
          if (error instanceof JobError) code = error.code;
          job.recordsFailure?.(code, error);
          throw error;
        }
      });
      if (!made) await fail(code);
    },
  };
}
