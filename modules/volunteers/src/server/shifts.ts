// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Shifts and who has a place on them. A place is taken with the shift's row
// locked, so two people cannot take the last one. An overlap with another
// shift is pointed out before the place is taken, and whoever is taking it
// decides. Shifts repeat at the same time on the wall, so one set each week
// keeps its hour when the clocks change.

import { addDays, instantAt, localAt } from '@pixel-scientists/domain/platform';

import type {
  AttendanceInput,
  Booking,
  BookingInput,
  Shift,
  ShiftChange,
  ShiftInput,
  ShiftPage,
  ShiftQuery,
  ShiftSummary,
} from '../contracts/index.ts';
import {
  PAGE,
  encodeCursor,
  helpers,
  iso,
  pastMoment,
  tenantOf,
  toMillisecond,
  unique,
  volunteersDb,
  type Args,
  type Tx,
  type VolunteersContext,
  type VolunteersDependencies,
} from './context.ts';
import { DAY_MINUTES, minutesOn, removeHours } from './hours.ts';
import { volunteerTeller } from './notices.ts';

const HOUR = 60 * 60 * 1000;

/** The first instant of a local day, an hour in where the clocks skip midnight. */
export function dayStart(zone: string, day: string): Date {
  return (
    instantAt(zone, `${day}T00:00`) ??
    instantAt(zone, `${day}T01:00`) ??
    new Date(`${day}T00:00:00Z`)
  );
}

/** The same shift some weeks later, at the same times on the wall. */
export function weeksOn(
  zone: string,
  startsAt: Date,
  endsAt: Date,
  weeks: number,
): { readonly startsAt: Date; readonly endsAt: Date } {
  const later = (instant: Date): Date => {
    const local = localAt(zone, instant);
    const wanted = `${addDays(local.slice(0, 10), weeks * 7)}T${local.slice(11)}`;
    // A time the clocks skip that week falls back to the same number of hours on.
    return instantAt(zone, wanted) ?? new Date(instant.getTime() + weeks * 7 * 24 * HOUR);
  };
  if (weeks === 0) return { startsAt, endsAt };
  const start = later(startsAt);
  const end = later(endsAt);
  const length = end.getTime() - start.getTime();
  return {
    startsAt: start,
    endsAt:
      length > 0 && length <= 72 * HOUR
        ? end
        : new Date(start.getTime() + endsAt.getTime() - startsAt.getTime()),
  };
}

/** Which of these people have a place on another shift that overlaps this one. */
export async function clashing(
  tx: Tx,
  volunteerIds: readonly string[],
  shift: { readonly id: string; readonly starts_at: Date; readonly ends_at: Date },
): Promise<ReadonlySet<string>> {
  if (volunteerIds.length === 0) return new Set();
  const rows = await volunteersDb(tx)
    .selectFrom('volunteers.booking as b')
    .innerJoin('volunteers.shift as s', 's.id', 'b.shift_id')
    .select('b.volunteer_id')
    .where('b.volunteer_id', 'in', unique(volunteerIds))
    .where('b.status', 'in', ['booked', 'attended'])
    .where('s.id', '!=', shift.id)
    .where('s.status', '=', 'planned')
    .where('s.starts_at', '<', shift.ends_at)
    .where('s.ends_at', '>', shift.starts_at)
    .execute();
  return new Set(rows.map((row) => row.volunteer_id));
}

/** People active in a role now, by volunteer id. */
export async function activeIn(tx: Tx, roleId: string, volunteerId?: string) {
  return volunteersDb(tx)
    .selectFrom('volunteers.involvement as i')
    .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
    .innerJoin('volunteers.volunteer as v', 'v.id', 'i.volunteer_id')
    .select(['v.id', 'v.person_id'])
    .where('i.role_id', '=', roleId)
    .where('i.ended_on', 'is', null)
    .where('s.kind', '=', 'active')
    .where('v.left_on', 'is', null)
    .$if(volunteerId !== undefined, (query) => query.where('v.id', '=', volunteerId ?? ''))
    .orderBy('v.since_on')
    .orderBy('v.id')
    .limit(1000)
    .execute();
}

/**
 * When anybody's place on the shift, or the hours they gave, last changed, for
 * refusing attendance saved from an older copy of it (ADR 0089). The whole
 * list is saved at once, and no booking is ever deleted.
 */
async function attendanceTime(tx: Tx, shiftId: string): Promise<Date> {
  const rows = await volunteersDb(tx)
    .selectFrom('volunteers.booking as b')
    .leftJoin('volunteers.hours as h', 'h.booking_id', 'b.id')
    .select(['b.updated_at', 'h.updated_at as hours_at'])
    .where('b.shift_id', '=', shiftId)
    .execute();
  return rows
    .flatMap(({ updated_at, hours_at }) => [updated_at, ...(hours_at === null ? [] : [hours_at])])
    .reduce((newest, at) => (at > newest ? at : newest), new Date(0));
}

/** The same, holding the shift for the save, or null where there is none. */
export async function attendanceChange(tx: Tx, shiftId: string): Promise<Date | null> {
  return (await lockShift(tx, shiftId)) === undefined ? null : attendanceTime(tx, shiftId);
}

export async function lockShift(tx: Tx, shiftId: string) {
  return volunteersDb(tx)
    .selectFrom('volunteers.shift')
    .select([
      'id',
      'role_id',
      'series_id',
      'starts_at',
      'ends_at',
      'place',
      'note',
      'places',
      'self_booking',
      'status',
    ])
    .where('id', '=', shiftId)
    .forUpdate()
    .executeTakeFirst();
}

export type LockedShift = NonNullable<Awaited<ReturnType<typeof lockShift>>>;

async function takenOn(tx: Tx, shiftId: string): Promise<number> {
  const { n } = await volunteersDb(tx)
    .selectFrom('volunteers.booking')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('shift_id', '=', shiftId)
    .where('status', '!=', 'cancelled')
    .executeTakeFirstOrThrow();
  return Number(n);
}

/** Gives up every place on a shift to come, in one role or in all of them. */
export async function giveUpShifts(
  tx: Tx,
  context: VolunteersContext,
  volunteerId: string,
  roleId: string | null,
  now: Date,
): Promise<void> {
  await volunteersDb(tx)
    .updateTable('volunteers.booking')
    .set({ status: 'cancelled', updated_by: context.membership.id })
    .where('volunteer_id', '=', volunteerId)
    .where('status', '=', 'booked')
    .where('shift_id', 'in', (eb) =>
      eb
        .selectFrom('volunteers.shift')
        .select('id')
        .where('starts_at', '>', now)
        .$if(roleId !== null, (query) => query.where('role_id', '=', roleId ?? '')),
    )
    .execute();
}

/** Books a place on a locked shift, or says why it cannot be. */
export function placeTaker(deps: VolunteersDependencies) {
  const { refuse, now } = helpers(deps);
  const tell = volunteerTeller(deps);
  return async function takePlace(
    tx: Tx,
    context: VolunteersContext,
    shift: LockedShift,
    volunteerId: string,
    source: 'portal' | 'staff',
    goAhead: boolean,
  ): Promise<void> {
    if (shift.status === 'cancelled') throw refuse('shiftCancelled');
    if ((await activeIn(tx, shift.role_id, volunteerId)).length === 0) throw refuse('notInRole');
    const db = volunteersDb(tx);
    const kept = await db
      .selectFrom('volunteers.booking')
      .select(['id', 'status'])
      .where('shift_id', '=', shift.id)
      .where('volunteer_id', '=', volunteerId)
      .executeTakeFirst();
    // Taking a place twice takes it once.
    if (kept !== undefined && kept.status !== 'cancelled') return;
    if ((await takenOn(tx, shift.id)) >= shift.places) throw refuse('shiftFull');
    if (!goAhead && (await clashing(tx, [volunteerId], shift)).size > 0) {
      throw refuse(source === 'portal' ? 'yourClash' : 'clash');
    }
    const by = context.membership.id;
    const { id } =
      kept === undefined
        ? await db
            .insertInto('volunteers.booking')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              shift_id: shift.id,
              volunteer_id: volunteerId,
              source,
              created_by: by,
              updated_by: by,
            }))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await db
            .updateTable('volunteers.booking')
            .set({ status: 'booked', source, updated_by: by })
            .where('id', '=', kept.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'volunteers.booking.made',
      entityId: id,
      changes: { 'volunteers.booking.shift_id': { after: shift.id } },
    });
    if (source === 'staff' && shift.starts_at > now()) {
      await tell(tx, context, [{ volunteerId, kind: 'place_given', shiftId: shift.id }]);
    }
  };
}

export function shiftHandlers(deps: VolunteersDependencies) {
  const { refuse, field, place, now, namesOf, personOf } = helpers(deps);
  const takePlace = placeTaker(deps);
  const tell = volunteerTeller(deps);

  /** Everyone with a place on any of these shifts. */
  const holders = (tx: Tx, shiftIds: readonly string[]) =>
    volunteersDb(tx)
      .selectFrom('volunteers.booking as b')
      .innerJoin('volunteers.shift as s', 's.id', 'b.shift_id')
      .select(['b.volunteer_id', 'b.shift_id'])
      .where('b.shift_id', 'in', [...shiftIds])
      .where('b.status', '=', 'booked')
      .orderBy('s.starts_at')
      .orderBy('b.id')
      .execute();

  /** Shifts with their role and how many places are taken. */
  const summaries = (tx: Tx) =>
    volunteersDb(tx)
      .selectFrom('volunteers.shift as s')
      .innerJoin('volunteers.role as r', 'r.id', 's.role_id')
      .select((eb) => [
        's.id',
        's.role_id',
        'r.title',
        's.starts_at',
        's.ends_at',
        's.place',
        's.places',
        's.self_booking',
        's.status',
        eb
          .selectFrom('volunteers.booking as b')
          .select((inner) => inner.fn.countAll<string>().as('n'))
          .whereRef('b.shift_id', '=', 's.id')
          .where('b.status', '!=', 'cancelled')
          .as('taken'),
      ]);

  type SummaryRow = Awaited<ReturnType<ReturnType<typeof summaries>['executeTakeFirstOrThrow']>>;

  const toSummary = (row: SummaryRow): Omit<ShiftSummary, 'people'> => ({
    id: row.id,
    role: { id: row.role_id, title: row.title },
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    place: row.place,
    places: row.places,
    taken: Number(row.taken ?? 0),
    selfBooking: row.self_booking,
    status: row.status as ShiftSummary['status'],
  });

  /** Who has a place on each shift, by its id. */
  async function peopleOn(tx: Tx, shiftIds: readonly string[]) {
    const on = new Map<string, ShiftSummary['people']>(shiftIds.map((id) => [id, []]));
    if (shiftIds.length === 0) return on;
    const rows = await volunteersDb(tx)
      .selectFrom('volunteers.booking as b')
      .innerJoin('volunteers.volunteer as v', 'v.id', 'b.volunteer_id')
      .select(['b.shift_id', 'b.volunteer_id', 'v.person_id'])
      .where('b.shift_id', 'in', [...shiftIds])
      .where('b.status', '!=', 'cancelled')
      .orderBy('b.created_at')
      .orderBy('b.id')
      .execute();
    const names = await namesOf(tx, rows);
    for (const row of rows) {
      on.get(row.shift_id)?.push({
        volunteerId: row.volunteer_id,
        name: personOf(names, row.person_id).name,
      });
    }
    return on;
  }

  /** Shifts that start in a span, soonest first. */
  async function between(
    tx: Tx,
    span: { readonly from: Date; readonly to: Date },
    filters: Pick<ShiftQuery, 'role' | 'unfilled' | 'unrecorded' | 'cursor'>,
    limit: number,
  ): Promise<ShiftPage> {
    const after = place(filters.cursor);
    const matching = summaries(tx)
      .where('s.starts_at', '>=', span.from)
      .where('s.starts_at', '<', span.to)
      .$if(filters.role !== undefined, (query) => query.where('s.role_id', '=', filters.role ?? ''))
      .$if(filters.unfilled === 'yes', (query) =>
        query.where('s.status', '=', 'planned').where((eb) =>
          eb(
            eb
              .selectFrom('volunteers.booking as b')
              .select((inner) => inner.fn.countAll<number>().as('n'))
              .whereRef('b.shift_id', '=', 's.id')
              .where('b.status', '!=', 'cancelled'),
            '<',
            eb.ref('s.places'),
          ),
        ),
      )
      .$if(filters.unrecorded === 'yes', (query) =>
        query
          .where('s.status', '=', 'planned')
          .where('s.ends_at', '<', now())
          .where((eb) =>
            eb.exists(
              eb
                .selectFrom('volunteers.booking as b')
                .select('b.id')
                .whereRef('b.shift_id', '=', 's.id')
                .where('b.status', '=', 'booked'),
            ),
          ),
      );
    const { n } = await volunteersDb(tx)
      .selectFrom(matching.as('found'))
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    const rows = await matching
      .$if(after !== null, (query) =>
        query.where((eb) =>
          pastMoment(eb, 's.starts_at', 's.id', '>', after ?? { at: '', id: '' }),
        ),
      )
      .orderBy((eb) => toMillisecond(eb, 's.starts_at'))
      .orderBy('s.id')
      .limit(limit + 1)
      .execute();
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const on = await peopleOn(
      tx,
      page.map(({ id }) => id),
    );
    return {
      items: page.map((row) => ({ ...toSummary(row), people: on.get(row.id) ?? [] })),
      total: Number(n),
      nextCursor:
        rows.length > limit && last !== undefined
          ? encodeCursor({ at: iso(last.starts_at), id: last.id })
          : null,
    };
  }

  async function toShift(tx: Tx, shiftId: string): Promise<Shift> {
    const db = volunteersDb(tx);
    const row = await summaries(tx)
      .select(['s.note', 's.series_id', 's.updated_at'])
      .where('s.id', '=', shiftId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const bookings = await db
      .selectFrom('volunteers.booking as b')
      .innerJoin('volunteers.volunteer as v', 'v.id', 'b.volunteer_id')
      .leftJoin('volunteers.hours as h', 'h.booking_id', 'b.id')
      .select(['b.id', 'b.volunteer_id', 'v.person_id', 'b.status', 'b.source', 'h.minutes'])
      .where('b.shift_id', '=', shiftId)
      .orderBy('b.created_at')
      .orderBy('b.id')
      .execute();
    const placed = new Set(
      bookings.filter((entry) => entry.status !== 'cancelled').map((entry) => entry.volunteer_id),
    );
    const free = (await activeIn(tx, row.role_id)).filter((entry) => !placed.has(entry.id));
    const clashes = await clashing(
      tx,
      [...bookings.map((entry) => entry.volunteer_id), ...free.map((entry) => entry.id)],
      row,
    );
    const names = await namesOf(tx, [...bookings, ...free]);
    const series =
      row.series_id === null
        ? 0
        : Number(
            (
              await db
                .selectFrom('volunteers.shift')
                .select((eb) => eb.fn.countAll<string>().as('n'))
                .where('series_id', '=', row.series_id)
                .where('id', '!=', shiftId)
                .where('status', '=', 'planned')
                .where('starts_at', '>', row.starts_at)
                .executeTakeFirstOrThrow()
            ).n,
          );
    return {
      ...toSummary(row),
      note: row.note,
      seriesId: row.series_id,
      seriesToCome: series,
      bookings: bookings.map((entry): Booking => ({
        id: entry.id,
        volunteerId: entry.volunteer_id,
        person: personOf(names, entry.person_id),
        status: entry.status as Booking['status'],
        source: entry.source as Booking['source'],
        minutes: entry.minutes,
        clash: clashes.has(entry.volunteer_id),
      })),
      available: free.map((entry) => ({
        volunteerId: entry.id,
        name: personOf(names, entry.person_id).name,
        clash: clashes.has(entry.id),
      })),
      updatedAt: iso(row.updated_at),
      attendanceUpdatedAt: iso(await attendanceTime(tx, shiftId)),
    };
  }

  async function locked(tx: Tx, shiftId: string): Promise<LockedShift> {
    const row = await lockShift(tx, shiftId);
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function listVolunteerShifts({
    tx,
    input,
  }: Args<{ query: ShiftQuery }>): Promise<ShiftPage> {
    const { from, to, ...filters } = input.query;
    const { timeZone } = await tenantOf(tx);
    return between(
      tx,
      { from: dayStart(timeZone, from), to: dayStart(timeZone, addDays(to, 1)) },
      filters,
      PAGE,
    );
  }

  async function createVolunteerShifts({ tx, context, input }: Args<{ body: ShiftInput }>) {
    const { body } = input;
    const db = volunteersDb(tx);
    const role = await db
      .selectFrom('volunteers.role')
      .select('id')
      .where('id', '=', body.roleId)
      .executeTakeFirst();
    if (role === undefined) throw deps.notFound();
    const { timeZone } = await tenantOf(tx);
    const by = context.membership.id;
    const series = body.weeks > 1 ? crypto.randomUUID() : null;
    const made = await db
      .insertInto('volunteers.shift')
      .values((eb) =>
        Array.from({ length: body.weeks }, (_, week) => {
          const times = weeksOn(timeZone, new Date(body.startsAt), new Date(body.endsAt), week);
          return {
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            role_id: body.roleId,
            series_id: series,
            starts_at: times.startsAt,
            ends_at: times.endsAt,
            place: body.place,
            note: body.note,
            places: body.places,
            self_booking: body.selfBooking,
            created_by: by,
            updated_by: by,
          };
        }),
      )
      .returning(['id', 'starts_at'])
      .execute();
    for (const shift of made) {
      await context.audit.record({
        action: 'volunteers.shift.created',
        entityId: shift.id,
        changes: {
          'volunteers.shift.role_id': { after: body.roleId },
          'volunteers.shift.starts_at': { after: iso(shift.starts_at) },
          'volunteers.shift.places': { after: body.places },
        },
      });
    }
    const [first] = made.toSorted((a, b) => a.starts_at.getTime() - b.starts_at.getTime());
    if (first === undefined) throw deps.notFound();
    return { id: first.id, made: made.length, first: await toShift(tx, first.id) };
  }

  /** The answer a repeated request had the first time: the first shift, and how many it made. */
  async function replayShifts({ tx, id }: { readonly tx: Tx; readonly id: string | null }) {
    if (id === null) throw deps.notFound();
    const first = await toShift(tx, id);
    return { id, made: first.seriesToCome + 1, first };
  }

  async function getVolunteerShift({
    tx,
    input,
  }: Args<{ params: { shiftId: string } }>): Promise<Shift> {
    return toShift(tx, input.params.shiftId);
  }

  async function updateVolunteerShift({
    tx,
    context,
    input,
  }: Args<{ params: { shiftId: string }; body: ShiftChange }>): Promise<Shift> {
    const { shiftId } = input.params;
    const { body } = input;
    const row = await locked(tx, shiftId);
    if (row.status === 'cancelled') throw refuse('shiftCancelled');
    const moved =
      iso(row.starts_at) !== iso(new Date(body.startsAt)) ||
      iso(row.ends_at) !== iso(new Date(body.endsAt));
    if (moved && row.starts_at <= now()) throw refuse('shiftStarted');
    if (body.places < (await takenOn(tx, shiftId))) throw field('places', 'tooFewPlaces');
    await volunteersDb(tx)
      .updateTable('volunteers.shift')
      .set({
        starts_at: new Date(body.startsAt),
        ends_at: new Date(body.endsAt),
        place: body.place,
        note: body.note,
        places: body.places,
        self_booking: body.selfBooking,
        updated_by: context.membership.id,
      })
      .where('id', '=', shiftId)
      .execute();
    await context.audit.record({
      action: 'volunteers.shift.changed',
      entityId: shiftId,
      changes: {
        ...(moved
          ? {
              'volunteers.shift.starts_at': { before: iso(row.starts_at), after: body.startsAt },
              'volunteers.shift.ends_at': { before: iso(row.ends_at), after: body.endsAt },
            }
          : {}),
        ...(row.place === body.place
          ? {}
          : { 'volunteers.shift.place': { before: row.place, after: body.place } }),
        'volunteers.shift.places': { before: row.places, after: body.places },
        ...(row.note === body.note
          ? {}
          : { 'volunteers.shift.note': { before: row.note, after: body.note } }),
      },
    });
    if (new Date(body.startsAt) > now() && (moved || row.place !== body.place)) {
      const people = await holders(tx, [shiftId]);
      await tell(
        tx,
        context,
        people.map((entry) => ({ volunteerId: entry.volunteer_id, kind: 'shift_moved', shiftId })),
      );
    }
    return toShift(tx, shiftId);
  }

  async function cancelVolunteerShift({
    tx,
    context,
    input,
  }: Args<{ params: { shiftId: string }; body: { series: boolean } }>): Promise<Shift> {
    const row = await locked(tx, input.params.shiftId);
    if (row.status === 'cancelled') throw refuse('shiftCancelled');
    if (row.starts_at <= now()) throw refuse('shiftStarted');
    const series = input.body.series ? row.series_id : null;
    const cancelled = await volunteersDb(tx)
      .updateTable('volunteers.shift')
      .set({ status: 'cancelled', updated_by: context.membership.id })
      .where('status', '=', 'planned')
      .$if(series === null, (query) => query.where('id', '=', row.id))
      .$if(series !== null, (query) =>
        query.where('series_id', '=', series).where('starts_at', '>=', row.starts_at),
      )
      .returning('id')
      .execute();
    for (const shift of cancelled) {
      await context.audit.record({
        action: 'volunteers.shift.cancelled',
        entityId: shift.id,
        changes: { 'volunteers.shift.status': { before: 'planned', after: 'cancelled' } },
      });
    }
    // One email each, however many of a series they had a place on.
    const lost = new Map<string, { shiftId: string; shifts: number }>();
    const people = await holders(
      tx,
      cancelled.map(({ id }) => id),
    );
    for (const { volunteer_id: id, shift_id: shiftId } of people) {
      const first = lost.get(id);
      lost.set(id, { shiftId: first?.shiftId ?? shiftId, shifts: (first?.shifts ?? 0) + 1 });
    }
    await tell(
      tx,
      context,
      [...lost].map(([volunteerId, places]) => ({
        volunteerId,
        kind: 'shift_cancelled',
        ...places,
      })),
    );
    return toShift(tx, row.id);
  }

  async function bookVolunteer({
    tx,
    context,
    input,
  }: Args<{ params: { shiftId: string }; body: BookingInput }>): Promise<Shift> {
    const shift = await locked(tx, input.params.shiftId);
    await takePlace(tx, context, shift, input.body.volunteerId, 'staff', input.body.goAhead);
    return toShift(tx, shift.id);
  }

  /** Records who came. The time of someone who came is hours a member has confirmed. */
  async function recordAttendance({
    tx,
    context,
    input,
  }: Args<{ params: { shiftId: string }; body: AttendanceInput }>): Promise<Shift> {
    const db = volunteersDb(tx);
    const shift = await locked(tx, input.params.shiftId);
    if (shift.status === 'cancelled') throw refuse('shiftCancelled');
    const { people } = input.body;
    const started = shift.starts_at <= now();
    if (!started && people.some(({ status }) => status === 'attended' || status === 'missed')) {
      throw refuse('shiftNotStarted');
    }
    const bookings = new Map(
      (
        await db
          .selectFrom('volunteers.booking as b')
          .innerJoin('volunteers.volunteer as v', 'v.id', 'b.volunteer_id')
          .leftJoin('volunteers.hours as h', 'h.booking_id', 'b.id')
          .select([
            'b.id',
            'b.volunteer_id',
            'v.person_id',
            'b.status',
            'h.id as hours_id',
            'h.minutes',
            'h.role_id as hours_role_id',
            'h.status as hours_status',
          ])
          .where('b.shift_id', '=', shift.id)
          .execute()
      ).map((row) => [row.id, row]),
    );
    const by = context.membership.id;
    const mine = await deps.personFor(tx, context.session.userId);
    const workedOn = localAt((await tenantOf(tx)).timeZone, shift.starts_at).slice(0, 10);
    for (const entry of people) {
      const row = bookings.get(entry.bookingId);
      if (row === undefined) throw refuse('notBooked');
      if (row.status !== entry.status) {
        await db
          .updateTable('volunteers.booking')
          .set({ status: entry.status, updated_by: by })
          .where('id', '=', row.id)
          .execute();
        await context.audit.record({
          action: 'volunteers.booking.changed',
          entityId: row.id,
          changes: { 'volunteers.booking.status': { before: row.status, after: entry.status } },
        });
        if (!started && entry.status === 'cancelled') {
          await tell(tx, context, [
            { volunteerId: row.volunteer_id, kind: 'place_taken', shiftId: shift.id },
          ]);
        }
      }
      const minutes = entry.status === 'attended' ? entry.minutes : null;
      if (minutes === null) {
        if (row.hours_id !== null) {
          await removeHours(tx, context, {
            id: row.hours_id,
            role_id: row.hours_role_id ?? shift.role_id,
            status: row.hours_status ?? 'confirmed',
            minutes: row.minutes ?? 0,
            worked_on: workedOn,
          });
        }
        continue;
      }
      if (minutes === row.minutes) continue;
      const already = await minutesOn(tx, row.volunteer_id, workedOn, row.hours_id);
      if (already + minutes > DAY_MINUTES) throw refuse('dayFull');
      // Nobody confirms their own time, so a member's own waits for another member.
      const confirmed = row.person_id !== mine;
      const saved =
        row.hours_id === null
          ? await db
              .insertInto('volunteers.hours')
              .values((eb) => ({
                tenant_id: eb.fn<string>('app.current_tenant_id', []),
                volunteer_id: row.volunteer_id,
                role_id: shift.role_id,
                booking_id: row.id,
                worked_on: workedOn,
                minutes,
                status: confirmed ? 'confirmed' : 'logged',
                decided_at: confirmed ? eb.fn<Date>('now', []) : null,
                decided_by: confirmed ? by : null,
                created_by: by,
                updated_by: by,
              }))
              .returning('id')
              .executeTakeFirstOrThrow()
          : await db
              .updateTable('volunteers.hours')
              .set((eb) => ({
                minutes,
                status: confirmed ? 'confirmed' : 'logged',
                decided_at: confirmed ? eb.fn<Date>('now', []) : null,
                decided_by: confirmed ? by : null,
                updated_by: by,
              }))
              .where('id', '=', row.hours_id)
              .returning('id')
              .executeTakeFirstOrThrow();
      await context.audit.record({
        action: row.hours_id === null ? 'volunteers.hours.logged' : 'volunteers.hours.changed',
        entityId: saved.id,
        changes: {
          'volunteers.hours.minutes': {
            ...(row.minutes === null ? {} : { before: row.minutes }),
            after: minutes,
          },
        },
      });
    }
    if ((await takenOn(tx, shift.id)) > shift.places) throw refuse('shiftFull');
    return toShift(tx, shift.id);
  }

  return {
    between,
    handlers: {
      listVolunteerShifts,
      createVolunteerShifts,
      replayShifts,
      getVolunteerShift,
      updateVolunteerShift,
      cancelVolunteerShift,
      bookVolunteer,
      recordAttendance,
    },
  };
}
