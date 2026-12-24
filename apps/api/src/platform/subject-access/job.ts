// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The subject access export job (ADR 0009, ADR 0027, ADR 0032): it makes the
// file for a request a named member made, as app_worker in the request's
// tenant transaction. Its payload holds the request's id and nothing else.
// The request's filter names the one person, and the member who asked must
// still be an active member whose roles give the permission the request was
// made under, checked again here, so a queued, retried or resent request
// never outlives their access.
//
// The file holds every module's rows about the person, with ADR 0032's fixed
// line where the monitoring answers would be, and is kept through the job
// output store. A request that cannot be made is marked failed with a code,
// no file and `platform.subject_access.failed` (ADR 0009). The file is made
// in a savepoint: if anything goes wrong in it, all of it is rolled back and
// the request is marked failed with the code `internal` in the same commit,
// with the event. Nothing is kept by a failed export, so it is not retried;
// the requester asks again. The status reads the file id or the code, never
// a name or a value.

import { attempt, tenantRoleRows, type Transaction } from '@pixel-scientists/db';
import { SENSITIVITIES, type Sensitivity } from '@pixel-scientists/db/classification';
import { defineQueue, JobError, type JobErrorCode } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { funderRolesFrom, permissionsFor } from '@pixel-scientists/domain/platform';
import { subjectAccessRequestSchema } from '@pixel-scientists/domain/platform/subject-access';
import { z } from 'zod';

import { recordAudit } from '../../audit/writer.ts';
import type { ModuleJob } from '../../worker/registry.ts';
import type { JobOutputs } from '../files/index.ts';
import { collectSubjectAccess, type MergeSet } from './collect.ts';
import {
  exportChunks,
  outputSensitivity,
  withMonitoringNotice,
  type SubjectAccessData,
} from './export-file.ts';
import type { Contribution } from './registry.ts';

/** Migration 0029's tenant queue; its payload is the request's id and nothing else. */
export const subjectAccessQueue = defineQueue(
  'platform.subject_access_export',
  'tenant',
  z.strictObject({ jobRequest: idSchema }),
);

/** The permissions a request may stand under: the platform's own route and privacy's export. */
const EXPORT_PERMISSIONS: readonly string[] = [
  'platform.subject_access.request',
  'privacy.requests.export',
];

export interface SubjectAccessDependencies {
  readonly contributions: readonly Contribution[];
  readonly mergeSet: MergeSet;
  readonly outputs: JobOutputs;
}

type Tables = {
  'app.job_request': {
    tenant_id: string;
    id: string;
    kind: string;
    status: string;
    filters: unknown;
    requested_by: string;
    permission: string;
    output_sensitivity: Sensitivity;
    failure_code: string | null;
    output_file_id: string | null;
  };
  'app.membership': { id: string; status: string; roles: string[] };
  'party.party': { id: string };
};

/** Whether the member who asked is still active and holds the permission the request stood under. */
async function requesterMayExport(
  tx: Transaction<unknown>,
  membershipId: string,
  permission: string,
): Promise<boolean> {
  if (!EXPORT_PERMISSIONS.includes(permission)) return false;
  const member = await tx
    .$extendTables<Tables>()
    .selectFrom('app.membership')
    .select(['status', 'roles'])
    .where('id', '=', membershipId)
    .executeTakeFirst();
  return (
    member?.status === 'active' &&
    (
      permissionsFor(member.roles, 'console', funderRolesFrom(await tenantRoleRows(tx))) as string[]
    ).includes(permission)
  );
}

const isPerson = ({ modules }: SubjectAccessData): boolean =>
  (modules.party?.['party.person'] ?? []).length > 0;

const isHigherThan = (found: Sensitivity, recorded: Sensitivity): boolean =>
  SENSITIVITIES.indexOf(found) > SENSITIVITIES.indexOf(recorded);

export function subjectAccessJob(
  deps: SubjectAccessDependencies,
): ModuleJob<(typeof subjectAccessQueue)['data']> {
  return {
    queue: subjectAccessQueue,
    handler: async (trx, job) => {
      const db = trx.$extendTables<Tables>();
      const requestId = job.data.jobRequest;
      const request = await db
        .selectFrom('app.job_request')
        .select([
          'tenant_id',
          'status',
          'filters',
          'requested_by',
          'permission',
          'output_sensitivity',
        ])
        .where('id', '=', requestId)
        .where('kind', '=', 'subject_access')
        .forUpdate()
        .executeTakeFirst();
      if (!request) throw new JobError('not_found');
      // Settled already, or delivered twice: the first delivery's outcome stands.
      if (request.status !== 'queued') return;

      const actor = {
        kind: 'job',
        jobId: job.id,
        originMembershipId: request.requested_by,
      } as const;
      const fail = async (code: JobErrorCode, partyId?: string): Promise<void> => {
        await db
          .updateTable('app.job_request')
          .set({ status: 'running' })
          .where('id', '=', requestId)
          .execute();
        await db
          .updateTable('app.job_request')
          .set({ status: 'failed', failure_code: code })
          .where('id', '=', requestId)
          .execute();
        // The event names the person only if the tenant holds them: the column is a foreign key.
        const held =
          partyId === undefined
            ? undefined
            : await db
                .selectFrom('party.party')
                .select('id')
                .where('id', '=', partyId)
                .executeTakeFirst();
        await recordAudit(trx, actor, {
          action: 'platform.subject_access.failed',
          entityId: requestId,
          ...(held === undefined ? {} : { subjectPartyId: held.id }),
          changes: { 'app.job_request.failure_code': { after: code } },
        });
      };
      /** Nothing broke: what was asked is not allowed, or is no longer there. */
      const refuse = (code: JobErrorCode, partyId?: string): Promise<void> => {
        job.recordsFailure?.(code);
        return fail(code, partyId);
      };

      const named = subjectAccessRequestSchema.safeParse(request.filters);
      if (!named.success) return refuse('invalid_payload');
      const { partyId } = named.data;
      if (!(await requesterMayExport(trx, request.requested_by, request.permission))) {
        return refuse('precondition_failed', partyId);
      }

      let failure: JobErrorCode = 'internal';
      const made = await attempt(
        trx,
        async () => {
          await db
            .updateTable('app.job_request')
            .set({ status: 'running' })
            .where('id', '=', requestId)
            .execute();
          const data = await collectSubjectAccess(trx, deps.contributions, deps.mergeSet, partyId);
          if (!isPerson(data)) {
            failure = 'not_found';
            throw new JobError('not_found');
          }
          // The class was fixed when the request was made: the file may not hold more than it says.
          if (isHigherThan(outputSensitivity(data), request.output_sensitivity)) {
            failure = 'precondition_failed';
            throw new JobError('precondition_failed');
          }
          const chunks = exportChunks(
            {
              tenantId: request.tenant_id,
              subjectPartyId: partyId,
              createdAt: new Date().toISOString(),
            },
            withMonitoringNotice(data),
          );
          const fileId = await deps.outputs.store(trx, {
            name: 'subject-access-export.json',
            contentType: 'application/json',
            bytes: Buffer.concat(Array.from(chunks, (chunk) => Buffer.from(chunk, 'utf8'))),
            createdBy: request.requested_by,
          });
          await db
            .updateTable('app.job_request')
            .set({ status: 'ready', output_file_id: fileId })
            .where('id', '=', requestId)
            .execute();
          await recordAudit(trx, actor, {
            action: 'platform.subject_access.completed',
            entityId: requestId,
            subjectPartyId: partyId,
            changes: { 'app.job_request.output_file_id': { after: fileId } },
          });
        },
        (error) => {
          job.recordsFailure?.(failure, error);
        },
      );
      if (!made) return fail(failure, partyId);
    },
  };
}
