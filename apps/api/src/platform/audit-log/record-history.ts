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
 * versions, say, whose drafts and publishing are events on the version. A
 * part that can be deleted stays in the history as long as the event of its
 * removal says whose it was: `{ [column]: { before: id } }` in its changes.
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

/**
 * The parts the record had that are gone, from the events that removed them.
 * Where a tenant has one such record, every event on the table is about it.
 */
async function removedParts(
  tx: TenantTransaction,
  id: string,
  parts: readonly Part[],
): Promise<string[]> {
  if (parts.length === 0) return [];
  const rows = await tx
    .$extendTables<{
      'app.audit_event': {
        tenant_id: string;
        entity_type: string;
        entity_id: string;
        changes: unknown;
      };
    }>()
    .selectFrom('app.audit_event')
    .select('entity_id')
    .distinct()
    .where('tenant_id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
    .where((eb) =>
      eb.or(
        parts.map(({ table, column }) =>
          eb.and([
            eb('entity_type', '=', table),
            ...(column === null
              ? []
              : [
                  eb(
                    eb.fn<string>('jsonb_extract_path_text', [
                      'changes',
                      eb.val(`${table}.${column}`),
                      eb.val('before'),
                    ]),
                    '=',
                    id,
                  ),
                ]),
          ]),
        ),
      ),
    )
    .execute();
  return rows.map((row) => row.entity_id);
}

/** Without the change that only says a part is this record's own, which its page says already. */
const withoutOwn = (changes: Event['changes'], own: ReadonlySet<string>, id: string) =>
  Object.fromEntries(
    Object.entries(changes).filter(
      ([field, { before, after }]) =>
        !own.has(field) ||
        [before, after].some((value) => value !== undefined && value !== null && value !== id) ||
        (before === undefined && after === undefined),
    ),
  );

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
    const whole: Part[] = [];
    const own = new Set<string>();
    for (const part of scope !== undefined && 'parts' in scope ? [scope.parts].flat() : []) {
      const { table: from, column, permission, until } = part;
      if (permission !== undefined && !context.membership.permissions.has(permission)) continue;
      if (column !== null) own.add(`${from}.${column}`);
      // A row that is gone cannot say whether everyone may see it yet.
      if (until === undefined || context.membership.permissions.has(until.permission)) {
        whole.push(part);
      }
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
    const here = new Set([id, ...parts.map((part) => part.id)]);
    const gone = (await removedParts(tx, id, whole)).filter((part) => !here.has(part));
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
        ...(parts.length + gone.length === 0
          ? {}
          : { alsoEntityIds: [...parts.map((part) => part.id), ...gone] }),
      },
    );
    const said = await withNamesInLists(
      tx,
      await earlierValues(
        tx,
        // What a part's personal and free text said goes with it: only the event's own words stay.
        page.events.filter((event) => !gone.includes(event.entityId)).map((event) => event.id),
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
        changes: withEarlier(withoutOwn(event.changes, own, id), said.get(event.id)),
      })),
      nextCursor: page.nextCursor,
    };
  };
}
