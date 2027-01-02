// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The names of the donors, suppliers and funds an event moved a record
// between, and of the people on a profile (#1076). The log keeps their ids,
// which say nothing to a reader, so a page of events gives each one's name as
// it is now. An id with no name to give, such as an erased person's, stays as
// it is.

import type { Permission } from '@pixel-scientists/domain/platform';
import type { AuditEvent } from '@pixel-scientists/domain/platform/audit-log';
import { organisationNames, peopleByIds } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../../database.ts';

type Changes = AuditEvent['changes'];

const PARTY = /\.(?:donor|supplier)_party_id$|^passport\.profile_person\.person_id$/;
const FUND = /\.fund_id$/;

/** Earlier values kept as a line for each person or organisation, by id. */
const LISTS = new Set(['governance.vote.choice', 'governance.decision_subject.organisation_id']);
const LINE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gm;

const idsIn = (events: readonly { readonly changes: Changes }[], field: RegExp): string[] => [
  ...new Set(
    events.flatMap(({ changes }) =>
      Object.entries(changes)
        .filter(([id]) => field.test(id))
        .flatMap(([, { before, after }]) => [before, after].flat())
        .filter((value): value is string => typeof value === 'string'),
    ),
  ),
];

async function fundNames(
  tx: TenantTransaction,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .$extendTables<{ 'funds.fund': { id: string; name: string } }>()
    .selectFrom('funds.fund')
    .select(['id', 'name'])
    .where('id', 'in', [...ids])
    .execute();
  return new Map(rows.map(({ id, name }) => [id, name]));
}

/**
 * The events, each with names for ids. People are named only where `people`
 * says so: on a record's own page, which its route's permission reads, and
 * never in the log, which names only staff.
 */
export async function withNames<Event extends { readonly changes: Changes }>(
  tx: TenantTransaction,
  events: readonly Event[],
  permissions: ReadonlySet<Permission>,
  { people }: { readonly people: boolean },
): Promise<Event[]> {
  const parties = idsIn(events, PARTY);
  const funds = permissions.has('funds.records.read') ? idsIn(events, FUND) : [];
  if (parties.length + funds.length === 0) return [...events];
  const names = new Map([
    ...(await organisationNames(tx, parties)),
    ...(await fundNames(tx, funds)),
  ]);
  for (const [id, { name, current }] of people ? await peopleByIds(tx, parties) : []) {
    if (name !== null && current) names.set(id, name);
  }
  const named = <Value>(value: Value): Value | string =>
    typeof value === 'string' ? (names.get(value) ?? value) : value;
  const side = (value: Changes[string]['before']) =>
    Array.isArray(value) ? value.map(named) : named(value);
  return events.map((event) => ({
    ...event,
    changes: Object.fromEntries(
      Object.entries(event.changes).map(([id, change]) => [
        id,
        PARTY.test(id) || FUND.test(id)
          ? {
              ...(change.before === undefined ? {} : { before: side(change.before) }),
              ...(change.after === undefined ? {} : { after: side(change.after) }),
            }
          : change,
      ]),
    ),
  }));
}

/**
 * What lists said before, with names for the ids their lines start with.
 * An erased person has no name to give, so their line keeps the id.
 */
export async function withNamesInLists(
  tx: TenantTransaction,
  said: ReadonlyMap<string, ReadonlyMap<string, string>>,
): Promise<ReadonlyMap<string, ReadonlyMap<string, string>>> {
  const ids = [...said.values()].flatMap((fields) =>
    [...fields].flatMap(([field, value]) => (LISTS.has(field) ? (value.match(LINE_ID) ?? []) : [])),
  );
  if (ids.length === 0) return said;
  const names = new Map(await organisationNames(tx, ids));
  for (const [id, { name, current }] of await peopleByIds(tx, ids)) {
    if (name !== null && current) names.set(id, name);
  }
  return new Map(
    [...said].map(([event, fields]) => [
      event,
      new Map(
        [...fields].map(([field, value]) => [
          field,
          LISTS.has(field) ? value.replace(LINE_ID, (id) => names.get(id) ?? id) : value,
        ]),
      ),
    ]),
  );
}
