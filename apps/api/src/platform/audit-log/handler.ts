// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tenant's audit log for its administrators (architecture rule 4,
// ADR 0003). Events come back as stored, newest first: field ids, with
// values only where the writer kept them (D12). The names added here are
// staff members', from the party module, and what the funder calls its API
// clients, so the log holds no applicant's personal details and reading it is
// not itself audited.

import {
  auditEventSchema,
  type AuditEvent,
  type AuditSearch,
  type AuditSearchPage,
  type listAuditEvents,
  type searchAuditEvents,
  VIEW_ACTION_PATTERN,
} from '@pixel-scientists/domain/platform/audit-log';
import { apiClientNames } from '@pixel-scientists/connect/server';
import { isRoleOf, type Permission, type Role } from '@pixel-scientists/domain/platform';
import type { AuditChanges } from '@pixel-scientists/db';
import { peopleByUserIds } from '@pixel-scientists/party/server';

import { withheldEntityTypes } from '../../audit/withheld.ts';
import type { TenantTransaction } from '../../database.ts';
import type { Handler } from '../../routes/register.ts';
import { withoutMonitoringCount } from '../erasure/status.ts';
import { withAbout } from './about.ts';
import { readableChanges } from './changes.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { withNames } from './names.ts';

/** Events on a page. The contract has no page size, so this is the most a caller gets. */
export const PAGE_SIZE = 100;

type AuditTables = {
  'app.audit_event': {
    tenant_id: string;
    id: string;
    occurred_at: Date;
    actor_kind: 'user' | 'system' | 'operator';
    actor_id: string | null;
    client_id: string | null;
    origin_membership_id: string | null;
    action: string;
    entity_type: string;
    entity_id: string;
    changes: AuditChanges;
    subject_party_id: string | null;
  };
  'app.membership': { id: string; user_id: string; roles: string[] };
  'app.tenant': { timezone: string };
};

const APPLICANT = 'applicant' satisfies Role;

/**
 * Staff hold a console role, one of the funder's own included, and do not apply for its funding.
 * Somebody on the team who is also a trustee is still staff. Every other member is an applicant.
 */
export const isStaff = (memberRoles: readonly string[]): boolean =>
  memberRoles.some((role) => isRoleOf(role, 'console')) && !memberRoles.includes(APPLICANT);

/** The day after a `YYYY-MM-DD` date. */
const nextDay = (date: string): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** A page of the tenant's events that match the filters, newest first, each with the party it is about. */
export async function readAuditPage(
  tx: TenantTransaction,
  query: AuditSearch,
  permissions: ReadonlySet<Permission>,
  only: { readonly field?: string; readonly alsoEntityIds?: readonly string[] } = {},
): Promise<AuditSearchPage> {
  const db = tx.$extendTables<AuditTables>();
  const withheld = withheldEntityTypes(permissions);
  // The erasure event's monitoring count is shown to the same readers as monitoring events (ADR 0032).
  const monitoringShown = !withheld.includes('grants.monitoring');

  const events = db
    .selectFrom('app.audit_event')
    .select([
      'id',
      'occurred_at',
      'actor_kind',
      'actor_id',
      'client_id',
      'origin_membership_id',
      'action',
      'entity_type',
      'entity_id',
      'changes',
      'subject_party_id',
    ])
    .select((eb) =>
      eb
        .fn<string>('to_char', [
          eb.fn('timezone', [eb.val('UTC'), 'occurred_at']),
          eb.val('YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        ])
        .as('cursor_at'),
    )
    .where((eb) => {
      // Days run in the tenant's time zone; row-level security leaves its one row.
      const zone = eb.selectFrom('app.tenant').select('timezone');
      const startOf = (date: string) =>
        eb.fn<Date>('timezone', [zone, eb.cast(eb.cast(eb.val(date), 'date'), 'timestamp')]);
      const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
      return eb.and([
        eb('tenant_id', '=', eb.fn<string>('app.current_tenant_id', [])),
        // Left out in the query, so a withheld event is never counted, paged or missed (ADR 0032).
        ...(withheld.length === 0 ? [] : [eb('entity_type', 'not in', withheld)]),
        ...(query.module === undefined
          ? []
          : [
              eb(
                eb.fn('split_part', [eb.ref('entity_type'), eb.val('.'), eb.lit(1)]),
                '=',
                query.module,
              ),
            ]),
        ...(query.action === undefined ? [] : [eb('action', '=', query.action)]),
        // One pattern for the log, its search and its export, shared with the apps.
        ...(query.views === undefined ? [] : [eb('action', '!~', VIEW_ACTION_PATTERN)]),
        ...(query.entityType === undefined ? [] : [eb('entity_type', '=', query.entityType)]),
        ...(query.entityId === undefined
          ? []
          : [
              only.alsoEntityIds === undefined
                ? eb('entity_id', '=', query.entityId)
                : eb('entity_id', 'in', [query.entityId, ...only.alsoEntityIds]),
            ]),
        ...(query.byMembershipId === undefined ? [] : [eb('actor_id', '=', query.byMembershipId)]),
        ...(only.field === undefined
          ? []
          : [eb(eb.fn('jsonb_exists', [eb.ref('changes'), eb.val(only.field)]), '=', true)]),
        ...(query.subjectPartyId === undefined
          ? []
          : [eb('subject_party_id', '=', query.subjectPartyId)]),
        ...(query.from === undefined ? [] : [eb('occurred_at', '>=', startOf(query.from))]),
        ...(query.to === undefined ? [] : [eb('occurred_at', '<', startOf(nextDay(query.to)))]),
        ...(after === undefined
          ? []
          : [
              eb(
                eb.refTuple('occurred_at', 'id'),
                '<',
                eb.tuple(
                  eb.cast<Date>(eb.val(after.occurredAt), 'timestamptz'),
                  eb.cast<string>(eb.val(after.id), 'uuid'),
                ),
              ),
            ]),
      ]);
    });

  const found = await events
    .orderBy('occurred_at', 'desc')
    .orderBy('id', 'desc')
    .limit(PAGE_SIZE + 1)
    .execute();
  const rows = found.slice(0, PAGE_SIZE);
  const last = rows.at(-1);
  const more = found.length > PAGE_SIZE && last !== undefined;

  // A client's change names the member who approved it beside the client (migration 0453).
  const approverOf = (row: (typeof rows)[number]): string | null =>
    row.client_id === null ? null : row.origin_membership_id;
  const actorIds = [...new Set(rows.flatMap((row) => row.actor_id ?? approverOf(row) ?? []))];
  const members =
    actorIds.length === 0
      ? []
      : await db
          .selectFrom('app.membership')
          .select(['id', 'user_id', 'roles'])
          .where('id', 'in', actorIds)
          .execute();
  const byMembership = new Map(members.map((member) => [member.id, member]));
  const people = await peopleByUserIds(
    tx,
    members.filter((member) => isStaff(member.roles)).map((member) => member.user_id),
  );

  const clients = await apiClientNames(
    tx,
    rows.flatMap((row) => row.client_id ?? []),
  );

  const staffName = (membershipId: string): string | null => {
    const person = people.get(byMembership.get(membershipId)?.user_id ?? '');
    const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
    return name === '' ? null : name;
  };

  const actor = (row: (typeof rows)[number]): AuditEvent['actor'] => {
    // An API client's event is stored as the system's, with the client beside it (migration 0186).
    if (row.client_id !== null) {
      const approver = approverOf(row);
      return {
        kind: 'client',
        clientId: row.client_id,
        name: clients.get(row.client_id) ?? null,
        approvedBy:
          approver === null ? null : { membershipId: approver, name: staffName(approver) },
      };
    }
    if (row.actor_kind === 'system' || row.actor_kind === 'operator') {
      return { kind: row.actor_kind };
    }
    if (row.actor_id === null) throw new Error('A user event has no acting membership.');
    const member = byMembership.get(row.actor_id);
    if (member === undefined || !isStaff(member.roles)) {
      return { kind: 'applicant', membershipId: row.actor_id };
    }
    return { kind: 'staff', membershipId: row.actor_id, name: staffName(row.actor_id) };
  };

  return {
    events: rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurred_at.toISOString(),
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      actor: actor(row),
      changes: readableChanges(
        row.action === 'platform.erasure.completed' || row.action === 'platform.erasure.reapplied'
          ? withoutMonitoringCount(row.changes, monitoringShown)
          : row.changes,
      ),
      subjectPartyId: row.subject_party_id,
    })),
    nextCursor: more ? encodeCursor({ occurredAt: last.cursor_at, id: last.id }) : null,
  };
}

export const listAuditEventsHandler: Handler<typeof listAuditEvents> = async ({
  tx,
  context,
  input,
}) => {
  const { events, nextCursor } = await readAuditPage(
    tx,
    input.query,
    context.membership.permissions,
  );
  const about = await withAbout(tx, events, context.membership.permissions);
  const named = await withNames(tx, about, context.membership.permissions, { people: false });
  return {
    events: named.map((event) => auditEventSchema.parse(event)),
    nextCursor,
  };
};

export const searchAuditEventsHandler: Handler<typeof searchAuditEvents> = async ({
  tx,
  context,
  input,
}) => {
  const { permissions } = context.membership;
  const { events, nextCursor } = await readAuditPage(tx, input.body, permissions);
  return { events: await withNames(tx, events, permissions, { people: false }), nextCursor };
};
