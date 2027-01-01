// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record's history (#193): who changed what on one record, and when, from
// the audit log, newest first. Each module's contract names the record and
// the permission that reads it; this answers every one of them the same
// way. The record must be one the caller's tenant holds, so another
// funder's id is not found rather than an empty history. Events are read
// as the audit log reads them: values only where the writer kept them
// (D12), withheld kinds left out for members who may not read them, and only
// staff named. What personal or free text said before is added here alone
// (ADR 0141).

import type { Permission } from '@pixel-scientists/domain/platform';
import type {
  AuditEventPage,
  AuditSearch,
  RecordHistoryQuery,
} from '@pixel-scientists/domain/platform/audit-log';

import { ApiError } from '../../problems.ts';
import type { TenantTransaction } from '../../database.ts';
import type { MemberContext } from '../../context.ts';
import { readAuditPage } from './handler.ts';
import { withNames, withNamesInLists } from './names.ts';

type Event = AuditEventPage['events'][number];

type Args = {
  tx: TenantTransaction;
  context: MemberContext;
  input: { params: Record<string, string>; query: RecordHistoryQuery };
};

/** Read the events about a party in one module, rather than the events on the record itself. */
export interface AboutParty {
  /** The module whose events count, such as `finance` for a payee. */
  readonly module: NonNullable<AuditSearch['module']>;
}

/**
 * Read the events on the record and on the rows that make it up: a form's
 * versions, say, whose drafts and publishing are events on the version.
 */
export interface WithParts {
  /** Each table that holds parts. */
  readonly parts: Part | readonly Part[];
}

interface Part {
  readonly table: string;
  /** Its column naming the record, or null where a tenant has one such record and every row is part of it. */
  readonly column: string | null;
  /** What opens the part, when reading the record is not enough to. */
  readonly permission?: Permission;
  /**
   * For a part not everyone who reads the record may see at first, such as a
   * grant's decision: who may, and the column that is filled once all may.
   */
  readonly until?: { readonly column: string; readonly permission: Permission };
}

/**
 * What personal and free text said before each event, by event (ADR 0141).
 * Only a record's own history asks, since its route holds the permission
 * that reads the record; the audit log never does.
 */
async function earlierValues(
  tx: TenantTransaction,
  eventIds: readonly string[],
): Promise<ReadonlyMap<string, ReadonlyMap<string, string>>> {
  const byEvent = new Map<string, Map<string, string>>();
  if (eventIds.length === 0) return byEvent;
  const rows = await tx
    .$extendTables<{
      'app.earlier_value': { audit_event_id: string; field_id: string; value: string };
    }>()
    .selectFrom('app.earlier_value')
    .select(['audit_event_id', 'field_id', 'value'])
    .where('audit_event_id', 'in', [...eventIds])
    .execute();
  for (const row of rows) {
    const fields = byEvent.get(row.audit_event_id) ?? new Map<string, string>();
    byEvent.set(row.audit_event_id, fields.set(row.field_id, row.value));
  }
  return byEvent;
}

const withEarlier = (
  changes: Event['changes'],
  said: ReadonlyMap<string, string> | undefined,
): Event['changes'] =>
  said === undefined
    ? changes
    : {
        ...changes,
        ...Object.fromEntries([...said].map(([field, before]) => [field, { before }])),
      };

/**
 * The handler for one kind of record: `table` holds it, `param` names its
 * id in the address. Row-level security keeps the check to the tenant's own.
 * With `about`, the record is a party and the history is every event in
 * that module about it: a payee's bank details and payments, say, which are
 * events on other rows that name the payee. With `parts`, the history is
 * the record's own events and those on each of its parts.
 */
export function recordHistory(table: string, param: string, scope?: AboutParty | WithParts) {
  return async ({ tx, context, input }: Args): Promise<AuditEventPage> => {
    const id = input.params[param] ?? '';
    const found = await tx
      .$extendTables<Record<string, { id: string }>>()
      .selectFrom(table)
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst();
    if (found === undefined) throw new ApiError(404, undefined, { reason: 'not_found' });
    const parts: { id: string }[] = [];
    for (const { table: from, column, permission, until } of scope !== undefined && 'parts' in scope
      ? [scope.parts].flat()
      : []) {
      if (permission !== undefined && !context.membership.permissions.has(permission)) continue;
      let rows = tx
        .$extendTables<Record<string, { id: string } & Record<string, string>>>()
        .selectFrom(from)
        .select('id');
      if (column !== null) rows = rows.where(column, '=', id);
      if (until !== undefined && !context.membership.permissions.has(until.permission)) {
        rows = rows.where(until.column, 'is not', null);
      }
      parts.push(...(await rows.execute()));
    }
    const about = scope !== undefined && 'module' in scope ? scope : undefined;
    const page = await readAuditPage(
      tx,
      {
        ...(about === undefined ? { entityId: id } : { subjectPartyId: id, module: about.module }),
        ...(input.query.by === undefined ? {} : { byMembershipId: input.query.by }),
        ...(input.query.cursor === undefined ? {} : { cursor: input.query.cursor }),
      },
      context.membership.permissions,
      {
        ...(input.query.field === undefined ? {} : { field: input.query.field }),
        ...(parts.length === 0 ? {} : { alsoEntityIds: parts.map((part) => part.id) }),
      },
    );
    const said = await withNamesInLists(
      tx,
      await earlierValues(
        tx,
        page.events.map((event) => event.id),
      ),
    );
    const events = await withNames(tx, page.events, context.membership.permissions, {
      people: true,
    });
    return {
      events: events.map((event) => ({
        id: event.id,
        occurredAt: event.occurredAt,
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId,
        actor: event.actor,
        changes: withEarlier(event.changes, said.get(event.id)),
      })),
      nextCursor: page.nextCursor,
    };
  };
}
