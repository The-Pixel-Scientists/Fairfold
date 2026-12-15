// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record's history (#193): who changed what on one record, and when, from
// the audit log, newest first. Each module's contract names the record and
// the permission that reads it; this answers every one of them the same
// way. The record must be one the caller's tenant holds, so another
// funder's id is not found rather than an empty history. Events are read
// as the audit log reads them: values only where the writer kept them
// (D12), withheld kinds left out for members who may not read them, and only
// staff named.

import type {
  AuditEventPage,
  RecordHistoryQuery,
} from '@pixel-scientists/domain/platform/audit-log';

import { ApiError } from '../../problems.ts';
import type { TenantTransaction } from '../../database.ts';
import type { MemberContext } from '../../context.ts';
import { readAuditPage } from './handler.ts';

type Args = {
  tx: TenantTransaction;
  context: MemberContext;
  input: { params: Record<string, string>; query: RecordHistoryQuery };
};

/**
 * The handler for one kind of record: `table` holds it, `param` names its
 * id in the address. Row-level security keeps the check to the tenant's own.
 */
export function recordHistory(table: string, param: string) {
  return async ({ tx, context, input }: Args): Promise<AuditEventPage> => {
    const id = input.params[param] ?? '';
    const found = await tx
      .$extendTables<Record<string, { id: string }>>()
      .selectFrom(table)
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst();
    if (found === undefined) throw new ApiError(404, undefined, { reason: 'not_found' });
    const page = await readAuditPage(
      tx,
      {
        entityId: id,
        ...(input.query.by === undefined ? {} : { byMembershipId: input.query.by }),
        ...(input.query.cursor === undefined ? {} : { cursor: input.query.cursor }),
      },
      context.membership.permissions,
      input.query.field === undefined ? {} : { field: input.query.field },
    );
    return {
      events: page.events.map((event) => ({
        id: event.id,
        occurredAt: event.occurredAt,
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId,
        actor: event.actor,
        changes: event.changes,
      })),
      nextCursor: page.nextCursor,
    };
  };
}
