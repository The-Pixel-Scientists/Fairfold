// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The handlers for events and who came to them. An event is made, changed
// and cancelled; it is removed only while no one is recorded against it.
// Each person is recorded once per event with their part in it, by staff or
// from a submitted response to the event's registration form. Programmes,
// forms, people and organisations are read through their own modules.
// Audit events name the event or the attendance row and what changed, never
// a person's name. An event's earlier description is in its own history.

import { addMonths, todayIn } from '@pixel-scientists/domain/platform';

import type {
  AttendanceCounts,
  AttendanceList,
  AttendanceQuery,
  AttendanceStatus,
  Attendee,
  AttendeeChange,
  AttendeeInput,
  Event,
  EventChoices,
  EventFigures,
  EventInput,
  EventList,
  EventSummary,
  RegistrationsTaken,
} from '../contracts/index.ts';
import { MAX_EVENT_PEOPLE, cameStatuses, engageRefusals } from '../contracts/index.ts';
import {
  changesTo,
  engageDb,
  iso,
  type Args,
  type AttendeeParams,
  type EngageDependencies,
  type EventParams,
  type Tx,
} from './context.ts';

/** The most events a list answers. */
const LISTED = 500;

/** The most entries one person's or organisation's list answers. */
const ATTENDANCE_LISTED = 500;

const eventColumns = [
  'id',
  'title',
  'kind',
  'starts_on',
  'ends_on',
  'place',
  'description',
  'capacity',
  'programme_id',
  'registration_form_id',
  'cancelled_at',
  'created_at',
  'updated_at',
] as const;

const attendeeColumns = [
  'id',
  'event_id',
  'person_id',
  'organisation_id',
  'status',
  'source',
  'updated_at',
] as const;

interface EventRow {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly starts_on: string | Date;
  readonly ends_on: string | Date | null;
  readonly place: string;
  readonly description: string;
  readonly capacity: number | null;
  readonly programme_id: string | null;
  readonly registration_form_id: string | null;
  readonly cancelled_at: Date | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

interface AttendeeRow {
  readonly id: string;
  readonly event_id: string;
  readonly person_id: string;
  readonly organisation_id: string | null;
  readonly status: string;
  readonly source: string;
  readonly updated_at: Date;
}

/** A stored date as YYYY-MM-DD, in the server's own reading of the day. */
const day = (value: string | Date): string =>
  value instanceof Date
    ? `${String(value.getFullYear())}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : value.slice(0, 10);

const came = (status: string): boolean => (cameStatuses as readonly string[]).includes(status);

const noCounts = (): AttendanceCounts => ({
  invited: 0,
  registered: 0,
  attended: 0,
  spoke: 0,
  didNotAttend: 0,
  total: 0,
});

/** The key of each status in the counts. */
const countKey: Readonly<Record<AttendanceStatus, Exclude<keyof AttendanceCounts, 'total'>>> = {
  invited: 'invited',
  registered: 'registered',
  attended: 'attended',
  spoke: 'spoke',
  did_not_attend: 'didNotAttend',
};

async function countsOf(
  tx: Tx,
  eventIds: readonly string[],
): Promise<Map<string, AttendanceCounts>> {
  const counts = new Map<string, AttendanceCounts>();
  if (eventIds.length === 0) return counts;
  const rows = await engageDb(tx)
    .selectFrom('engage.event_attendee')
    .select((eb) => ['event_id', 'status', eb.fn.countAll<string>().as('n')])
    .where('event_id', 'in', [...eventIds])
    .groupBy(['event_id', 'status'])
    .execute();
  for (const row of rows) {
    const entry = counts.get(row.event_id) ?? noCounts();
    const key = countKey[row.status as AttendanceStatus];
    const n = Number(row.n);
    entry[key] += n;
    entry.total += n;
    counts.set(row.event_id, entry);
  }
  return counts;
}

/**
 * Today and the same day a year before, `YYYY-MM-DD`, where the organisation
 * is: its day, not the server's, decides what is still coming up.
 */
export function figureDays(timeZone: string, now: Date = new Date()) {
  const today = todayIn(timeZone, now);
  return { today, yearAgo: addMonths(today, -12) };
}

/** The figures over every event, from today and the twelve months before it. */
async function figuresOf(tx: Tx): Promise<EventFigures> {
  const db = engageDb(tx);
  const tenant = await db
    .$extendTables<{ 'app.tenant': { id: string; timezone: string } }>()
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirst();
  const { today, yearAgo } = figureDays(tenant?.timezone ?? 'Europe/London');
  const upcoming = await db
    .selectFrom('engage.event')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('cancelled_at', 'is', null)
    .where((eb) =>
      eb(eb.fn.coalesce('ends_on', 'starts_on'), '>=', eb.cast<Date>(eb.val(today), 'date')),
    )
    .executeTakeFirstOrThrow();
  const held = await db
    .selectFrom('engage.event')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('cancelled_at', 'is', null)
    .where((eb) => eb('starts_on', '>=', eb.cast<Date>(eb.val(yearAgo), 'date')))
    .where((eb) => eb('starts_on', '<', eb.cast<Date>(eb.val(today), 'date')))
    .executeTakeFirstOrThrow();
  const attendance = await db
    .selectFrom('engage.event_attendee as attendee')
    .innerJoin('engage.event as event', 'event.id', 'attendee.event_id')
    .select((eb) => [
      eb.fn
        .count<string>('attendee.id')
        .filterWhere('attendee.status', 'in', ['attended', 'spoke'])
        .as('came'),
      eb.fn
        .count<string>('attendee.person_id')
        .filterWhere('attendee.status', 'in', ['attended', 'spoke'])
        .distinct()
        .as('people'),
      eb.fn
        .count<string>('attendee.id')
        .filterWhere('attendee.status', '=', 'did_not_attend')
        .as('missed'),
    ])
    .where('event.cancelled_at', 'is', null)
    .where((eb) => eb('event.starts_on', '>=', eb.cast<Date>(eb.val(yearAgo), 'date')))
    .where((eb) => eb('event.starts_on', '<', eb.cast<Date>(eb.val(today), 'date')))
    .executeTakeFirstOrThrow();
  const cameCount = Number(attendance.came);
  const missed = Number(attendance.missed);
  return {
    upcoming: Number(upcoming.n),
    heldLastYear: Number(held.n),
    attendedLastYear: cameCount,
    peopleLastYear: Number(attendance.people),
    turnoutPercent:
      cameCount + missed === 0 ? null : Math.round((cameCount * 100) / (cameCount + missed)),
  };
}

export function eventHandlers(deps: EngageDependencies) {
  const field = (name: string, message: string): Error =>
    deps.refuse(400, message, [{ field: `body.${name}`, message }]);

  async function readRow(tx: Tx, eventId: string, lock = false): Promise<EventRow> {
    const query = engageDb(tx)
      .selectFrom('engage.event')
      .select([...eventColumns])
      .where('id', '=', eventId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function programmeTitles(tx: Tx): Promise<Map<string, string>> {
    return new Map((await deps.programmes(tx)).map(({ id, title }) => [id, title]));
  }

  function summary(
    row: EventRow,
    counts: AttendanceCounts,
    programmes: ReadonlyMap<string, string>,
  ): EventSummary {
    const programmeTitle = row.programme_id === null ? undefined : programmes.get(row.programme_id);
    return {
      id: row.id,
      title: row.title,
      kind: row.kind,
      startsOn: day(row.starts_on),
      endsOn: row.ends_on === null ? null : day(row.ends_on),
      place: row.place,
      capacity: row.capacity,
      programme:
        row.programme_id === null || programmeTitle === undefined
          ? null
          : { id: row.programme_id, title: programmeTitle },
      cancelledAt: row.cancelled_at === null ? null : iso(row.cancelled_at),
      counts,
      updatedAt: iso(row.updated_at),
    };
  }

  async function toEvent(tx: Tx, row: EventRow): Promise<Event> {
    const attendees = (await engageDb(tx)
      .selectFrom('engage.event_attendee')
      .select([...attendeeColumns])
      .where('event_id', '=', row.id)
      .orderBy('created_at')
      .orderBy('id')
      .execute()) as AttendeeRow[];
    const people = await deps.people(
      tx,
      attendees.map((attendee) => attendee.person_id),
    );
    const organisations = await deps.organisations(
      tx,
      attendees.flatMap((attendee) =>
        attendee.organisation_id === null ? [] : [attendee.organisation_id],
      ),
    );
    const counts = noCounts();
    for (const attendee of attendees) {
      counts[countKey[attendee.status as AttendanceStatus]] += 1;
      counts.total += 1;
    }
    const forms = row.registration_form_id === null ? [] : await deps.registrationForms(tx);
    const form = forms.find(({ id }) => id === row.registration_form_id);
    return {
      ...summary(row, counts, await programmeTitles(tx)),
      description: row.description,
      programmeId: row.programme_id,
      registrationFormId: row.registration_form_id,
      registrationForm: form === undefined ? null : { id: form.id, title: form.title },
      createdAt: iso(row.created_at),
      attendees: attendees.map((attendee): Attendee => ({
        id: attendee.id,
        personId: attendee.person_id,
        personName: people.get(attendee.person_id)?.name ?? null,
        current: people.get(attendee.person_id)?.current === true,
        organisationId: attendee.organisation_id,
        organisationName:
          attendee.organisation_id === null
            ? null
            : (organisations.get(attendee.organisation_id)?.name ?? null),
        status: attendee.status as AttendanceStatus,
        source: attendee.source as Attendee['source'],
        updatedAt: iso(attendee.updated_at),
      })),
    };
  }

  /** Checks the programme and registration form an event links to are the funder's own. */
  async function checkLinks(tx: Tx, input: EventInput): Promise<void> {
    if (input.programmeId !== null) {
      const programmes = await deps.programmes(tx);
      if (!programmes.some(({ id }) => id === input.programmeId)) {
        throw field('programmeId', engageRefusals.noProgramme);
      }
    }
    if (input.registrationFormId !== null) {
      const forms = await deps.registrationForms(tx);
      if (!forms.some(({ id }) => id === input.registrationFormId)) {
        throw field('registrationFormId', engageRefusals.notRegistrationForm);
      }
    }
  }

  async function checkOrganisation(tx: Tx, organisationId: string | null): Promise<void> {
    if (organisationId === null) return;
    const found = (await deps.organisations(tx, [organisationId])).get(organisationId);
    if (found?.current !== true) throw field('organisationId', engageRefusals.noOrganisation);
  }

  async function open(tx: Tx, eventId: string): Promise<EventRow> {
    const row = await readRow(tx, eventId, true);
    if (row.cancelled_at !== null) throw deps.refuse(409, engageRefusals.eventCancelled);
    return row;
  }

  async function readAttendee(
    tx: Tx,
    { eventId, attendeeId }: AttendeeParams['params'],
  ): Promise<AttendeeRow> {
    const row = await engageDb(tx)
      .selectFrom('engage.event_attendee')
      .select([...attendeeColumns])
      .where('id', '=', attendeeId)
      .where('event_id', '=', eventId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function listEvents({ tx }: Args<unknown>): Promise<EventList> {
    // One more than a list holds, to know whether it is cut short.
    const found = (await engageDb(tx)
      .selectFrom('engage.event')
      .select([...eventColumns])
      .orderBy('starts_on', 'desc')
      .orderBy('id')
      .limit(LISTED + 1)
      .execute()) as EventRow[];
    const rows = found.slice(0, LISTED);
    const counts = await countsOf(
      tx,
      rows.map((row) => row.id),
    );
    const programmes = await programmeTitles(tx);
    return {
      figures: await figuresOf(tx),
      events: rows.map((row) => summary(row, counts.get(row.id) ?? noCounts(), programmes)),
      truncated: found.length > LISTED,
    };
  }

  async function listEventChoices({ tx }: Args<unknown>): Promise<EventChoices> {
    const forms = await deps.registrationForms(tx);
    return {
      programmes: [...(await deps.programmes(tx))].map(({ id, title }) => ({ id, title })),
      registrationForms: forms
        .filter((form) => !form.archived)
        .map(({ id, title }) => ({ id, title })),
    };
  }

  async function listAttendance({
    tx,
    input,
  }: Args<{ query: AttendanceQuery }>): Promise<AttendanceList> {
    const { person, organisation } = input.query;
    let query = engageDb(tx)
      .selectFrom('engage.event_attendee as attendee')
      .innerJoin('engage.event as event', 'event.id', 'attendee.event_id')
      .select([
        'attendee.id as attendee_id',
        'attendee.person_id',
        'attendee.organisation_id',
        'attendee.status',
        'event.id as event_id',
        'event.title',
        'event.kind',
        'event.starts_on',
        'event.cancelled_at',
      ]);
    query =
      person === undefined
        ? query.where('attendee.organisation_id', '=', organisation ?? '')
        : query.where('attendee.person_id', '=', person);
    const found = await query
      .orderBy('event.starts_on', 'desc')
      .orderBy('event.id')
      .orderBy('attendee.id')
      .limit(ATTENDANCE_LISTED + 1)
      .execute();
    const truncated = found.length > ATTENDANCE_LISTED;
    const rows = found.slice(0, ATTENDANCE_LISTED);
    const people = await deps.people(
      tx,
      rows.map((row) => row.person_id),
    );
    const organisations = await deps.organisations(
      tx,
      rows.flatMap((row) => (row.organisation_id === null ? [] : [row.organisation_id])),
    );
    const live = rows.filter((row) => row.cancelled_at === null);
    // A list cut short cannot be counted: the database counts every entry instead.
    const counted = truncated
      ? await engageDb(tx)
          .selectFrom('engage.event_attendee as attendee')
          .innerJoin('engage.event as event', 'event.id', 'attendee.event_id')
          .where(
            person === undefined ? 'attendee.organisation_id' : 'attendee.person_id',
            '=',
            person ?? organisation ?? '',
          )
          .select((eb) => [
            eb.fn.count<string>('event.id').distinct().as('events'),
            eb.fn
              .count<string>('event.id')
              .distinct()
              .filterWhere('event.cancelled_at', 'is', null)
              .filterWhere('attendee.status', 'in', [...cameStatuses])
              .as('came'),
            eb.fn
              .count<string>('event.id')
              .distinct()
              .filterWhere('event.cancelled_at', 'is', null)
              .filterWhere('attendee.status', '=', 'spoke')
              .as('spoke'),
          ])
          .executeTakeFirstOrThrow()
      : undefined;
    return {
      events: Number(counted?.events ?? new Set(rows.map((row) => row.event_id)).size),
      came: Number(
        counted?.came ??
          new Set(live.filter((row) => came(row.status)).map((row) => row.event_id)).size,
      ),
      spoke: Number(
        counted?.spoke ??
          new Set(live.filter((row) => row.status === 'spoke').map((row) => row.event_id)).size,
      ),
      truncated,
      entries: rows.map((row) => ({
        attendeeId: row.attendee_id,
        eventId: row.event_id,
        title: row.title,
        kind: row.kind,
        startsOn: day(row.starts_on as string | Date),
        cancelled: row.cancelled_at !== null,
        status: row.status as AttendanceStatus,
        personId: row.person_id,
        personName: people.get(row.person_id)?.name ?? null,
        organisationName:
          row.organisation_id === null
            ? null
            : (organisations.get(row.organisation_id)?.name ?? null),
      })),
    };
  }

  async function getEvent({ tx, input }: Args<EventParams>): Promise<Event> {
    return toEvent(tx, await readRow(tx, input.params.eventId));
  }

  const values = (input: EventInput) => ({
    title: input.title,
    kind: input.kind,
    starts_on: input.startsOn,
    ends_on: input.endsOn,
    place: input.place,
    description: input.description,
    capacity: input.capacity,
    programme_id: input.programmeId,
    registration_form_id: input.registrationFormId,
  });

  async function createEvent({ tx, context, input }: Args<{ body: EventInput }>): Promise<Event> {
    await checkLinks(tx, input.body);
    const row = (await engageDb(tx)
      .insertInto('engage.event')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...values(input.body),
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning([...eventColumns])
      .executeTakeFirstOrThrow()) as EventRow;
    await context.audit.record({ action: 'engage.event.created', entityId: row.id });
    return toEvent(tx, row);
  }

  async function updateEvent({
    tx,
    context,
    input,
  }: Args<EventParams & { body: EventInput }>): Promise<Event> {
    const { eventId } = input.params;
    const before = await open(tx, eventId);
    await checkLinks(tx, input.body);
    const next = values(input.body);
    const was: Record<keyof typeof next, unknown> = {
      title: before.title,
      kind: before.kind,
      starts_on: day(before.starts_on),
      ends_on: before.ends_on === null ? null : day(before.ends_on),
      place: before.place,
      description: before.description,
      capacity: before.capacity,
      programme_id: before.programme_id,
      registration_form_id: before.registration_form_id,
    };
    const changed = changesTo('engage.event', was, next, {
      words: ['description'],
      ids: ['programme_id', 'registration_form_id'],
    });
    if (Object.keys(changed.changes).length === 0) return toEvent(tx, before);
    const row = (await engageDb(tx)
      .updateTable('engage.event')
      .set({ ...next, updated_by: context.membership.id })
      .where('id', '=', eventId)
      .returning([...eventColumns])
      .executeTakeFirstOrThrow()) as EventRow;
    await context.audit.record({
      action: 'engage.event.changed',
      entityId: eventId,
      ...changed,
    });
    return toEvent(tx, row);
  }

  async function removeEvent({ tx, context, input }: Args<EventParams>): Promise<undefined> {
    const { eventId } = input.params;
    await readRow(tx, eventId, true);
    const anyone = await engageDb(tx)
      .selectFrom('engage.event_attendee')
      .select('id')
      .where('event_id', '=', eventId)
      .limit(1)
      .executeTakeFirst();
    if (anyone !== undefined) throw deps.refuse(409, engageRefusals.eventHasPeople);
    await engageDb(tx).deleteFrom('engage.event').where('id', '=', eventId).execute();
    await context.audit.record({ action: 'engage.event.removed', entityId: eventId });
    return undefined;
  }

  async function cancelEvent({ tx, context, input }: Args<EventParams>): Promise<Event> {
    const { eventId } = input.params;
    await open(tx, eventId);
    const row = (await engageDb(tx)
      .updateTable('engage.event')
      .set((eb) => ({
        cancelled_at: eb.fn<Date>('now', []),
        cancelled_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', eventId)
      .returning([...eventColumns])
      .executeTakeFirstOrThrow()) as EventRow;
    await context.audit.record({ action: 'engage.event.cancelled', entityId: eventId });
    return toEvent(tx, row);
  }

  async function howMany(tx: Tx, eventId: string): Promise<number> {
    const { n } = await engageDb(tx)
      .selectFrom('engage.event_attendee')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('event_id', '=', eventId)
      .executeTakeFirstOrThrow();
    return Number(n);
  }

  async function addAttendee({
    tx,
    context,
    input,
  }: Args<EventParams & { body: AttendeeInput }>): Promise<Event> {
    const { eventId } = input.params;
    const { personId, organisationId, status } = input.body;
    const event = await open(tx, eventId);
    const person = (await deps.people(tx, [personId])).get(personId);
    if (person?.current !== true) throw field('personId', engageRefusals.noPerson);
    await checkOrganisation(tx, organisationId);
    const existing = await engageDb(tx)
      .selectFrom('engage.event_attendee')
      .select('id')
      .where('event_id', '=', eventId)
      .where('person_id', '=', personId)
      .executeTakeFirst();
    if (existing !== undefined) throw field('personId', engageRefusals.alreadyAtEvent);
    if ((await howMany(tx, eventId)) >= MAX_EVENT_PEOPLE) {
      throw deps.refuse(409, engageRefusals.tooManyAtEvent);
    }
    const { id } = await engageDb(tx)
      .insertInto('engage.event_attendee')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        event_id: eventId,
        person_id: personId,
        organisation_id: organisationId,
        status,
        source: 'staff',
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'engage.event_attendee.added',
      entityId: id,
      changes: { 'engage.event_attendee.status': { after: status } },
    });
    return toEvent(tx, event);
  }

  async function changeAttendee({
    tx,
    context,
    input,
  }: Args<AttendeeParams & { body: AttendeeChange }>): Promise<Event> {
    const event = await open(tx, input.params.eventId);
    const before = await readAttendee(tx, input.params);
    const { organisationId, status } = input.body;
    if (organisationId !== before.organisation_id) await checkOrganisation(tx, organisationId);
    const changes: Record<string, { before: string | null; after: string | null }> = {};
    if (status !== before.status) {
      changes['engage.event_attendee.status'] = { before: before.status, after: status };
    }
    if (organisationId !== before.organisation_id) {
      changes['engage.event_attendee.organisation_id'] = {
        before: before.organisation_id,
        after: organisationId,
      };
    }
    if (Object.keys(changes).length === 0) return toEvent(tx, event);
    await engageDb(tx)
      .updateTable('engage.event_attendee')
      .set({ organisation_id: organisationId, status, updated_by: context.membership.id })
      .where('id', '=', before.id)
      .execute();
    await context.audit.record({
      action: 'engage.event_attendee.changed',
      entityId: before.id,
      changes,
    });
    return toEvent(tx, event);
  }

  async function removeAttendee({ tx, context, input }: Args<AttendeeParams>): Promise<Event> {
    const event = await open(tx, input.params.eventId);
    const attendee = await readAttendee(tx, input.params);
    await context.audit.record({
      action: 'engage.event_attendee.removed',
      entityId: attendee.id,
      changes: {
        'engage.event_attendee.event_id': { before: event.id },
        'engage.event_attendee.status': { before: attendee.status },
      },
    });
    await engageDb(tx).deleteFrom('engage.event_attendee').where('id', '=', attendee.id).execute();
    return toEvent(tx, event);
  }

  async function takeRegistrations({
    tx,
    context,
    input,
  }: Args<EventParams>): Promise<RegistrationsTaken> {
    const { eventId } = input.params;
    const event = await open(tx, eventId);
    if (event.registration_form_id === null) {
      throw deps.refuse(409, engageRefusals.noRegistrationForm);
    }
    const { people, anonymous } = await deps.registrants(tx, event.registration_form_id);
    const known = new Set(
      (
        await engageDb(tx)
          .selectFrom('engage.event_attendee')
          .select('person_id')
          .where('event_id', '=', eventId)
          .execute()
      ).map((row) => row.person_id),
    );
    const labels = await deps.people(tx, people);
    const fresh = people.filter((id) => !known.has(id) && labels.get(id)?.current === true);
    if (known.size + fresh.length > MAX_EVENT_PEOPLE) {
      throw deps.refuse(409, engageRefusals.tooManyAtEvent);
    }
    for (const personId of fresh) {
      const { id } = await engageDb(tx)
        .insertInto('engage.event_attendee')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          event_id: eventId,
          person_id: personId,
          status: 'registered',
          source: 'registration_form',
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'engage.event_attendee.added',
        entityId: id,
        changes: { 'engage.event_attendee.status': { after: 'registered' } },
      });
    }
    return {
      event: await toEvent(tx, event),
      added: fresh.length,
      already: people.length - fresh.length,
      anonymous,
    };
  }

  return {
    listEvents,
    listEventChoices,
    listAttendance,
    getEvent,
    createEvent,
    updateEvent,
    removeEvent,
    cancelEvent,
    addAttendee,
    changeAttendee,
    removeAttendee,
    takeRegistrations,
  };
}
