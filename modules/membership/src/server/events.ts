// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Events for members: what a place costs each grade, who has one, and who
// came. The event and its list of people are the shared record that
// Communications keeps, so an event made here shows there too, and a place
// taken either way counts towards the same number of places.

import { addDays, formatMoney, type Currency } from '@pixel-scientists/domain/platform';

import type {
  BookPlace,
  EventBooking,
  MemberEvent,
  MemberEventInput,
  MemberEventPage,
  MemberEventQuery,
  RecordAttendance,
  Source,
} from '../contracts/index.ts';
import { formatWhen } from '../contracts/index.ts';
import { billing, chargeWords, holdCharges, paidTowards } from './billing.ts';
import {
  auditLines,
  currencyOf,
  helpers,
  iso,
  membershipDb,
  PAGE,
  paged,
  tenant,
  unique,
  type Args,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import {
  canBook,
  changedAt,
  eventReads,
  eventRows,
  isOver,
  placesLeft,
  type FullEvent,
} from './event-reads.ts';
import { memberReads, standingFor, type MemberRow } from './rows.ts';
import { gradesById, readRules } from './settings.ts';
import { inGoodStanding } from './terms.ts';

/** "23 January 2027, 10am to 4pm, at Harbour library". */
const whereAndWhen = (event: Parameters<typeof formatWhen>[0] & { readonly place: string }) =>
  `${formatWhen(event)}${event.place === '' ? '' : `, at ${event.place}`}`;

export interface OnEvent<P = object> {
  readonly params: { eventId: string } & P;
}

export interface Booking {
  readonly id: string;
  readonly member_id: string;
  readonly attendee_id: string | null;
  readonly charge_id: string | null;
}

/** When who came was last recorded for the members at an event, or anyone last took a place. */
async function attendanceTime(
  tx: Tx,
  deps: Pick<MembershipDependencies, 'events'>,
  eventId: string,
): Promise<Date> {
  const places = await eventReads(deps).places(tx, [eventId]);
  const changed = await deps.events.attendanceChangedAt(
    tx,
    places.flatMap((place) => place.attendee_id ?? []),
  );
  return changed ?? new Date(0);
}

/** The same, holding the event for the save, or null where there is none. */
export async function memberAttendanceChange(
  tx: Tx,
  deps: Pick<MembershipDependencies, 'events'>,
  eventId: string,
): Promise<Date | null> {
  const row = await eventRows(tx).where('id', '=', eventId).executeTakeFirst();
  if (row === undefined || (await deps.events.hold(tx, row.event_id)) === null) return null;
  return attendanceTime(tx, deps, eventId);
}

export function memberEventHandlers(deps: MembershipDependencies) {
  const { refuse, field, place, today: todayFor } = helpers(deps);
  const events = eventReads(deps);
  const reads = memberReads(deps);
  const bills = billing(deps);

  type Place = Awaited<ReturnType<typeof events.places>>[number];

  async function read(tx: Tx, eventId: string): Promise<FullEvent> {
    const row = await eventRows(tx).where('id', '=', eventId).executeTakeFirst();
    const [event] = row === undefined ? [] : await events.withShared(tx, [row]);
    if (event === undefined) throw deps.notFound();
    return event;
  }

  /** An event held, so its last place goes to one person. */
  async function hold(tx: Tx, eventId: string): Promise<FullEvent> {
    const { row } = await read(tx, eventId);
    const shared = await deps.events.hold(tx, row.event_id);
    if (shared === null) throw deps.notFound();
    return { row, shared };
  }

  async function bookingsOf(tx: Tx, eventId: string): Promise<EventBooking[]> {
    const rows = await events.places(tx, [eventId]);
    const members = await reads.labels(
      tx,
      rows.map((row) => row.member_id),
    );
    const people = await deps.people(
      tx,
      rows.map((row) => row.person_id),
    );
    const chargeIds = rows.flatMap((row) => row.charge_id ?? []);
    const charges = new Map(
      chargeIds.length === 0
        ? []
        : (
            await membershipDb(tx)
              .selectFrom('membership.charge')
              .select(['id', 'amount_minor', 'status'])
              .where('id', 'in', chargeIds)
              .execute()
          ).map((charge) => [charge.id, charge] as const),
    );
    const paid = await paidTowards(tx, chargeIds);
    return rows.map((row) => {
      const charge = charges.get(row.charge_id ?? '');
      return {
        id: row.id,
        member: members.get(row.member_id) ?? reads.unknown(row.member_id),
        personId: row.person_id,
        person: people.get(row.person_id)?.name ?? null,
        source: row.source as Source,
        attendance: row.attendance ?? null,
        chargeId: row.charge_id,
        owedMinor:
          charge?.status === 'open'
            ? Math.max(0, Number(charge.amount_minor) - (paid.get(charge.id) ?? 0))
            : 0,
      };
    });
  }

  async function toEvent(tx: Tx, eventId: string): Promise<MemberEvent> {
    const event = await read(tx, eventId);
    const [summary] = await events.summaries(tx, [event], await todayFor(tx));
    if (summary === undefined) throw deps.notFound();
    const grades = await gradesById(tx);
    const prices = (await events.pricesOf(tx, [eventId])).get(eventId) ?? new Map<string, number>();
    return {
      ...summary,
      currency: (await readRules(tx))?.currency ?? (await currencyOf(tx)),
      description: event.shared.description,
      joiningWords: event.row.joining_words,
      prices: [...grades.values()].flatMap((grade) => {
        const priceMinor = prices.get(grade.id);
        return priceMinor === undefined
          ? []
          : [{ gradeId: grade.id, grade: grade.name, priceMinor }];
      }),
      bookings: await bookingsOf(tx, eventId),
      updatedAt: iso(changedAt(event)),
      attendanceUpdatedAt: iso(await attendanceTime(tx, deps, eventId)),
    };
  }

  async function listMemberEvents({
    tx,
    input,
  }: Args<{ query: MemberEventQuery }>): Promise<MemberEventPage> {
    const { when = 'coming', cursor } = input.query;
    const after = place(cursor);
    const today = await todayFor(tx);
    const past = when === 'past';
    // An organisation has events by the hundred at most, so they are read together and paged here.
    const found = (await events.every(tx)).filter((event) => isOver(event, today) === past);
    if (past) found.reverse();
    const at = after === null ? 0 : found.findIndex((event) => event.row.id === after.id) + 1;
    const { items, nextCursor } = paged(found.slice(at, at + PAGE + 1), (event) => ({
      at: event.shared.startsOn,
      id: event.row.id,
    }));
    return {
      items: await events.summaries(tx, items, today),
      total: found.length,
      nextCursor,
      currency: (await readRules(tx))?.currency ?? (await currencyOf(tx)),
    };
  }

  async function writePrices(
    tx: Tx,
    context: MembershipContext,
    eventId: string,
    prices: MemberEventInput['prices'],
  ): Promise<void> {
    const db = membershipDb(tx);
    const grades = await gradesById(tx);
    if (prices.some((price) => !grades.has(price.gradeId))) throw field('prices', 'gradeGone');
    await db.deleteFrom('membership.event_price').where('event_id', '=', eventId).execute();
    if (prices.length === 0) return;
    await db
      .insertInto('membership.event_price')
      .values((eb) =>
        prices.map((price) => ({
          tenant_id: tenant(eb),
          event_id: eventId,
          grade_id: price.gradeId,
          price_minor: price.priceMinor,
          created_by: context.membership.id,
        })),
      )
      .execute();
  }

  /** What a place costs each grade that has a price of its own, in words for the audit log. */
  async function priceLines(tx: Tx, eventId: string): Promise<string[]> {
    const prices = (await events.pricesOf(tx, [eventId])).get(eventId) ?? new Map<string, number>();
    const currency = ((await readRules(tx))?.currency ?? (await currencyOf(tx))) as Currency;
    return [...(await gradesById(tx)).values()].flatMap(({ id, name }) => {
      const amountMinor = prices.get(id);
      return amountMinor === undefined
        ? []
        : [`${name}: ${formatMoney({ amountMinor, currency })}`];
    });
  }

  /** The columns whose value changed, each with what it was and what it is. */
  const changed = (table: string, columns: Readonly<Record<string, readonly [unknown, unknown]>>) =>
    Object.fromEntries(
      Object.entries(columns).flatMap(([column, [before, after]]) =>
        before === after ? [] : [[`${table}.${column}`, { before, after }]],
      ),
    );

  const ownValues = (body: MemberEventInput) => ({
    starts_time: body.startsTime,
    ends_time: body.endsTime,
    open: body.open,
    closes_on: body.closesOn,
    price_minor: body.priceMinor,
    joining_words: body.joiningWords,
  });

  async function createMemberEvent({
    tx,
    context,
    input,
  }: Args<{ body: MemberEventInput }>): Promise<MemberEvent> {
    const { body } = input;
    const by = context.membership.id;
    await bills.rulesNow(tx);
    const sharedId = await deps.events.create(tx, by, body);
    const { id } = await membershipDb(tx)
      .insertInto('membership.event')
      .values((eb) => ({
        tenant_id: tenant(eb),
        event_id: sharedId,
        ...ownValues(body),
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writePrices(tx, context, id, body.prices);
    await context.audit.record({ action: 'membership.event.created', entityId: id });
    return toEvent(tx, id);
  }

  const getMemberEvent = ({ tx, input }: Args<OnEvent>): Promise<MemberEvent> =>
    toEvent(tx, input.params.eventId);

  async function updateMemberEvent({
    tx,
    context,
    input,
  }: Args<OnEvent & { body: MemberEventInput }>): Promise<MemberEvent> {
    const { body } = input;
    const by = context.membership.id;
    const { row, shared } = await hold(tx, input.params.eventId);
    if (shared.cancelled) throw refuse('eventCancelled');
    if (body.capacity !== null && body.capacity < shared.taken) {
      throw field('capacity', 'eventUsed');
    }
    const pricesBefore = await priceLines(tx, row.id);
    await deps.events.change(tx, by, shared.id, body);
    await membershipDb(tx)
      .updateTable('membership.event')
      .set({ ...ownValues(body), updated_by: by })
      .where('id', '=', row.id)
      .execute();
    await writePrices(tx, context, row.id, body.prices);
    const pricesAfter = await priceLines(tx, row.id);
    await context.audit.record({
      action: 'membership.event.changed',
      entityId: row.id,
      changes: {
        ...changed('engage.event', {
          title: [shared.title, body.title],
          starts_on: [shared.startsOn, body.startsOn],
          ends_on: [shared.endsOn, body.endsOn],
          place: [shared.place, body.place],
          capacity: [shared.capacity, body.capacity],
          kind: [shared.kind, body.kind],
          description: [shared.description, body.description],
        }),
        ...changed('membership.event', {
          starts_time: [row.starts_time, body.startsTime],
          ends_time: [row.ends_time, body.endsTime],
          open: [row.open, body.open],
          closes_on: [row.closes_on, body.closesOn],
          price_minor: [Number(row.price_minor), body.priceMinor],
          joining_words: [row.joining_words, body.joiningWords],
        }),
        ...(pricesBefore.join() === pricesAfter.join()
          ? {}
          : {
              'membership.event_price.price_minor': {
                before: auditLines(pricesBefore),
                after: auditLines(pricesAfter),
              },
            }),
      },
    });
    const [from, to] = [
      whereAndWhen({ ...shared, startsTime: row.starts_time, endsTime: row.ends_time }),
      whereAndWhen(body),
    ];
    if (from !== to && (body.endsOn ?? body.startsOn) >= (await todayFor(tx))) {
      const told = new Set<string>();
      for (const booking of await events.places(tx, [row.id])) {
        if (told.has(booking.person_id)) continue;
        told.add(booking.person_id);
        await bills.tellMoved(tx, context, booking, { from, to });
      }
    }
    return toEvent(tx, row.id);
  }

  /**
   * An event held to give places back, after the members who have them and
   * before what they were asked for. Every change holds them in that order,
   * so a payment being recorded and a place being given up wait for each other.
   */
  async function holdWithMembers(
    tx: Tx,
    eventId: string,
    whose: (booking: Place) => boolean,
  ): Promise<{ readonly event: FullEvent; readonly bookings: Place[] }> {
    const members = (await events.places(tx, [eventId])).filter(whose).map((row) => row.member_id);
    if (members.length > 0) await reads.holdAll(tx, members);
    const event = await hold(tx, eventId);
    return { event, bookings: (await events.places(tx, [eventId])).filter(whose) };
  }

  /** Cancels what was asked for a place, unless some of it has been paid. */
  async function dropCharge(
    tx: Tx,
    context: MembershipContext,
    chargeId: string | null,
  ): Promise<'gone' | 'paid'> {
    if (chargeId === null) return 'gone';
    const [charge] = await holdCharges(tx, [chargeId]);
    if (((await paidTowards(tx, [chargeId])).get(chargeId) ?? 0) > 0) return 'paid';
    if (charge?.status === 'open') await bills.cancelCharge(tx, context, chargeId);
    return 'gone';
  }

  async function release(tx: Tx, context: MembershipContext, booking: Booking): Promise<void> {
    await membershipDb(tx)
      .updateTable('membership.booking')
      .set({ status: 'cancelled', updated_by: context.membership.id })
      .where('id', '=', booking.id)
      .execute();
    await context.audit.record({ action: 'membership.booking.cancelled', entityId: booking.id });
  }

  async function cancelMemberEvent({ tx, context, input }: Args<OnEvent>): Promise<MemberEvent> {
    const { event, bookings } = await holdWithMembers(tx, input.params.eventId, () => true);
    if (event.shared.cancelled) throw refuse('eventCancelled');
    if (isOver(event, await todayFor(tx))) throw refuse('eventOver');
    await deps.events.cancel(tx, context.membership.id, event.shared.id);
    // Who had a place stays on the record. A place already paid for keeps its amount, for staff to refund.
    const told = new Set<string>();
    for (const booking of bookings) {
      await dropCharge(tx, context, booking.charge_id);
      if (told.has(booking.member_id)) continue;
      told.add(booking.member_id);
      await bills.tell(tx, context, await reads.hold(tx, booking.member_id), 'event');
    }
    await context.audit.record({
      action: 'membership.event.cancelled',
      entityId: event.row.id,
    });
    return toEvent(tx, event.row.id);
  }

  /**
   * Gives one person a place, asking for what it costs their grade. The
   * event is held first, so two people cannot take the last place.
   */
  async function book(
    tx: Tx,
    context: MembershipContext,
    event: FullEvent,
    member: MemberRow,
    personId: string,
    source: Source,
  ): Promise<void> {
    const db = membershipDb(tx);
    const by = context.membership.id;
    const today = await todayFor(tx);
    const rules = await bills.rulesNow(tx);
    if (event.shared.cancelled) throw refuse('eventCancelled');
    if (isOver(event, today)) throw refuse('eventOver');
    if (!inGoodStanding(standingFor(member, today, rules.grace_days))) throw refuse('notStanding');
    const before = await db
      .selectFrom('membership.booking')
      .select(['id', 'status'])
      .where('event_id', '=', event.row.id)
      .where('person_id', '=', personId)
      .executeTakeFirst();
    if (before?.status === 'booked') throw refuse('booked');
    if (placesLeft(event) === 0) throw refuse('full');
    if (source === 'portal' && !canBook(event, today)) throw refuse('notOpen');
    const price =
      (await events.pricesOf(tx, [event.row.id])).get(event.row.id)?.get(member.grade_id) ??
      Number(event.row.price_minor);
    // Before it happens, however long the organisation gives people to pay.
    const soon = addDays(today, rules.pay_days);
    const begins = event.shared.startsOn > today ? event.shared.startsOn : today;
    const chargeId =
      price === 0
        ? null
        : await bills.ask(tx, context, {
            memberId: member.id,
            kind: 'event',
            words: chargeWords.event(event.shared.title),
            amount: price,
            dueOn: soon < begins ? soon : begins,
            currency: rules.currency,
          });
    const attendeeId = await deps.events.add(tx, by, {
      eventId: event.shared.id,
      personId,
      organisationId: member.organisation_id,
    });
    const place = {
      member_id: member.id,
      attendee_id: attendeeId,
      source,
      charge_id: chargeId,
      updated_by: by,
    };
    const { id } =
      before === undefined
        ? await db
            .insertInto('membership.booking')
            .values((eb) => ({
              tenant_id: tenant(eb),
              event_id: event.row.id,
              person_id: personId,
              ...place,
              created_by: by,
            }))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await db
            .updateTable('membership.booking')
            .set({ ...place, status: 'booked' })
            .where('id', '=', before.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'membership.booking.made', entityId: id });
  }

  async function bookMemberPlace({
    tx,
    context,
    input,
  }: Args<OnEvent & { body: BookPlace }>): Promise<MemberEvent> {
    const { memberId, personId } = input.body;
    const member = await reads.hold(tx, memberId);
    const event = await hold(tx, input.params.eventId);
    const who = member.person_id ?? personId;
    if (who === null) throw field('personId', 'chooseWho');
    if (member.person_id !== null && personId !== null && personId !== member.person_id) {
      throw field('personId', 'chooseWho');
    }
    if (member.organisation_id !== null) {
      if (!(await deps.isContact(tx, who, member.organisation_id))) {
        throw field('personId', 'noContact');
      }
    }
    await book(tx, context, event, member, who, 'staff');
    await bills.tell(tx, context, member, 'event');
    return toEvent(tx, event.row.id);
  }

  /** Gives a place back, unless it has been paid for. */
  async function giveUp(
    tx: Tx,
    context: MembershipContext,
    event: FullEvent,
    booking: Booking,
  ): Promise<'done' | 'paid'> {
    if ((await dropCharge(tx, context, booking.charge_id)) === 'paid') return 'paid';
    await release(tx, context, booking);
    // Its row among the event's people goes too, so the place can be taken again.
    if (booking.attendee_id !== null && !event.shared.cancelled) {
      await deps.events.remove(tx, booking.attendee_id);
    }
    return 'done';
  }

  async function cancelMemberPlace({
    tx,
    context,
    input,
  }: Args<OnEvent<{ bookingId: string }>>): Promise<MemberEvent> {
    const { eventId, bookingId } = input.params;
    const { event, bookings } = await holdWithMembers(tx, eventId, ({ id }) => id === bookingId);
    const [booking] = bookings;
    if (booking === undefined) throw deps.notFound();
    if (isOver(event, await todayFor(tx))) throw refuse('eventOver');
    if ((await giveUp(tx, context, event, booking)) === 'paid') throw refuse('placePaid');
    await bills.tell(tx, context, await reads.hold(tx, booking.member_id), 'event');
    return toEvent(tx, eventId);
  }

  async function recordMemberAttendance({
    tx,
    context,
    input,
  }: Args<OnEvent & { body: RecordAttendance }>): Promise<MemberEvent> {
    const { bookingIds, attendance } = input.body;
    const { eventId } = input.params;
    const event = await hold(tx, eventId);
    if (event.shared.cancelled) throw refuse('eventCancelled');
    if (event.shared.startsOn > (await todayFor(tx))) throw refuse('eventNotOver');
    const wanted = new Set(unique(bookingIds));
    const chosen = (await events.places(tx, [eventId])).filter(({ id }) => wanted.has(id));
    if (chosen.length !== wanted.size) throw deps.notFound();
    // Communications may have taken someone off the event's list since they booked.
    const listed = chosen.filter((booking) => booking.attendee_id !== null);
    await deps.events.record(
      tx,
      context.membership.id,
      listed.flatMap((booking) => booking.attendee_id ?? []),
      attendance,
    );
    for (const booking of listed) {
      await context.audit.record({
        action: 'membership.booking.attended',
        entityId: booking.id,
      });
    }
    return toEvent(tx, eventId);
  }

  return {
    handlers: {
      listMemberEvents,
      createMemberEvent,
      getMemberEvent,
      updateMemberEvent,
      cancelMemberEvent,
      bookMemberPlace,
      cancelMemberPlace,
      recordMemberAttendance,
    },
    hold,
    holdWithMembers,
    book,
    giveUp,
  };
}
