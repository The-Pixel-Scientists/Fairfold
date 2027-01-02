// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Hours given. A volunteer logs their own on the portal and a member logs
// them for someone. Where the organisation asks for it, another member
// confirms them; nobody confirms their own. Confirmed hours are fixed, so
// the figures made from them hold still.

import { funderToday } from '@pixel-scientists/db';

import type {
  HoursEntry,
  HoursInput,
  HoursPage,
  HoursQuery,
  SettleHours,
} from '../contracts/index.ts';
import {
  PAGE,
  encodeCursor,
  helpers,
  iso,
  unique,
  volunteersDb,
  type Args,
  type Tx,
  type VolunteersContext,
  type VolunteersDependencies,
} from './context.ts';
import { hoursRows, readHoursLeads, type HoursLeads } from './hours-leads.ts';

type HoursFields = Omit<HoursInput, 'volunteerId'>;

interface OpenHours {
  readonly id: string;
  readonly volunteer_id: string;
  readonly role_id: string;
  readonly status: string;
  readonly minutes: number;
  readonly worked_on: string;
  readonly note: string;
  readonly return_note: string;
}

export const DAY_MINUTES = 1440;

/** A role's title, which says more in a history than its id. */
async function titleOf(tx: Tx, roleId: string): Promise<string> {
  const { title } = await volunteersDb(tx)
    .selectFrom('volunteers.role')
    .select('title')
    .where('id', '=', roleId)
    .executeTakeFirstOrThrow();
  return title;
}

/** Deletes an entry, once the audit log holds the time it was for. */
export async function removeHours(
  tx: Tx,
  context: VolunteersContext,
  row: Pick<OpenHours, 'id' | 'role_id' | 'status' | 'minutes' | 'worked_on'>,
): Promise<void> {
  await context.audit.record({
    action: 'volunteers.hours.removed',
    entityId: row.id,
    changes: {
      'volunteers.role.title': { before: await titleOf(tx, row.role_id) },
      'volunteers.hours.worked_on': { before: row.worked_on },
      'volunteers.hours.minutes': { before: row.minutes },
      'volunteers.hours.status': { before: row.status },
    },
  });
  await volunteersDb(tx).deleteFrom('volunteers.hours').where('id', '=', row.id).execute();
}

/** The time already down for someone on a day, but for what was sent back and one entry being changed. */
export async function minutesOn(
  tx: Tx,
  volunteerId: string,
  day: string,
  but: string | null,
  statuses: readonly string[] = ['logged', 'confirmed'],
): Promise<number> {
  const db = volunteersDb(tx);
  // Two entries at one moment must not each fit in what is left of the day.
  await db
    .selectFrom('volunteers.volunteer')
    .select('id')
    .where('id', '=', volunteerId)
    .forUpdate()
    .execute();
  const { minutes } = await db
    .selectFrom('volunteers.hours')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<string>('minutes'), eb.val('0')).as('minutes'))
    .where('volunteer_id', '=', volunteerId)
    .where('worked_on', '=', day)
    .where('status', 'in', statuses)
    .$if(but !== null, (query) => query.where('id', '!=', but))
    .executeTakeFirstOrThrow();
  return Number(minutes);
}

/** The first day someone started in a role, or null if they never have. */
async function startIn(tx: Tx, volunteerId: string, roleId: string): Promise<string | null> {
  const { started } = await volunteersDb(tx)
    .selectFrom('volunteers.involvement')
    .select((eb) => eb.cast<string | null>(eb.fn.min('started_on'), 'text').as('started'))
    .where('volunteer_id', '=', volunteerId)
    .where('role_id', '=', roleId)
    .executeTakeFirstOrThrow();
  return started;
}

/** The rules that hold whoever logs the hours. `own` is for volunteers logging theirs in the portal. */
export function hoursRules(deps: VolunteersDependencies, { own = false } = {}) {
  const { refuse, field, now } = helpers(deps);

  /**
   * Hours count in a role someone has started in, from the day they started to
   * today, and a day holds 24 of them. What an older entry already said is
   * held against nobody who changes the rest of it.
   */
  async function check(
    tx: Tx,
    volunteerId: string,
    input: HoursFields,
    was: Pick<OpenHours, 'id' | 'role_id' | 'worked_on' | 'minutes'> | null = null,
  ): Promise<void> {
    if (input.workedOn > (await funderToday(tx, now()))) throw field('workedOn', 'futureDay');
    const started = await startIn(tx, volunteerId, input.roleId);
    if (started === null) throw field('roleId', 'notInRole');
    const sameDay = was?.worked_on === input.workedOn;
    if (input.workedOn < started && !(sameDay && was.role_id === input.roleId)) {
      throw field('workedOn', own ? 'beforeYourStart' : 'beforeStart');
    }
    if (
      !(sameDay && input.minutes <= was.minutes) &&
      (await minutesOn(tx, volunteerId, input.workedOn, was?.id ?? null)) + input.minutes >
        DAY_MINUTES
    ) {
      throw field('minutes', 'dayFull');
    }
  }

  async function log(
    tx: Tx,
    context: VolunteersContext,
    volunteerId: string,
    input: HoursFields,
    confirmed: boolean,
  ): Promise<string> {
    await check(tx, volunteerId, input);
    const by = context.membership.id;
    const { id } = await volunteersDb(tx)
      .insertInto('volunteers.hours')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        volunteer_id: volunteerId,
        role_id: input.roleId,
        worked_on: input.workedOn,
        minutes: input.minutes,
        note: input.note,
        status: confirmed ? 'confirmed' : 'logged',
        decided_at: confirmed ? eb.fn<Date>('now', []) : null,
        decided_by: confirmed ? by : null,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'volunteers.hours.logged',
      entityId: id,
      changes: {
        'volunteers.role.title': { after: await titleOf(tx, input.roleId) },
        'volunteers.hours.worked_on': { after: input.workedOn },
        'volunteers.hours.minutes': { after: input.minutes },
        'volunteers.hours.status': { after: confirmed ? 'confirmed' : 'logged' },
      },
    });
    return id;
  }

  /** Hours that may still change: those nobody has confirmed. */
  async function open(tx: Tx, hoursId: string, volunteerId?: string): Promise<OpenHours> {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.hours')
      .select((eb) => [
        'id',
        'volunteer_id',
        'role_id',
        'status',
        'minutes',
        'note',
        'return_note',
        eb.cast<string>('worked_on', 'text').as('worked_on'),
      ])
      .where('id', '=', hoursId)
      .$if(volunteerId !== undefined, (query) =>
        query.where('volunteer_id', '=', volunteerId ?? ''),
      )
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status === 'confirmed') throw refuse('hoursSettled');
    return row;
  }

  /** Changes hours and puts them back in the queue to confirm, or confirms them. */
  async function change(
    tx: Tx,
    context: VolunteersContext,
    row: OpenHours,
    input: HoursFields,
    confirmed: boolean,
  ): Promise<void> {
    await check(tx, row.volunteer_id, input, row);
    const by = context.membership.id;
    await volunteersDb(tx)
      .updateTable('volunteers.hours')
      .set((eb) => ({
        role_id: input.roleId,
        worked_on: input.workedOn,
        minutes: input.minutes,
        note: input.note,
        return_note: '',
        status: confirmed ? 'confirmed' : 'logged',
        decided_at: confirmed ? eb.fn<Date>('now', []) : null,
        decided_by: confirmed ? by : null,
        updated_by: by,
      }))
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'volunteers.hours.changed',
      entityId: row.id,
      changes: {
        ...(row.role_id === input.roleId
          ? {}
          : {
              'volunteers.role.title': {
                before: await titleOf(tx, row.role_id),
                after: await titleOf(tx, input.roleId),
              },
            }),
        'volunteers.hours.worked_on': { before: row.worked_on, after: input.workedOn },
        'volunteers.hours.minutes': { before: row.minutes, after: input.minutes },
        'volunteers.hours.status': {
          before: row.status,
          after: confirmed ? 'confirmed' : 'logged',
        },
      },
      earlier: {
        ...(row.note === input.note ? {} : { 'volunteers.hours.note': row.note }),
        ...(row.return_note === '' ? {} : { 'volunteers.hours.return_note': row.return_note }),
      },
    });
  }

  const remove = (tx: Tx, context: VolunteersContext, row: OpenHours) =>
    removeHours(tx, context, row);

  return { log, open, change, remove };
}

export function hoursHandlers(deps: VolunteersDependencies) {
  const { refuse, place, namesOf, personOf } = helpers(deps);
  const rules = hoursRules(deps);

  const matching = (tx: Tx, query: Omit<HoursQuery, 'cursor' | 'mine'>) =>
    hoursRows(tx)
      .$if(query.status !== undefined, (rows) => rows.where('h.status', '=', query.status ?? ''))
      .$if(query.volunteer !== undefined, (rows) =>
        rows.where('h.volunteer_id', '=', query.volunteer ?? ''),
      )
      .$if(query.role !== undefined, (rows) => rows.where('h.role_id', '=', query.role ?? ''))
      .$if(query.from !== undefined, (rows) => rows.where('h.worked_on', '>=', query.from ?? ''))
      .$if(query.to !== undefined, (rows) => rows.where('h.worked_on', '<=', query.to ?? ''));

  /** Hours with their role and person, newest first. */
  async function entries(
    tx: Tx,
    leads: HoursLeads,
    rows: ReturnType<typeof matching>,
    limit: number,
  ): Promise<HoursEntry[]> {
    const found = await rows
      .innerJoin('volunteers.role as r', 'r.id', 'h.role_id')
      .innerJoin('volunteers.volunteer as v', 'v.id', 'h.volunteer_id')
      .select((eb) => [
        'h.id',
        'h.volunteer_id',
        'v.person_id',
        'h.role_id',
        'r.title',
        eb.cast<string>('h.worked_on', 'text').as('worked_on'),
        'h.minutes',
        'h.note',
        'h.status',
        'h.return_note',
        'h.booking_id',
        'h.updated_at',
        // Neither says the hours are wrong, only that they are worth a look before they count.
        eb
          .selectFrom('volunteers.hours as s')
          .select((sum) => sum.fn.sum<string>('s.minutes').as('minutes'))
          .whereRef('s.volunteer_id', '=', 'h.volunteer_id')
          .whereRef('s.worked_on', '=', 'h.worked_on')
          .where('s.booking_id', 'is not', null)
          .as('shift_minutes'),
        eb
          .selectFrom('volunteers.involvement as i')
          .select((min) => min.cast<string | null>(min.fn.min('i.started_on'), 'text').as('on'))
          .whereRef('i.volunteer_id', '=', 'h.volunteer_id')
          .whereRef('i.role_id', '=', 'h.role_id')
          .as('started_on'),
      ])
      .orderBy('h.worked_on', 'desc')
      .orderBy('h.id')
      .limit(limit)
      .execute();
    const names = await namesOf(tx, found);
    return found.map((row) => ({
      id: row.id,
      volunteerId: row.volunteer_id,
      person: personOf(names, row.person_id),
      role: { id: row.role_id, title: row.title },
      workedOn: row.worked_on,
      minutes: row.minutes,
      note: row.note,
      status: row.status as HoursEntry['status'],
      returnNote: row.return_note,
      fromShift: row.booking_id !== null,
      shiftMinutes:
        row.status === 'confirmed' || row.booking_id !== null || row.shift_minutes === null
          ? null
          : Number(row.shift_minutes),
      beforeStart:
        row.status !== 'confirmed' && row.started_on !== null && row.worked_on < row.started_on,
      waitsFor: row.status === 'logged' ? leads.waitsFor(row.role_id, row.volunteer_id) : null,
      updatedAt: iso(row.updated_at),
    }));
  }

  async function entry(tx: Tx, context: VolunteersContext, id: string): Promise<HoursEntry> {
    const leads = await readHoursLeads(deps, tx, context);
    const [found] = await entries(tx, leads, matching(tx, {}).where('h.id', '=', id), 1);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  /** Whether this volunteer is the caller, who never confirms their own time. */
  async function isCaller(tx: Tx, context: VolunteersContext, volunteerId: string) {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.volunteer')
      .select('person_id')
      .where('id', '=', volunteerId)
      .executeTakeFirst();
    if (row === undefined || row.person_id === null) throw deps.notFound();
    return row.person_id === (await deps.personFor(tx, context.session.userId));
  }

  /** Whether hours the caller writes down are confirmed by that: not their own, or another lead's to confirm. */
  async function counts(tx: Tx, context: VolunteersContext, volunteerId: string, roleId: string) {
    if (await isCaller(tx, context, volunteerId)) return false;
    const leads = await readHoursLeads(deps, tx, context);
    return leads.waitsFor(roleId, volunteerId) === null;
  }

  async function listVolunteerHours({
    tx,
    context,
    input,
  }: Args<{ query: HoursQuery }>): Promise<HoursPage> {
    const { cursor, mine, ...query } = input.query;
    const after = place(cursor);
    const leads = await readHoursLeads(deps, tx, context);
    const asked = mine === undefined ? matching(tx, query) : leads.confirmable(matching(tx, query));
    const totals = await asked
      .select((eb) => [
        eb.fn.countAll<string>().as('n'),
        eb.fn.coalesce(eb.fn.sum<string>('h.minutes'), eb.val('0')).as('minutes'),
      ])
      .executeTakeFirstOrThrow();
    let rows = asked;
    if (after !== null) {
      rows = rows.where((eb) =>
        eb.or([
          eb('h.worked_on', '<', after.at),
          eb.and([eb('h.worked_on', '=', after.at), eb('h.id', '>', after.id)]),
        ]),
      );
    }
    const found = await entries(tx, leads, rows, PAGE + 1);
    const page = found.slice(0, PAGE);
    const last = page.at(-1);
    return {
      minutes: Number(totals.minutes),
      leadConfirms: leads.asked,
      items: page,
      total: Number(totals.n),
      nextCursor:
        found.length > PAGE && last !== undefined
          ? encodeCursor({ at: last.workedOn, id: last.id })
          : null,
    };
  }

  async function logVolunteerHours({ tx, context, input }: Args<{ body: HoursInput }>) {
    const { volunteerId, ...fields } = input.body;
    const confirmed = await counts(tx, context, volunteerId, fields.roleId);
    return entry(tx, context, await rules.log(tx, context, volunteerId, fields, confirmed));
  }

  async function changeVolunteerHours({
    tx,
    context,
    input,
  }: Args<{ params: { hoursId: string }; body: HoursInput }>) {
    const { volunteerId, ...fields } = input.body;
    const row = await rules.open(tx, input.params.hoursId, volunteerId);
    const confirmed = await counts(tx, context, volunteerId, fields.roleId);
    await rules.change(tx, context, row, fields, confirmed);
    return entry(tx, context, row.id);
  }

  async function removeVolunteerHours({
    tx,
    context,
    input,
  }: Args<{ params: { hoursId: string } }>): Promise<undefined> {
    const row = await rules.open(tx, input.params.hoursId);
    await rules.remove(tx, context, row);
    return undefined;
  }

  async function settleVolunteerHours({ tx, context, input }: Args<{ body: SettleHours }>) {
    const { ids, outcome, note } = input.body;
    const db = volunteersDb(tx);
    const mine = await deps.personFor(tx, context.session.userId);
    const rows = await db
      .selectFrom('volunteers.hours as h')
      .innerJoin('volunteers.volunteer as v', 'v.id', 'h.volunteer_id')
      .select((eb) => [
        'h.id',
        'h.role_id',
        'h.volunteer_id',
        'v.person_id',
        'h.minutes',
        eb.cast<string>('h.worked_on', 'text').as('worked_on'),
      ])
      .where('h.id', 'in', unique(ids))
      .where('h.status', '=', 'logged')
      .forUpdate('h')
      .execute();
    if (mine !== null && rows.some((row) => row.person_id === mine)) throw refuse('hoursOwn');
    if (rows.length === 0) return { settled: 0 };
    const leads = await readHoursLeads(deps, tx, context);
    if (rows.some((row) => leads.waitsFor(row.role_id, row.volunteer_id) !== null)) {
      throw refuse('hoursLead');
    }
    // Entries from before a day was held to 24 hours can still be sent back.
    if (outcome === 'confirm') {
      const days = new Map<string, { volunteerId: string; day: string; minutes: number }>();
      for (const row of rows) {
        const key = `${row.volunteer_id} ${row.worked_on}`;
        const minutes = (days.get(key)?.minutes ?? 0) + row.minutes;
        days.set(key, { volunteerId: row.volunteer_id, day: row.worked_on, minutes });
      }
      for (const { volunteerId, day, minutes } of days.values()) {
        const already = await minutesOn(tx, volunteerId, day, null, ['confirmed']);
        if (already + minutes > DAY_MINUTES) throw refuse('dayTooLong');
      }
    }
    const status = outcome === 'confirm' ? 'confirmed' : 'returned';
    await db
      .updateTable('volunteers.hours')
      .set((eb) => ({
        status,
        return_note: outcome === 'confirm' ? '' : note,
        decided_at: eb.fn<Date>('now', []),
        decided_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where(
        'id',
        'in',
        rows.map((row) => row.id),
      )
      .execute();
    for (const row of rows) {
      await context.audit.record({
        action: `volunteers.hours.${status}`,
        entityId: row.id,
        changes: { 'volunteers.hours.status': { before: 'logged', after: status } },
      });
    }
    return { settled: rows.length };
  }

  return {
    /** The entry a repeated request made the first time. */
    replayHours: entry,
    listVolunteerHours,
    logVolunteerHours,
    changeVolunteerHours,
    removeVolunteerHours,
    settleVolunteerHours,
  };
}
