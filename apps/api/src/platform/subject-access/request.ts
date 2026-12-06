// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Asking for a subject access export, and reading how it went (E3, ADR 0009,
// ADR 0027). Only a named member with the subject access permission asks,
// after step-up; the route's strict schema parses the person's id and the
// acting member comes from the session (rules 6 and 9). The request records
// who asked, the permission and the person, writes
// `platform.subject_access.requested` and sends one job holding the request's
// id, all in one transaction. The job makes the file (job.ts). An unknown
// party, another tenant's, an organisation and an erased person all get the
// same 404, which never echoes the id. Only the member who asked reads the
// request; anyone else gets the same 404 as for no request. The status holds
// a file id or a failure code, never a name or a value.

import { sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import type {
  readSubjectAccessRequest,
  requestSubjectAccess,
} from '@pixel-scientists/domain/platform/subject-access';
import { partyErasureTarget } from '@pixel-scientists/party/server';

import { createJobRequest } from '../../audit/job-request.ts';
import { ApiError } from '../../problems.ts';
import type { Handler, Replay } from '../../routes/register.ts';
import { subjectAccessQueue } from './job.ts';

const KIND = 'subject_access';

/**
 * The file holds every module's rows about the person, so it is classed by the
 * most sensitive column any of them can hold: an application's answers.
 */
export const SUBJECT_EXPORT_FIELD_IDS = [
  'party.person.given_name',
  'party.person.family_name',
  'party.person.email',
  'grants.application.answers',
];

type Tables = {
  'app.job_request': {
    id: string;
    kind: string;
    requested_by: string;
    filters: unknown;
    status: 'queued' | 'running' | 'ready' | 'failed' | 'expired';
    failure_code: string | null;
    output_file_id: string | null;
    requested_at: Date;
    expires_at: Date | null;
  };
};

const notFound = (): Error => new ApiError(404, undefined, { reason: 'not_found' });

export const requestSubjectAccessHandler =
  (jobs: JobSender): Handler<typeof requestSubjectAccess> =>
  async ({ tx, context, input }) => {
    const { partyId } = input.body;
    const target = await partyErasureTarget(tx, partyId);
    if (target?.kind !== 'person' || target.erased) throw notFound();
    const requestId = await createJobRequest(
      tx,
      { kind: 'user', membershipId: context.membership.id, requestId: context.requestId },
      {
        kind: KIND,
        permission: 'platform.subject_access.request',
        filters: { partyId },
        fieldIds: SUBJECT_EXPORT_FIELD_IDS,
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
    return { requestId };
  };

export const readSubjectAccessRequestHandler: Handler<typeof readSubjectAccessRequest> = async ({
  tx,
  context,
  input,
}) => {
  const { requestId: id } = input.params;
  const request = await tx
    .$extendTables<Tables>()
    .selectFrom('app.job_request')
    .select(['status', 'failure_code', 'output_file_id', 'requested_at', 'expires_at'])
    .where('id', '=', id)
    .where('kind', '=', KIND)
    .where('requested_by', '=', context.membership.id)
    .executeTakeFirst();
  if (request === undefined) throw notFound();

  const requestedAt = request.requested_at.toISOString();
  if (request.status === 'failed') {
    return { id, requestedAt, status: 'failed', failureCode: request.failure_code ?? 'internal' };
  }
  if (request.status === 'ready') {
    if (request.output_file_id === null || request.expires_at === null) throw notFound();
    // Past its expiry a file is refused even before the expiry job removes it.
    if (request.expires_at.getTime() <= Date.now()) return { id, requestedAt, status: 'expired' };
    return {
      id,
      requestedAt,
      status: 'ready',
      fileId: request.output_file_id,
      expiresAt: request.expires_at.toISOString(),
    };
  }
  return { id, requestedAt, status: request.status };
};

/**
 * A retry with the same idempotency key answers the request it made. The
 * first answer holds no `id`, so the request is the member's latest subject
 * access request that names the same person.
 */
export const replaySubjectAccessRequest: Replay<typeof requestSubjectAccess> = async ({
  tx,
  context,
  input,
}) => {
  const made = await tx
    .$extendTables<Tables>()
    .selectFrom('app.job_request')
    .select(['id', 'filters'])
    .where('kind', '=', KIND)
    .where('requested_by', '=', context.membership.id)
    .orderBy('requested_at', 'desc')
    .execute();
  const same = made.find(
    ({ filters }) => (filters as { partyId?: unknown } | null)?.partyId === input.body.partyId,
  );
  if (!same) throw notFound();
  return { requestId: same.id };
};
