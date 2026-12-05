// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Starting and reading the platform's subject access export for a rights
// request (ADR 0009, "Jobs that act for a user"; ADR 0027). The request's
// handler has already checked the request is open and its identity check
// passed, and the platform has checked the permission and the step-up
// window. This writes the job request as the session's member, under the
// permission the route stands under, with the person as its only filter, and
// sends one job holding the request's id. The file is made by the job. The
// status holds a file id or a failure code, never a name or a value.

import { defineQueue, sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import type { JobRequest } from '@pixel-scientists/domain/platform/subject-access';
import { z } from 'zod';

import { createJobRequest } from '../audit/job-request.ts';
import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';

/** Migration 0029's tenant queue; its payload is the request's id and nothing else. */
export const subjectAccessQueue = defineQueue(
  'platform.subject_access_export',
  'tenant',
  z.strictObject({ jobRequest: idSchema }),
);

/**
 * The file holds every module's rows about the person, so it is classed by the
 * most sensitive column any of them can hold: an application's answers.
 */
const EXPORT_FIELD_IDS = [
  'party.person.given_name',
  'party.person.family_name',
  'party.person.email',
  'grants.application.answers',
];

type Tables = {
  'app.job_request': {
    id: string;
    kind: string;
    status: 'queued' | 'running' | 'ready' | 'failed' | 'expired';
    failure_code: string | null;
    output_file_id: string | null;
    requested_at: Date;
    expires_at: Date | null;
  };
};

export const startSubjectExport =
  (jobs: JobSender) =>
  async (tx: TenantTransaction, context: MemberContext, personId: string): Promise<string> => {
    const requestId = await createJobRequest(
      tx,
      { kind: 'user', membershipId: context.membership.id, requestId: context.requestId },
      {
        kind: 'subject_access',
        permission: 'privacy.requests.export',
        filters: { partyId: personId },
        fieldIds: EXPORT_FIELD_IDS,
      },
      'platform.subject_access.requested',
    );
    await sendJob(
      tx,
      subjectAccessQueue,
      { jobRequest: requestId },
      { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
      { singletonOn: ['jobRequest'] },
    );
    return requestId;
  };

/** The export's status, or null where the tenant has no such export. Past its expiry a file reads as expired. */
export async function subjectExportStatus(
  tx: TenantTransaction,
  id: string,
  now: Date,
): Promise<JobRequest | null> {
  const request = await tx
    .$extendTables<Tables>()
    .selectFrom('app.job_request')
    .select(['status', 'failure_code', 'output_file_id', 'requested_at', 'expires_at'])
    .where('id', '=', id)
    .where('kind', '=', 'subject_access')
    .executeTakeFirst();
  if (request === undefined) return null;
  const requestedAt = request.requested_at.toISOString();
  if (request.status === 'failed') {
    return { id, requestedAt, status: 'failed', failureCode: request.failure_code ?? 'internal' };
  }
  if (request.status === 'ready') {
    if (request.output_file_id === null || request.expires_at === null) return null;
    if (request.expires_at <= now) return { id, requestedAt, status: 'expired' };
    return {
      id,
      requestedAt,
      status: 'ready',
      fileId: request.output_file_id,
      expiresAt: request.expires_at.toISOString(),
    };
  }
  return { id, requestedAt, status: request.status };
}
