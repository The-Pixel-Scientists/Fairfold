// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The record of events and who came, for another tool to keep its own in.
// An event made there is the same event Communications lists, with one list
// of who has a place, so nobody is counted twice. The tool that calls these
// checks its own permissions and writes its own audit events.

import type { AttendanceStatus, EventInput } from '../contracts/index.ts';
import { engageDb, type Tx } from './context.ts';

export interface SharedEvent {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly place: string;
  readonly description: string;
  readonly capacity: number | null;
  readonly cancelled: boolean;
  /** Everyone with a place: all but those only invited, and those recorded as not coming. */
  readonly taken: number;
  /** When any of this last changed, but for who has a place. */
  readonly updatedAt: Date;
}

export type SharedEventInput = Pick<
  EventInput,
  'title' | 'kind' | 'startsOn' | 'endsOn' | 'place' | 'description' | 'capacity'
>;

/** Who holds a place: someone invited has not taken one yet. */
const PLACED: readonly AttendanceStatus[] = ['registered', 'attended', 'spoke', 'did_not_attend'];

/** The most ids one statement carries. */
const BATCH = 1000;

const values = (input: SharedEventInput) => ({
  title: input.title,
  kind: input.kind,
  starts_on: input.startsOn,
  ends_on: input.endsOn,
  place: input.place,
  description: input.description,
  capacity: input.capacity,
});

const eventRows = (tx: Tx) =>
  engageDb(tx)
    .selectFrom('engage.event as e')
    .select((eb) => [
      'e.id',
      'e.title',
      'e.kind',
      eb.cast<string>('e.starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('e.ends_on', 'text').as('ends_on'),
      'e.place',
      'e.description',
      'e.capacity',
      'e.cancelled_at',
      'e.updated_at',
      eb
        .selectFrom('engage.event_attendee as a')
        .select((count) => count.fn.countAll<string>().as('n'))
        .whereRef('a.event_id', '=', 'e.id')
        .where('a.status', 'in', [...PLACED])
        .as('taken'),
    ]);

const toShared = (
  row: Awaited<ReturnType<ReturnType<typeof eventRows>['executeTakeFirstOrThrow']>>,
): SharedEvent => ({
  id: row.id,
  title: row.title,
  kind: row.kind,
  startsOn: row.starts_on,
  endsOn: row.ends_on,
  place: row.place,
  description: row.description,
  capacity: row.capacity,
  cancelled: row.cancelled_at !== null,
  taken: Number(row.taken),
  updatedAt: row.updated_at,
});

/** The events among `ids`, soonest first. */
async function read(tx: Tx, ids: readonly string[]): Promise<SharedEvent[]> {
  const wanted = [...new Set(ids)];
  const found: SharedEvent[] = [];
  for (let at = 0; at < wanted.length; at += BATCH) {
    const rows = await eventRows(tx)
      .where('e.id', 'in', wanted.slice(at, at + BATCH))
      .execute();
    found.push(...rows.map(toShared));
  }
  return found.sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.id.localeCompare(b.id));
}

/** One event held until the request ends, so two people cannot take the last place. */
async function hold(tx: Tx, id: string): Promise<SharedEvent | null> {
  await engageDb(tx)
    .selectFrom('engage.event')
    .select('id')
    .where('id', '=', id)
    .forUpdate()
    .execute();
  return (await read(tx, [id]))[0] ?? null;
}

async function create(tx: Tx, by: string, input: SharedEventInput): Promise<string> {
  const { id } = await engageDb(tx)
    .insertInto('engage.event')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      ...values(input),
      created_by: by,
      updated_by: by,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

async function change(tx: Tx, by: string, id: string, input: SharedEventInput): Promise<void> {
  await engageDb(tx)
    .updateTable('engage.event')
    .set({ ...values(input), updated_by: by })
    .where('id', '=', id)
    .execute();
}

async function cancel(tx: Tx, by: string, id: string): Promise<void> {
  await engageDb(tx)
    .updateTable('engage.event')
    .set((eb) => ({ cancelled_at: eb.fn<Date>('now', []), cancelled_by: by, updated_by: by }))
    .where('id', '=', id)
    .where('cancelled_at', 'is', null)
    .execute();
}

/** Gives someone a place. Someone invited, or with a place already, keeps their one row. */
async function add(
  tx: Tx,
  by: string,
  place: {
    readonly eventId: string;
    readonly personId: string;
    readonly organisationId: string | null;
  },
): Promise<string> {
  const { id } = await engageDb(tx)
    .insertInto('engage.event_attendee')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      event_id: place.eventId,
      person_id: place.personId,
      organisation_id: place.organisationId,
      status: 'registered',
      source: 'staff',
      created_by: by,
      updated_by: by,
    }))
    .onConflict((oc) =>
      oc.columns(['tenant_id', 'event_id', 'person_id']).doUpdateSet({
        status: 'registered',
        organisation_id: place.organisationId,
        updated_by: by,
      }),
    )
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

async function remove(tx: Tx, attendeeId: string): Promise<void> {
  await engageDb(tx).deleteFrom('engage.event_attendee').where('id', '=', attendeeId).execute();
}

/** Records what became of people with places. */
async function record(
  tx: Tx,
  by: string,
  attendeeIds: readonly string[],
  status: AttendanceStatus,
): Promise<void> {
  const ids = [...attendeeIds];
  for (let at = 0; at < ids.length; at += BATCH) {
    await engageDb(tx)
      .updateTable('engage.event_attendee')
      .set({ status, updated_by: by })
      .where('id', 'in', ids.slice(at, at + BATCH))
      .execute();
  }
}

async function attendance(
  tx: Tx,
  attendeeIds: readonly string[],
): Promise<Map<string, AttendanceStatus>> {
  const ids = [...new Set(attendeeIds)];
  const found = new Map<string, AttendanceStatus>();
  for (let at = 0; at < ids.length; at += BATCH) {
    const rows = await engageDb(tx)
      .selectFrom('engage.event_attendee')
      .select(['id', 'status'])
      .where('id', 'in', ids.slice(at, at + BATCH))
      .execute();
    for (const row of rows) found.set(row.id, row.status as AttendanceStatus);
  }
  return found;
}

/** When what is recorded of any of these people last changed, or null where there are none. */
async function attendanceChangedAt(tx: Tx, attendeeIds: readonly string[]): Promise<Date | null> {
  const ids = [...new Set(attendeeIds)];
  let latest: Date | null = null;
  for (let at = 0; at < ids.length; at += BATCH) {
    const { changed } = await engageDb(tx)
      .selectFrom('engage.event_attendee')
      .select((eb) => eb.fn.max<Date | null>('updated_at').as('changed'))
      .where('id', 'in', ids.slice(at, at + BATCH))
      .executeTakeFirstOrThrow();
    if (changed !== null && (latest === null || changed > latest)) latest = changed;
  }
  return latest;
}

export const sharedEvents = {
  read,
  hold,
  create,
  change,
  cancel,
  add,
  remove,
  record,
  attendance,
  attendanceChangedAt,
} as const;
