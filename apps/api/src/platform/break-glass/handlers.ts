// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emergency access to a restricted record (ADR 0037, ADR 0081). The policy
// has checked the permission and the step-up. The database checks both again,
// the member's role by name, and that someone else can review it, inside the
// owning tool's own function, which writes the grant, its audit event and its
// alerts together. A record that is missing, not restricted or of a tool that
// is off all answer 404 and leave nothing.
//
// A reviewer sees who, when, why and what was read, by action and time, and
// never the record. Nobody reviews their own.

import { randomUUID } from 'node:crypto';

import type { JobSender } from '@pixel-scientists/db/jobs';
import { sendJob } from '@pixel-scientists/db/jobs';
import { LANGUAGE } from '@pixel-scientists/domain/platform';
import type { BreakGlassReason, breakGlassRoutes } from '@pixel-scientists/domain/platform/team';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import type { Handler } from '../../routes/register.ts';
import { memberNames } from '../members/names.ts';
import { membersWith } from '../members.ts';
import { accessAlertSendQueue } from './alerts.ts';
import type { RestrictedRecord } from './record.ts';
import type { ReasonSeal } from './seal.ts';
import { accessTables } from './tables.ts';

type Routes = typeof breakGlassRoutes;

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

const refusals = {
  noKey:
    'Emergency access is not set up on this server. Ask whoever runs it to set TPS_CONNECT_SECRET.',
  noReviewer:
    'Nobody else can review emergency access, so it cannot be opened. An administrator or another safeguarding lead must be added first.',
  notAllowed: 'Confirm it is you and try again.',
  own: 'You cannot review your own emergency access.',
  reviewed: 'Someone has already reviewed this.',
  notHandedOn: 'It could not be given to them. Reload the page and try again.',
} as const;

const codeOf = (error: unknown): unknown => (error as { code?: unknown }).code;

export interface BreakGlassDependencies {
  readonly jobs: JobSender;
  readonly records: () => readonly RestrictedRecord[];
  /** Undefined where the server has no secret to seal a reason with. */
  readonly seal: ReasonSeal | undefined;
}

export function breakGlassHandlers({ jobs, records, seal }: BreakGlassDependencies) {
  const recordFor = async (tx: TenantTransaction, type: string): Promise<RestrictedRecord> => {
    const found = records().find(({ descriptor }) => descriptor.record === type);
    if (found === undefined) throw notFound();
    const on = await tx
      .$extendTables<{ 'app.tenant_module': { module: string; enabled: boolean } }>()
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', type.split('.')[0] ?? '')
      .executeTakeFirst();
    if (on?.enabled !== true) throw notFound();
    return found;
  };

  /** Queues the email of every alert this transaction wrote. */
  async function sendAlerts(
    tx: TenantTransaction,
    context: Parameters<Handler<Routes['openBreakGlass']>>[0]['context'],
  ) {
    const alerts = await accessTables(tx)
      .selectFrom('app.access_alert')
      .select('id')
      .where('status', '=', 'pending')
      .where((eb) => eb('created_at', '>=', eb.fn<Date>('now', [])))
      .execute();
    for (const { id } of alerts) {
      await sendJob(
        tx,
        accessAlertSendQueue,
        { alertId: id },
        { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
        { singletonOn: ['alertId'] },
      );
    }
  }

  const grantColumns = [
    'app.break_glass.id',
    'app.break_glass.membership_id',
    'app.break_glass.record_type',
    'app.break_glass.record_id',
    'app.break_glass.reason_code',
    'app.break_glass.granted_at',
    'app.break_glass.expires_at',
  ] as const;

  type GrantRow = {
    id: string;
    membership_id: string;
    record_type: RestrictedRecord['descriptor']['record'];
    record_id: string;
    reason_code: BreakGlassReason;
    granted_at: Date;
    expires_at: Date;
  };

  const grantView = (row: GrantRow) => ({
    id: row.id,
    recordType: row.record_type,
    recordId: row.record_id,
    reasonCode: row.reason_code,
    grantedAt: row.granted_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
  });

  async function ownGrant(tx: TenantTransaction, id: string, membershipId: string) {
    const row = await accessTables(tx)
      .selectFrom('app.break_glass')
      .select(grantColumns)
      .where('id', '=', id)
      .where('membership_id', '=', membershipId)
      .executeTakeFirst();
    if (row === undefined) throw notFound();
    return grantView(row);
  }

  const open: Handler<Routes['openBreakGlass']> = async ({ tx, context, input }) => {
    const { recordType, recordId, reasonCode, reasonText } = input.body;
    const record = await recordFor(tx, recordType);
    if (seal === undefined) throw new ApiError(409, refusals.noKey);
    const grantId = randomUUID();
    const opened = await record
      .open(tx, {
        recordId,
        grantId,
        requestId: context.requestId,
        reasonCode,
        sealedReason: seal.seal({ tenantId: context.session.tenant, grantId }, reasonText),
      })
      .catch((error: unknown) => {
        // The database's own second check of who may, and of who could review it.
        if (codeOf(error) === '42501') throw new ApiError(403, refusals.notAllowed);
        if (codeOf(error) === '55000') throw new ApiError(409, refusals.noReviewer);
        throw error;
      });
    if (!opened) throw notFound();
    await sendAlerts(tx, context);
    return ownGrant(tx, grantId, context.membership.id);
  };

  const listOwn: Handler<Routes['listOwnBreakGlass']> = async ({ tx, context }) => ({
    grants: (
      await accessTables(tx)
        .selectFrom('app.break_glass')
        .select(grantColumns)
        .where('membership_id', '=', context.membership.id)
        .where((eb) => eb('expires_at', '>', eb.fn<Date>('now', [])))
        .orderBy('expires_at')
        .execute()
    ).map(grantView),
  });

  const listQueue: Handler<Routes['listBreakGlassQueue']> = async ({ tx, context }) => {
    const rows = await accessTables(tx)
      .selectFrom('app.break_glass')
      .leftJoin(
        'app.break_glass_review',
        'app.break_glass_review.break_glass_id',
        'app.break_glass.id',
      )
      .select(grantColumns)
      .where('app.break_glass_review.id', 'is', null)
      // Their own waits for somebody else, so it is not theirs to do.
      .where('app.break_glass.membership_id', '<>', context.membership.id)
      .orderBy('app.break_glass.granted_at')
      .orderBy('app.break_glass.id')
      .limit(200)
      .execute();
    const names = await memberNames(
      tx,
      rows.map((row) => row.membership_id),
    );
    return {
      grants: rows.map((row) => ({
        ...grantView(row),
        requester: {
          membershipId: row.membership_id,
          name: names.get(row.membership_id) ?? null,
        },
      })),
    };
  };

  async function reviewOf(tx: TenantTransaction, grantId: string) {
    const row = await accessTables(tx)
      .selectFrom('app.break_glass_review')
      .select(['reviewer_membership_id', 'outcome', 'reviewed_at'])
      .where('break_glass_id', '=', grantId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const names = await memberNames(tx, [row.reviewer_membership_id]);
    return {
      outcome: row.outcome,
      reviewer: {
        membershipId: row.reviewer_membership_id,
        name: names.get(row.reviewer_membership_id) ?? null,
      },
      reviewedAt: row.reviewed_at.toISOString(),
    };
  }

  const readReview: Handler<Routes['readBreakGlassReview']> = async ({ tx, context, input }) => {
    const { grantId } = input.params;
    const row = await accessTables(tx)
      .selectFrom('app.break_glass')
      .select([...grantColumns, 'app.break_glass.reason_text_ciphertext'])
      .where('id', '=', grantId)
      .executeTakeFirst();
    if (row === undefined) throw notFound();
    const names = await memberNames(tx, [row.membership_id]);
    // The audit log leaves these out for a reviewer who cannot open the record, so the database lists them.
    const reads = await tx
      .selectFrom((eb) =>
        eb
          .fn<{ audit_event_id: string; action: string; occurred_at: Date }>(
            'app.break_glass_reads',
            [eb.val(grantId)],
          )
          .as('read'),
      )
      .selectAll()
      .execute();
    return {
      ...grantView(row),
      requester: { membershipId: row.membership_id, name: names.get(row.membership_id) ?? null },
      reasonText:
        seal === undefined
          ? null
          : seal.open({ tenantId: context.session.tenant, grantId }, row.reason_text_ciphertext),
      reads: reads.map((read) => ({
        auditEventId: read.audit_event_id,
        action: read.action,
        occurredAt: read.occurred_at.toISOString(),
      })),
      review: await reviewOf(tx, grantId),
    };
  };

  const review: Handler<Routes['reviewBreakGlass']> = async ({ tx, context, input }) => {
    const { grantId } = input.params;
    const db = accessTables(tx);
    const grant = await db
      .selectFrom('app.break_glass')
      .select(['membership_id'])
      .where('id', '=', grantId)
      .executeTakeFirst();
    if (grant === undefined) throw notFound();
    if (grant.membership_id === context.membership.id) throw new ApiError(409, refusals.own);
    await db
      .insertInto('app.break_glass_review')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        break_glass_id: grantId,
        reviewer_membership_id: context.membership.id,
        outcome: input.body.outcome,
      }))
      .execute()
      .catch((error: unknown) => {
        throw codeOf(error) === '23505' ? new ApiError(409, refusals.reviewed) : error;
      });
    await context.audit.record({
      action: 'platform.break_glass.reviewed',
      entityId: grantId,
      changes: { 'app.break_glass_review.outcome': { after: input.body.outcome } },
    });
    if (input.body.outcome === 'not_justified') {
      // Every administrator hears of it but the one who has just said so.
      const admins = (await membersWith(tx, 'platform.members.manage')).filter(
        (member) => member !== context.membership.id,
      );
      if (admins.length > 0) {
        await db
          .insertInto('app.access_alert')
          .values((eb) =>
            admins.map((member) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              kind: 'not_justified' as const,
              break_glass_id: grantId,
              recipient_membership_id: member,
            })),
          )
          .execute();
        await sendAlerts(tx, context);
      }
    }
    return (await reviewOf(tx, grantId)) ?? Promise.reject(notFound());
  };

  const listUnreached: Handler<Routes['listUnreachedRecords']> = async ({ tx, context }) => {
    const on = await tx
      .$extendTables<{ 'app.tenant_module': { module: string; enabled: boolean } }>()
      .selectFrom('app.tenant_module')
      .select('module')
      .where('enabled', '=', true)
      .execute();
    const modules = new Set(on.map(({ module }) => module));
    const found = [];
    const able = new Set<string>();
    for (const record of records()) {
      const type = record.descriptor.record;
      if (!modules.has(type.split('.')[0] ?? '')) continue;
      const waiting = await record.unreached(tx);
      if (waiting.length === 0) continue;
      found.push(
        ...waiting.map(({ id, reference }) => ({ recordType: type, recordId: id, reference })),
      );
      for (const member of await membersWith(tx, record.permission)) able.add(member);
    }
    able.delete(context.membership.id);
    const names = await memberNames(tx, [...able]);
    return {
      records: found,
      members: [...able]
        .map((membershipId) => ({ membershipId, name: names.get(membershipId) ?? null }))
        .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', LANGUAGE)),
    };
  };

  const handOn: Handler<Routes['handOnRecord']> = async ({ tx, context, input }) => {
    const { recordType, recordId, toMemberId } = input.body;
    const record = await recordFor(tx, recordType);
    const able = await membersWith(tx, record.permission);
    const done =
      able.includes(toMemberId) &&
      (await record.handOn(tx, {
        recordId,
        membershipId: toMemberId,
        requestId: context.requestId,
      }));
    if (!done) throw new ApiError(409, refusals.notHandedOn);
    await sendAlerts(tx, context);
  };

  return {
    open,
    listOwn,
    listQueue,
    readReview,
    review,
    listUnreached,
    handOn,
    ownGrant,
    reviewOf,
  };
}
