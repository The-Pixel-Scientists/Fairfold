// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Asking for an erasure, and reading how it went (ADR 0027). Only a named
// member with the erasure permission asks, after step-up, with a reason and
// a literal confirmation; the route's schema re-validates both and the acting
// member comes from the session (rules 6 and 9). The request records who
// asked, writes `platform.erasure.requested` and ends the person's own portal
// membership here, which the erasure would otherwise refuse over, then sends one job holding
// the request's id; the job erases (job.ts). An unknown party, another
// tenant's, an organisation and an erased person all get the same 404, which
// never echoes the id. A person under a
// legal hold is refused (ADR 0070). The status route names no one, and leaves out the
// count of monitoring answers unless the reader holds grants.monitoring.disclose.

import { tenantRoleRows } from '@pixel-scientists/db';
import { sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { isRoleOf, messages } from '@pixel-scientists/domain/platform';
import type {
  ErasureHold,
  OpenRightsRequest,
  readErasurePreview,
  readContactGrants,
  readErasureRequest,
  requestErasure,
} from '@pixel-scientists/domain/platform/subject-access';
import { contactGrants } from '@pixel-scientists/grants/server';
import { partyErasureTarget } from '@pixel-scientists/party/server';

import type { Auth } from '../../auth/index.ts';
import { createJobRequest } from '../../audit/job-request.ts';
import type { MemberContext } from '../../context.ts';
import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import type { Handler, Replay } from '../../routes/register.ts';
import { erasureQueue, stillOpen } from './job.ts';
import type { Contribution } from './registry.ts';
import { countsFromChanges, withoutMonitoringCount } from './status.ts';

type Tables = Record<string, Record<string, unknown>>;

const notFound = (): Error => new ApiError(404, undefined, { reason: 'not_found' });

/** The columns erased from a person, which classify the request's output. */
const ERASED_FIELDS = [
  'party.person.given_name',
  'party.person.family_name',
  'party.person.email',
  'party.person.phone',
  'party.person.user_id',
];

/** The part of the auth module that signs a person out of this tenant. */
export type ErasureAuth = Pick<Auth, 'revokeSessionsForMembership'>;

/**
 * The memberships these accounts still hold here, locked, so a promotion
 * waits for the request or is seen by it. The job checks again.
 */
async function openMemberships(tx: TenantTransaction, accountIds: readonly string[]) {
  if (accountIds.length === 0) return [];
  return tx
    .$extendTables<Tables>()
    .selectFrom('app.membership')
    .select(['id', 'roles', 'status'])
    .where('user_id', 'in', accountIds)
    .where(stillOpen)
    .orderBy('id')
    .forNoKeyUpdate()
    .execute();
}

/**
 * Staff leave through the membership flow first. Every console role makes a member staff, a
 * funder's own included (issue 90), until they have left.
 */
const isStaff = ({ roles, status }: Record<string, unknown>): boolean =>
  status !== 'removed' && (roles as string[]).some((name) => isRoleOf(name, 'console'));

/**
 * The roles that stay on the removed membership of somebody who was staff.
 * A role of the funder's own that it has deleted since cannot be written
 * again. Without another staff role the portal ones stay, since a membership
 * needs one: a removed membership of those alone opens nothing.
 */
async function rolesKept(tx: TenantTransaction, held: readonly string[]): Promise<string[]> {
  const own = new Set((await tenantRoleRows(tx)).map(({ key }) => key));
  const staff = held.filter(
    (name) => isRoleOf(name, 'console') && (!name.startsWith('custom_') || own.has(name)),
  );
  return staff.length > 0 ? staff : held.filter((name) => isRoleOf(name, 'portal'));
}

/**
 * Ends a membership that only the portal used, as any removal is made, or
 * what somebody who left the team still did there, by taking its portal roles
 * and keeping the record that they were staff: an
 * erasure refuses while the account may still sign in here. Only this
 * tenant's sessions end, and signing in again later starts them afresh.
 */
async function endMembership(
  auth: ErasureAuth,
  tx: TenantTransaction,
  context: MemberContext,
  { id, status, roles }: Record<string, unknown>,
): Promise<void> {
  const membershipId = String(id);
  const left = status === 'removed';
  const kept = left ? await rolesKept(tx, roles as string[]) : [];
  await tx
    .$extendTables<Tables>()
    .updateTable('app.membership')
    .set({
      ...(left ? { roles: kept } : { status: 'removed' }),
      updated_by: context.membership.id,
    })
    .where('id', '=', membershipId)
    .execute();
  await auth.revokeSessionsForMembership(tx, {
    membershipId,
    tenant: context.session.tenant,
    requestId: context.requestId,
    reason: 'membership_removed',
  });
  await context.audit.record({
    action: left ? 'platform.membership.roles_changed' : 'platform.membership.removed',
    entityId: membershipId,
    changes: left
      ? { 'app.membership.roles': { before: roles, after: kept } }
      : { 'app.membership.status': { before: status, after: 'removed' } },
  });
}

/** What Data Protection knows of a person's open requests (#1181). */
export interface RightsRequests {
  readonly open: (
    tx: TenantTransaction,
    personIds: readonly string[],
  ) => Promise<OpenRightsRequest[]>;
  /** Keeps the erasure on each of them. */
  readonly erased: (
    tx: TenantTransaction,
    context: MemberContext,
    personIds: readonly string[],
    jobRequestId: string,
  ) => Promise<void>;
}

/** `requests` is left out when the erasure starts from one of them, which keeps it itself. */
export const requestErasureHandler =
  (
    jobs: JobSender,
    held: ErasureHold<TenantTransaction>,
    auth: ErasureAuth,
    requests?: RightsRequests,
  ): Handler<typeof requestErasure> =>
  async ({ tx, context, input }) => {
    const { partyId, reason } = input.body;
    const target = await partyErasureTarget(tx, partyId);
    if (target?.kind !== 'person' || target.erased) throw notFound();
    const accounts = target.subjects.flatMap((s) => (s.accountId === null ? [] : [s.accountId]));
    const memberships = await openMemberships(tx, accounts);
    if (memberships.some(isStaff)) {
      throw new ApiError(409, messages.erasureStaffMember, { reason: 'refused' });
    }
    const parties = target.subjects.map((subject) => subject.partyId);
    if (await held(tx, parties)) {
      throw new ApiError(409, messages.erasureOnHold, { reason: 'refused' });
    }
    const requestId = await createJobRequest(
      tx,
      { kind: 'user', membershipId: context.membership.id, requestId: context.requestId },
      {
        kind: 'erasure',
        permission: 'platform.erasure.request',
        filters: { partyId, reason },
        fieldIds: ERASED_FIELDS,
      },
      'platform.erasure.requested',
    );
    // Nothing refuses the request from here on, so nobody loses access to one that was turned down.
    for (const membership of memberships) await endMembership(auth, tx, context, membership);
    await requests?.erased(tx, context, parties, requestId);
    await sendJob(
      tx,
      erasureQueue,
      { jobRequest: requestId },
      { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
      { singletonOn: ['jobRequest'] },
    );
    return { requestId };
  };

/** What whoever confirms an erasure should know first. */
export const erasurePreviewHandler =
  (
    held: ErasureHold<TenantTransaction>,
    contributions: () => readonly Contribution[],
    requests: RightsRequests,
  ): Handler<typeof readErasurePreview> =>
  async ({ tx, input }) => {
    const target = await partyErasureTarget(tx, input.params.personId);
    if (target?.kind !== 'person' || target.erased) throw notFound();
    const parties = target.subjects.map((subject) => subject.partyId);
    const kept = [];
    for (const module of contributions()) {
      kept.push(...((await module.kept?.(tx, parties)) ?? []));
    }
    return {
      onHold: await held(tx, parties),
      kept,
      openRequests: await requests.open(tx, parties),
    };
  };

/** The grants a person is the contact for, to hand over before they are erased (#1127). */
export const contactGrantsHandler: Handler<typeof readContactGrants> = async ({ tx, input }) => {
  const target = await partyErasureTarget(tx, input.params.personId);
  if (target?.kind !== 'person' || target.erased) throw notFound();
  return contactGrants(tx, input.params.personId);
};

export const readErasureRequestHandler: Handler<typeof readErasureRequest> = async ({
  tx,
  context,
  input,
}) => {
  const db = tx.$extendTables<Tables>();
  const { requestId } = input.params;
  const request = await db
    .selectFrom('app.job_request')
    .select(['status', 'failure_code', 'requested_at'])
    .where('id', '=', requestId)
    .where('kind', '=', 'erasure')
    .executeTakeFirst();
  if (!request) throw notFound();
  const id = requestId;
  const requestedAt = (request['requested_at'] as Date).toISOString();
  if (request['status'] === 'failed') {
    return { id, requestedAt, status: 'failed', failureCode: String(request['failure_code']) };
  }
  const completed = await db
    .selectFrom('app.audit_event')
    .select('changes')
    .where('action', '=', 'platform.erasure.completed')
    .where('entity_id', '=', requestId)
    .executeTakeFirst();
  if (completed) {
    const counts = countsFromChanges(
      withoutMonitoringCount(
        completed['changes'],
        context.membership.permissions.has('grants.monitoring.disclose'),
      ),
    );
    if (counts === null) throw new Error('An erasure event holds no counts.');
    return { id, requestedAt, status: 'done', counts };
  }
  return { id, requestedAt, status: request['status'] === 'queued' ? 'queued' : 'running' };
};

/**
 * A retry with the same idempotency key answers the request it made. The
 * stored first answer holds no `id` (the contract's answer is `requestId`), so the request is
 * found by the member who made it and the party it names.
 */
export const replayErasureRequest: Replay<typeof requestErasure> = async ({
  tx,
  context,
  input,
}) => {
  const made = await tx
    .$extendTables<Tables>()
    .selectFrom('app.job_request')
    .select(['id', 'filters'])
    .where('kind', '=', 'erasure')
    .where('requested_by', '=', context.membership.id)
    .orderBy('requested_at', 'desc')
    .execute();
  const same = made.find(
    ({ filters }) => (filters as { partyId?: unknown } | null)?.partyId === input.body.partyId,
  );
  if (!same) throw notFound();
  return { requestId: String(same['id']) };
};
