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

/** The rules that hold whoever logs the hours. */
export function hoursRules(deps: VolunteersDependencies) {
  const { refuse, field, now } = helpers(deps);

  /** Hours count in a role someone has started in, on a day that has come. */
  async function check(tx: Tx, volunteerId: string, input: HoursFields): Promise<void> {
    if (input.workedOn > (await funderToday(tx, now()))) throw field('workedOn', 'futureDay');
    const started = await volunteersDb(tx)
      .selectFrom('volunteers.involvement')
      .select('id')
      .where('volunteer_id', '=', volunteerId)
      .where('role_id', '=', input.roleId)
      .where('started_on', 'is not', null)
      .limit(1)
      .executeTakeFirst();
    if (started === undefined) throw field('roleId', 'notInRole');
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
        'volunteers.hours.worked_on': { after: input.workedOn },
        'volunteers.hours.minutes': { after: input.minutes },
        'volunteers.hours.status': { after: confirmed ? 'confirmed' : 'logged' },
      },
    });
    return id;
  }

  /** Hours that may still change: those nobody has confirmed. */
  async function open(tx: Tx, hoursId: string, volunteerId?: string) {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.hours')
      .select((eb) => [
        'id',
        'volunteer_id',
        'status',
        'minutes',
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
    row: Awaited<ReturnType<typeof open>>,
    input: HoursFields,
    confirmed: boolean,
  ): Promise<void> {
    await check(tx, row.volunteer_id, input);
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
        'volunteers.hours.worked_on': { before: row.worked_on, after: input.workedOn },
        'volunteers.hours.minutes': { before: row.minutes, after: input.minutes },
        'volunteers.hours.status': {
          before: row.status,
          after: confirmed ? 'confirmed' : 'logged',
        },
      },
    });
  }

  async function remove(tx: Tx, context: VolunteersContext, hoursId: string): Promise<void> {
    await context.audit.record({ action: 'volunteers.hours.removed', entityId: hoursId });
    await volunteersDb(tx).deleteFrom('volunteers.hours').where('id', '=', hoursId).execute();
  }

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
    await rules.remove(tx, context, row.id);
    return undefined;
  }

  async function settleVolunteerHours({ tx, context, input }: Args<{ body: SettleHours }>) {
    const { ids, outcome, note } = input.body;
    const db = volunteersDb(tx);
    const mine = await deps.personFor(tx, context.session.userId);
    const rows = await db
      .selectFrom('volunteers.hours as h')
      .innerJoin('volunteers.volunteer as v', 'v.id', 'h.volunteer_id')
      .select(['h.id', 'h.role_id', 'h.volunteer_id', 'v.person_id'])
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
