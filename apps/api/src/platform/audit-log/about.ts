// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the log's screen adds to events that would otherwise say only a
// record's number: whose membership changed, which role, who was invited, the
// filters an export used (#1157), and which agent made a call (#1201). Each is read now, never kept in the
// event, so an erased person's name goes from the log with their record. Only
// staff are named, as for who acted, and an invited address shows only to
// somebody who may manage the team, where the same address is on show.

import { agentCallsById } from '@pixel-scientists/connect/server';
import {
  auditActionLabel,
  type AuditEvent,
  type AuditSearchEvent,
} from '@pixel-scientists/domain/platform/audit-log';
import { modules, roles as shippedRoles, type Permission } from '@pixel-scientists/domain/platform';
import { peopleByUserIds } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../../database.ts';
import { readableChanges } from './changes.ts';
import { isStaff } from './handler.ts';

type Tables = {
  'app.membership': { id: string; user_id: string; roles: string[] };
  'app.tenant_role': { id: string; key: string; name: string | null };
  'app.invitation': { id: string; email: string };
  'app.job_request': { id: string; kind: string; filters: Record<string, string> };
};

const EXPORTED = 'platform.audit_log.exported';

/** The filters of an export, one line each, in the words of the log's own filters. */
const filterLines = (
  filters: Readonly<Record<string, string>>,
  staff: ReadonlyMap<string, string>,
): string[] => {
  const line: Readonly<Record<string, (value: string) => string>> = {
    module: (value) =>
      `Module: ${Object.hasOwn(modules, value) ? modules[value as keyof typeof modules].label : value}`,
    action: (value) => `Action: ${auditActionLabel(value)}`,
    entityType: (value) => `Kind of record: ${value}`,
    entityId: (value) => `Record ID: ${value}`,
    byMembershipId: (value) => `Person: ${staff.get(value) ?? value}`,
    from: (value) => `From: ${value}`,
    to: (value) => `To: ${value}`,
    views: () => 'Views of records: Left out',
    // Whom it was about stays out, as it does for every event here.
    subjectPartyId: () => 'About one person or organisation',
  };
  const lines = Object.entries(filters).flatMap(([name, value]) => line[name]?.(value) ?? []);
  return lines.length === 0 ? ['No filters'] : lines;
};

/** The events as the log's screen shows them, each with what its record is called where that can be said. */
export async function withAbout(
  tx: TenantTransaction,
  events: readonly AuditSearchEvent[],
  permissions: ReadonlySet<Permission>,
): Promise<AuditEvent[]> {
  const db = tx.$extendTables<Tables>();
  const idsOf = (type: string) => [
    ...new Set(events.flatMap((event) => (event.entityType === type ? [event.entityId] : []))),
  ];
  const names = new Map<string, string>();

  const roleIds = idsOf('platform.role');
  if (roleIds.length > 0) {
    for (const { id, key, name } of await db
      .selectFrom('app.tenant_role')
      .select(['id', 'key', 'name'])
      .where('id', 'in', roleIds)
      .execute()) {
      const label = Object.hasOwn(shippedRoles, key)
        ? shippedRoles[key as keyof typeof shippedRoles].label
        : name;
      if (label !== null) names.set(id, label);
    }
  }

  const invitationIds = permissions.has('platform.members.manage')
    ? idsOf('platform.invitation')
    : [];
  if (invitationIds.length > 0) {
    for (const { id, email } of await db
      .selectFrom('app.invitation')
      .select(['id', 'email'])
      .where('id', 'in', invitationIds)
      .execute()) {
      names.set(id, email);
    }
  }

  const calls = await agentCallsById(tx, idsOf('connect.agent_call'));
  for (const [id, { agent }] of calls) names.set(id, agent);

  const exportIds = events.flatMap((event) => (event.action === EXPORTED ? [event.entityId] : []));
  const asked = new Map(
    exportIds.length === 0
      ? []
      : (
          await db
            .selectFrom('app.job_request')
            .select(['id', 'filters'])
            .where('kind', '=', 'audit_log_export')
            .where('id', 'in', exportIds)
            .execute()
        ).map(({ id, filters }) => [id, filters] as const),
  );

  const membershipIds = [
    ...new Set([
      ...idsOf('platform.membership'),
      ...[...asked.values()].flatMap(({ byMembershipId }) => byMembershipId ?? []),
    ]),
  ];
  if (membershipIds.length > 0) {
    const members = (
      await db
        .selectFrom('app.membership')
        .select(['id', 'user_id', 'roles'])
        .where('id', 'in', membershipIds)
        .execute()
    ).filter(({ roles }) => isStaff(roles));
    const people = await peopleByUserIds(
      tx,
      members.map((member) => member.user_id),
    );
    for (const { id, user_id: userId } of members) {
      const person = people.get(userId);
      const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
      if (name !== '') names.set(id, name);
    }
  }

  return events.map((found) => {
    const event: AuditEvent & Pick<Partial<AuditSearchEvent>, 'subjectPartyId'> = { ...found };
    delete event.subjectPartyId;
    const entityName = names.get(event.entityId);
    const call = calls.get(event.entityId);
    const filters = event.action === EXPORTED ? asked.get(event.entityId) : undefined;
    return {
      ...event,
      ...(entityName === undefined ? {} : { entityName }),
      ...(call === undefined || Object.keys(event.changes).length > 0
        ? {}
        : { changes: readableChanges(call.changes) }),
      ...(filters === undefined || !Object.hasOwn(event.changes, 'app.job_request.kind')
        ? {}
        : {
            changes: {
              ...event.changes,
              'app.job_request.filters': { after: filterLines(filters, names) },
            },
          }),
    };
  });
}
