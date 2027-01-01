// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading events for members: the shared record of each, with what this
// module keeps beside it. What an event costs, whether it can be booked and
// whether it is over are worked out here once, for staff and members alike.

import type { AttendanceStatus } from '@pixel-scientists/engage/contracts';

import type { MemberEventSummary, MemberPlace } from '../contracts/index.ts';
import { membershipDb, type MembershipDependencies, type SharedEvent, type Tx } from './context.ts';

const eventColumns = [
  'id',
  'event_id',
  'starts_time',
  'ends_time',
  'open',
  'price_minor',
  'joining_words',
  'updated_at',
] as const;

/** The members' side of every event, or of those named. */
export const eventRows = (tx: Tx) =>
  membershipDb(tx)
    .selectFrom('membership.event')
    .select((eb) => [...eventColumns, eb.cast<string | null>('closes_on', 'text').as('closes_on')]);

export type EventRow = Awaited<ReturnType<ReturnType<typeof eventRows>['executeTakeFirstOrThrow']>>;

export interface FullEvent {
  readonly row: EventRow;
  readonly shared: SharedEvent;
}

/** The last day of an event. */
export const lastDay = ({ shared }: FullEvent): string => shared.endsOn ?? shared.startsOn;

/** When it last changed: the shared event, or what members need beside it. */
export const changedAt = ({ row, shared }: FullEvent): Date =>
  shared.updatedAt > row.updated_at ? shared.updatedAt : row.updated_at;

export const isOver = (event: FullEvent, today: string): boolean => lastDay(event) < today;

export const placesLeft = ({ shared }: FullEvent): number | null =>
  shared.capacity === null ? null : Math.max(0, shared.capacity - shared.taken);

/** Whether members can book now: it has not begun, and neither the day nor the room has run out. */
export const canBook = (event: FullEvent, today: string): boolean =>
  event.row.open &&
  !event.shared.cancelled &&
  event.shared.startsOn >= today &&
  (event.row.closes_on === null || event.row.closes_on >= today) &&
  placesLeft(event) !== 0;

export const cameAs = (status: AttendanceStatus | undefined): boolean =>
  status === 'attended' || status === 'spoke';

export function eventReads(deps: Pick<MembershipDependencies, 'events'>) {
  async function withShared(tx: Tx, rows: readonly EventRow[]): Promise<FullEvent[]> {
    const byId = new Map(rows.map((row) => [row.event_id, row]));
    return (await deps.events.read(tx, [...byId.keys()])).flatMap((shared) => {
      const row = byId.get(shared.id);
      return row === undefined ? [] : [{ row, shared }];
    });
  }

  /** Every event for members, soonest first. */
  const every = async (tx: Tx): Promise<FullEvent[]> =>
    withShared(tx, await eventRows(tx).execute());

  const bookingRows = (tx: Tx) =>
    membershipDb(tx)
      .selectFrom('membership.booking')
      .select([
        'id',
        'event_id',
        'member_id',
        'person_id',
        'attendee_id',
        'source',
        'charge_id',
        'created_at',
      ])
      .where('status', '=', 'booked')
      .orderBy('created_at')
      .orderBy('id');

  type BookingRow = Awaited<ReturnType<ReturnType<typeof bookingRows>['execute']>>[number];

  /** Places, with what is recorded of each. */
  async function recordedOn(tx: Tx, rows: readonly BookingRow[]) {
    const recorded = await deps.events.attendance(
      tx,
      rows.flatMap((row) => row.attendee_id ?? []),
    );
    return rows.map((row) => ({ ...row, attendance: recorded.get(row.attendee_id ?? '') }));
  }

  /** Every place members hold at the events. */
  async function places(tx: Tx, eventIds: readonly string[]) {
    if (eventIds.length === 0) return [];
    return recordedOn(
      tx,
      await bookingRows(tx)
        .where('event_id', 'in', [...eventIds])
        .execute(),
    );
  }

  /** The latest events a member has had a place at, newest first. */
  async function placesOf(
    tx: Tx,
    namesOf: MembershipDependencies['people'],
    memberId: string,
    limit: number,
  ): Promise<MemberPlace[]> {
    const held = await recordedOn(
      tx,
      await bookingRows(tx).where('member_id', '=', memberId).execute(),
    );
    if (held.length === 0) return [];
    const events = new Map(
      (
        await withShared(
          tx,
          await eventRows(tx)
            .where(
              'id',
              'in',
              held.map((place) => place.event_id),
            )
            .execute(),
        )
      ).map((event) => [event.row.id, event.shared] as const),
    );
    const people = await namesOf(
      tx,
      held.map((place) => place.person_id),
    );
    return held
      .flatMap((place) => {
        const shared = events.get(place.event_id);
        return shared === undefined
          ? []
          : [
              {
                id: place.id,
                eventId: place.event_id,
                title: shared.title,
                startsOn: shared.startsOn,
                person: people.get(place.person_id)?.name ?? null,
                attendance: place.attendance ?? null,
                cancelled: shared.cancelled,
              },
            ];
      })
      .sort((a, b) => b.startsOn.localeCompare(a.startsOn) || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async function summaries(
    tx: Tx,
    events: readonly FullEvent[],
    today: string,
  ): Promise<MemberEventSummary[]> {
    const booked = await places(
      tx,
      events.map((event) => event.row.id),
    );
    return events.map((event) => {
      const { row, shared } = event;
      const own = booked.filter((place) => place.event_id === row.id);
      const toRecord =
        shared.cancelled || !isOver(event, today)
          ? 0
          : own.filter((place) => place.attendance === 'registered').length;
      return {
        id: row.id,
        title: shared.title,
        kind: shared.kind,
        startsOn: shared.startsOn,
        endsOn: shared.endsOn,
        startsTime: row.starts_time,
        endsTime: row.ends_time,
        place: shared.place,
        capacity: shared.capacity,
        taken: shared.taken,
        booked: own.length,
        came: own.filter((place) => cameAs(place.attendance)).length,
        open: row.open,
        closesOn: row.closes_on,
        cancelled: shared.cancelled,
        toRecord,
        priceMinor: Number(row.price_minor),
      };
    });
  }

  /** What a place costs each grade that has a price of its own, by event. */
  async function pricesOf(
    tx: Tx,
    eventIds: readonly string[],
  ): Promise<ReadonlyMap<string, ReadonlyMap<string, number>>> {
    if (eventIds.length === 0) return new Map();
    const rows = await membershipDb(tx)
      .selectFrom('membership.event_price')
      .select(['event_id', 'grade_id', 'price_minor'])
      .where('event_id', 'in', [...eventIds])
      .execute();
    const found = new Map<string, Map<string, number>>();
    for (const row of rows) {
      const own = found.get(row.event_id) ?? new Map<string, number>();
      own.set(row.grade_id, Number(row.price_minor));
      found.set(row.event_id, own);
    }
    return found;
  }

  return { every, withShared, places, placesOf, summaries, pricesOf };
}
