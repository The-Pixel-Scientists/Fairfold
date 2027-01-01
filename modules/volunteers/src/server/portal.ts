// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A volunteer's own side, on the portal. The person is always the session's
// (rule 6): each read starts from their person and reaches only rows under
// their own volunteer row, and a row of someone else's reads as missing.
// Staff's notes, and what was not accepted and by whom, are never here.

import { funderToday } from '@pixel-scientists/db';
import type { FileView } from '@pixel-scientists/domain/files';
import { addDays } from '@pixel-scientists/domain/platform';

import type {
  ApplyInput,
  ApplyState,
  MyClaimInput,
  MyClaims,
  MyHours,
  MyHoursInput,
  MyShift,
  MyShiftList,
  MyVolunteering,
  StageKind,
} from '../contracts/index.ts';
import {
  helpers,
  iso,
  tenantOf,
  unique,
  volunteersDb,
  type Args,
  type Tx,
  type VolunteersContext,
  type VolunteersDependencies,
} from './context.ts';
import { claimRules, readLines } from './expenses.ts';
import { receiptRules, receiptsOf, type OnReceipt } from './receipts.ts';
import { hoursRules } from './hours.ts';
import { addInvolvement, applyMove, ensureVolunteer, openInvolvement } from './people.ts';
import { askedByRoles, readEvidence, readinessOf } from './readiness.ts';
import { readLists, readRules, readStages } from './settings.ts';
import { giveUpShifts, lockShift, placeTaker } from './shifts.ts';

const HOUR = 60 * 60 * 1000;

const EMPTY: Omit<MyVolunteering, 'timeZone' | 'takesExpenses' | 'hoursNeedConfirming'> = {
  roles: [],
  asked: [],
  shifts: [],
  shiftsOpen: 0,
  minutes: 0,
  minutesLastYear: 0,
  minutesWaiting: 0,
  thanks: [],
};

export function portalHandlers(deps: VolunteersDependencies) {
  const { refuse, now } = helpers(deps);
  const takePlace = placeTaker(deps);
  const hours = hoursRules(deps, { own: true });
  const claims = claimRules(deps);
  const receipts = receiptRules(deps);

  /** The caller's own volunteer row, or null for someone who has never volunteered. */
  async function me(tx: Tx, context: Pick<VolunteersContext, 'session'>) {
    const personId = await deps.personFor(tx, context.session.userId);
    if (personId === null) return null;
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.volunteer')
      .select(['id', 'left_on'])
      .where('person_id', '=', personId)
      .executeTakeFirst();
    return row === undefined ? null : { id: row.id, personId, left: row.left_on !== null };
  }

  /** The caller's volunteer id, or the answer a missing record gets. */
  async function mine(tx: Tx, context: VolunteersContext): Promise<string> {
    const own = await me(tx, context);
    if (own === null) throw deps.notFound();
    return own.id;
  }

  /** Shifts to come that are theirs, or that they could take. */
  async function myShifts(tx: Tx, volunteerId: string): Promise<MyShift[]> {
    const db = volunteersDb(tx);
    const moment = now();
    const notice = (await readRules(tx))?.cancel_notice_hours ?? 0;
    const active = await db
      .selectFrom('volunteers.involvement as i')
      .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
      .select('i.role_id')
      .where('i.volunteer_id', '=', volunteerId)
      .where('i.ended_on', 'is', null)
      .where('s.kind', '=', 'active')
      .execute();
    const roles = active.map((row) => row.role_id);
    const rows = await db
      .selectFrom('volunteers.shift as s')
      .innerJoin('volunteers.role as r', 'r.id', 's.role_id')
      .leftJoin('volunteers.booking as own', (join) =>
        join
          .onRef('own.shift_id', '=', 's.id')
          .on('own.volunteer_id', '=', volunteerId)
          .on('own.status', '!=', 'cancelled'),
      )
      .select((eb) => [
        's.id',
        's.role_id',
        'r.title',
        's.starts_at',
        's.ends_at',
        's.place',
        's.note',
        's.places',
        's.status',
        'own.id as own_id',
        eb
          .selectFrom('volunteers.booking as b')
          .select((inner) => inner.fn.countAll<string>().as('n'))
          .whereRef('b.shift_id', '=', 's.id')
          .where('b.status', '!=', 'cancelled')
          .as('taken'),
      ])
      .where('s.ends_at', '>', moment)
      .where((eb) =>
        eb.or([
          eb('own.id', 'is not', null),
          ...(roles.length === 0
            ? []
            : [
                eb.and([
                  eb('s.role_id', 'in', roles),
                  eb('s.self_booking', '=', true),
                  eb('s.status', '=', 'planned'),
                  eb('s.starts_at', '>', moment),
                ]),
              ]),
        ]),
      )
      .orderBy('s.starts_at')
      .orderBy('s.id')
      .limit(300)
      .execute();
    const held = rows.filter((row) => row.own_id !== null && row.status === 'planned');
    return rows
      .map((row): MyShift => ({
        id: row.id,
        role: { id: row.role_id, title: row.title },
        startsAt: iso(row.starts_at),
        endsAt: iso(row.ends_at),
        place: row.place,
        note: row.note,
        placesLeft: Math.max(0, row.places - Number(row.taken ?? 0)),
        mine: row.own_id !== null,
        cancelled: row.status === 'cancelled',
        clash: held.some(
          (other) =>
            other.id !== row.id && other.starts_at < row.ends_at && other.ends_at > row.starts_at,
        ),
        canGiveUp:
          row.own_id !== null &&
          row.status === 'planned' &&
          row.starts_at.getTime() - notice * HOUR > moment.getTime(),
      }))
      .filter((shift) => shift.mine || shift.placesLeft > 0);
  }

  async function shiftList(tx: Tx, volunteerId: string | null): Promise<MyShiftList> {
    const { timeZone } = await tenantOf(tx);
    return { timeZone, shifts: volunteerId === null ? [] : await myShifts(tx, volunteerId) };
  }

  async function toMine(tx: Tx, volunteerId: string | null): Promise<MyVolunteering> {
    const db = volunteersDb(tx);
    const rules = await readRules(tx);
    const base = {
      timeZone: (await tenantOf(tx)).timeZone,
      takesExpenses: rules?.takes_expenses ?? false,
      hoursNeedConfirming: rules?.hours_need_confirming ?? true,
    };
    if (volunteerId === null) return { ...base, ...EMPTY };
    const today = await funderToday(tx, now());
    const roles = await db
      .selectFrom('volunteers.involvement as i')
      .innerJoin('volunteers.role as r', 'r.id', 'i.role_id')
      .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
      .select((eb) => [
        'i.id',
        'i.role_id',
        'r.title',
        's.kind',
        's.name as stage_name',
        's.portal_words',
        eb.cast<string>(eb.cast('i.created_at', 'date'), 'text').as('applied_on'),
        eb.cast<string | null>('i.started_on', 'text').as('started_on'),
        eb.cast<string | null>('i.ended_on', 'text').as('ended_on'),
      ])
      .where('i.volunteer_id', '=', volunteerId)
      .orderBy((eb) => eb('i.ended_on', 'is', null), 'desc')
      .orderBy('i.created_at', 'desc')
      .execute();
    const open = roles.filter((row) => row.ended_on === null);
    const asked = await askedByRoles(tx, unique(open.map((row) => row.role_id)));
    const needs = [...new Map(asked.map((need) => [need.requirement_id, need])).values()];
    const standing = readinessOf(needs, await readEvidence(tx, [volunteerId]), today);
    const minutes = await db
      .selectFrom('volunteers.hours')
      .select((eb) => {
        const sum = () => eb.fn.sum<string | null>('minutes');
        return [
          sum().filterWhere('status', '=', 'confirmed').as('confirmed'),
          sum()
            .filterWhere('status', '=', 'confirmed')
            .filterWhere('worked_on', '>', addDays(today, -365))
            .as('recent'),
          sum().filterWhere('status', '=', 'logged').as('waiting'),
        ];
      })
      .where('volunteer_id', '=', volunteerId)
      .executeTakeFirstOrThrow();
    const thanks = await db
      .selectFrom('volunteers.thanks as t')
      .innerJoin('volunteers.list_item as k', 'k.id', 't.kind_id')
      .select((eb) => [
        't.id',
        'k.name as kind',
        eb.cast<string>('t.given_on', 'text').as('given_on'),
        't.message',
      ])
      .where('t.volunteer_id', '=', volunteerId)
      .where('t.shown', '=', true)
      .orderBy('t.given_on', 'desc')
      .orderBy('t.id')
      .limit(50)
      .execute();
    const shifts = await myShifts(tx, volunteerId);
    return {
      ...base,
      roles: roles.map((row) => ({
        id: row.id,
        role: { id: row.role_id, title: row.title },
        kind: row.kind as StageKind,
        // A stage with no words for volunteers shows its name.
        standing: row.portal_words === '' ? row.stage_name : row.portal_words,
        appliedOn: row.applied_on,
        startedOn: row.started_on,
        endedOn: row.ended_on,
      })),
      asked: standing.map((entry, index) => ({
        ...entry,
        guidance: needs[index]?.guidance ?? '',
      })),
      shifts: shifts.filter((shift) => shift.mine),
      shiftsOpen: shifts.filter((shift) => !shift.mine).length,
      minutes: Number(minutes.confirmed ?? 0),
      minutesLastYear: Number(minutes.recent ?? 0),
      minutesWaiting: Number(minutes.waiting ?? 0),
      thanks: thanks.map((row) => ({
        id: row.id,
        kind: row.kind,
        givenOn: row.given_on,
        message: row.message,
      })),
    };
  }

  /** A role open to applications today. Any other reads as a missing one. */
  async function openRole(tx: Tx, roleId: string) {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.role')
      .select((eb) => [
        'id',
        'title',
        'status',
        'application_form_id',
        eb.cast<string | null>('closes_on', 'text').as('closes_on'),
      ])
      .where('id', '=', roleId)
      .executeTakeFirst();
    const today = await funderToday(tx, now());
    if (row?.status !== 'open' || (row.closes_on !== null && row.closes_on < today)) {
      throw deps.notFound();
    }
    return row;
  }

  /** The caller's latest answers to a role's form that no application has used. */
  async function freshAnswers(tx: Tx, formId: string, personId: string): Promise<string | null> {
    const responseId = await deps.forms.latestResponse(tx, formId, personId);
    if (responseId === null) return null;
    const used = await volunteersDb(tx)
      .selectFrom('volunteers.involvement')
      .select('id')
      .where('response_id', '=', responseId)
      .executeTakeFirst();
    return used === undefined ? responseId : null;
  }

  async function getMyVolunteering({ tx, context }: Args<unknown>): Promise<MyVolunteering> {
    return toMine(tx, (await me(tx, context))?.id ?? null);
  }

  async function getApplyState({
    tx,
    context,
    input,
  }: Args<{ params: { roleId: string } }>): Promise<ApplyState> {
    const role = await openRole(tx, input.params.roleId);
    const personId = await deps.personFor(tx, context.session.userId);
    const own = await me(tx, context);
    const formId = role.application_form_id;
    return {
      id: role.id,
      title: role.title,
      formId,
      answered:
        formId !== null && personId !== null && (await freshAnswers(tx, formId, personId)) !== null,
      already: own !== null && (await openInvolvement(tx, own.id, role.id)) !== undefined,
    };
  }

  async function applyToVolunteer({
    tx,
    context,
    input,
  }: Args<{ params: { roleId: string }; body: ApplyInput }>): Promise<MyVolunteering> {
    const role = await openRole(tx, input.params.roleId);
    const first = (await readStages(tx)).find(
      (stage) => stage.kind === 'applying' && stage.archived_at === null,
    );
    if (first === undefined) throw deps.notFound();
    const { userId, email } = context.session;
    const person = await deps.ensurePerson(tx, { userId, email: await email() });
    if (person.created) {
      await context.audit.record({ action: 'party.person.created', entityId: person.personId });
    }
    const formId = role.application_form_id;
    const responseId = formId === null ? null : await freshAnswers(tx, formId, person.personId);
    if (formId !== null && responseId === null) {
      throw refuse((await deps.forms.takes(tx, formId)) ? 'answerFirst' : 'formNotOpen');
    }
    const today = await funderToday(tx, now());
    const volunteer = await ensureVolunteer(tx, context, person.personId, today);
    if ((await openInvolvement(tx, volunteer.id, role.id)) !== undefined) {
      throw refuse('alreadyApplied');
    }
    // Someone who left and asks to come back is back.
    if (volunteer.left) {
      await volunteersDb(tx)
        .updateTable('volunteers.volunteer')
        .set({
          left_on: null,
          back_on: today,
          leaving_reason_id: null,
          updated_by: context.membership.id,
        })
        .where('id', '=', volunteer.id)
        .execute();
      await context.audit.record({
        action: 'volunteers.volunteer.returned',
        entityId: volunteer.id,
      });
    }
    await addInvolvement(tx, context, {
      volunteerId: volunteer.id,
      roleId: role.id,
      stage: first,
      source: 'portal',
      responseId,
      message: formId === null ? input.body.message : '',
      today,
    });
    return toMine(tx, volunteer.id);
  }

  async function withdrawMyRole({
    tx,
    context,
    input,
  }: Args<{ params: { involvementId: string } }>): Promise<MyVolunteering> {
    const volunteerId = await mine(tx, context);
    const { involvementId } = input.params;
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.involvement')
      .select((eb) => [
        'role_id',
        'stage_id',
        eb.cast<string | null>('started_on', 'text').as('started_on'),
        'ended_on',
      ])
      .where('id', '=', involvementId)
      .where('volunteer_id', '=', volunteerId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.ended_on !== null) return toMine(tx, volunteerId);
    const last = (await readStages(tx)).find(
      (stage) => stage.kind === 'ended' && stage.archived_at === null,
    );
    if (last === undefined) throw deps.notFound();
    await applyMove(
      tx,
      context,
      { id: involvementId, stageId: row.stage_id, startedOn: row.started_on },
      last,
      { today: await funderToday(tx, now()), missing: 0, note: '' },
    );
    await giveUpShifts(tx, context, volunteerId, row.role_id, now());
    await context.audit.record({
      action: 'volunteers.involvement.withdrawn',
      entityId: involvementId,
      changes: { 'volunteers.involvement.stage_id': { before: row.stage_id, after: last.id } },
    });
    return toMine(tx, volunteerId);
  }

  async function listMyShifts({ tx, context }: Args<unknown>): Promise<MyShiftList> {
    return shiftList(tx, (await me(tx, context))?.id ?? null);
  }

  async function takeShift({
    tx,
    context,
    input,
  }: Args<{ params: { shiftId: string }; body: { goAhead: boolean } }>): Promise<MyShiftList> {
    const volunteerId = await mine(tx, context);
    const shift = await lockShift(tx, input.params.shiftId);
    if (shift === undefined) throw deps.notFound();
    if (shift.starts_at <= now()) throw refuse('shiftStarted');
    if (!shift.self_booking) throw refuse('notHere');
    await takePlace(tx, context, shift, volunteerId, 'portal', input.body.goAhead);
    return shiftList(tx, volunteerId);
  }

  async function giveUpShift({
    tx,
    context,
    input,
  }: Args<{ params: { shiftId: string } }>): Promise<MyShiftList> {
    const volunteerId = await mine(tx, context);
    const shift = await lockShift(tx, input.params.shiftId);
    if (shift === undefined) throw deps.notFound();
    const db = volunteersDb(tx);
    const booking = await db
      .selectFrom('volunteers.booking')
      .select('id')
      .where('shift_id', '=', shift.id)
      .where('volunteer_id', '=', volunteerId)
      .where('status', '=', 'booked')
      .executeTakeFirst();
    if (booking === undefined) throw refuse('notBooked');
    const notice = (await readRules(tx))?.cancel_notice_hours ?? 0;
    if (shift.starts_at.getTime() - notice * HOUR <= now().getTime()) throw refuse('noticeOver');
    await db
      .updateTable('volunteers.booking')
      .set({ status: 'cancelled', updated_by: context.membership.id })
      .where('id', '=', booking.id)
      .execute();
    await context.audit.record({
      action: 'volunteers.booking.changed',
      entityId: booking.id,
      changes: { 'volunteers.booking.status': { before: 'booked', after: 'cancelled' } },
    });
    return shiftList(tx, volunteerId);
  }

  async function toHours(tx: Tx, volunteerId: string | null): Promise<MyHours> {
    if (volunteerId === null) return { roles: [], entries: [], minutes: 0, minutesWaiting: 0 };
    const db = volunteersDb(tx);
    const roles = await db
      .selectFrom('volunteers.involvement as i')
      .innerJoin('volunteers.role as r', 'r.id', 'i.role_id')
      .select(['r.id', 'r.title'])
      .distinct()
      .where('i.volunteer_id', '=', volunteerId)
      .where('i.started_on', 'is not', null)
      .orderBy('r.title')
      .orderBy('r.id')
      .execute();
    const rows = await db
      .selectFrom('volunteers.hours as h')
      .innerJoin('volunteers.role as r', 'r.id', 'h.role_id')
      .select((eb) => [
        'h.id',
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
      .where('h.volunteer_id', '=', volunteerId)
      .orderBy('h.worked_on', 'desc')
      .orderBy('h.id')
      .limit(500)
      .execute();
    const totals = await db
      .selectFrom('volunteers.hours')
      .select((eb) => ['status', eb.fn.sum<string>('minutes').as('minutes')])
      .where('volunteer_id', '=', volunteerId)
      .groupBy('status')
      .execute();
    const total = (status: string) =>
      Number(totals.find((row) => row.status === status)?.minutes ?? 0);
    return {
      roles,
      entries: rows.map((row) => ({
        id: row.id,
        role: { id: row.role_id, title: row.title },
        workedOn: row.worked_on,
        minutes: row.minutes,
        note: row.note,
        status: row.status as MyHours['entries'][number]['status'],
        returnNote: row.return_note,
        fromShift: row.booking_id !== null,
        updatedAt: iso(row.updated_at),
      })),
      minutes: total('confirmed'),
      minutesWaiting: total('logged'),
    };
  }

  /** Whether the organisation takes a volunteer's own word for their hours. */
  const trusted = async (tx: Tx) => (await readRules(tx))?.hours_need_confirming === false;

  async function listMyHours({ tx, context }: Args<unknown>): Promise<MyHours> {
    return toHours(tx, (await me(tx, context))?.id ?? null);
  }

  async function logMyHours({
    tx,
    context,
    input,
  }: Args<{ body: MyHoursInput }>): Promise<MyHours> {
    const volunteerId = await mine(tx, context);
    await hours.log(tx, context, volunteerId, input.body, await trusted(tx));
    return toHours(tx, volunteerId);
  }

  async function changeMyHours({
    tx,
    context,
    input,
  }: Args<{ params: { hoursId: string }; body: MyHoursInput }>): Promise<MyHours> {
    const volunteerId = await mine(tx, context);
    const row = await hours.open(tx, input.params.hoursId, volunteerId);
    await hours.change(tx, context, row, input.body, await trusted(tx));
    return toHours(tx, volunteerId);
  }

  async function removeMyHours({
    tx,
    context,
    input,
  }: Args<{ params: { hoursId: string } }>): Promise<MyHours> {
    const volunteerId = await mine(tx, context);
    const row = await hours.open(tx, input.params.hoursId, volunteerId);
    await hours.remove(tx, context, row);
    return toHours(tx, volunteerId);
  }

  async function toClaims(tx: Tx, volunteerId: string | null): Promise<MyClaims> {
    const kinds = (await readLists(tx)).filter(
      (item) => item.list === 'expense_kind' && item.archived_at === null,
    );
    const base = {
      takesExpenses: volunteerId !== null && ((await readRules(tx))?.takes_expenses ?? false),
      currency: (await tenantOf(tx)).currency,
      kinds: kinds.map((item) => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        rateMinor: item.rate_minor === null ? null : Number(item.rate_minor),
      })),
    };
    if (volunteerId === null) return { ...base, claims: [] };
    const rows = await volunteersDb(tx)
      .selectFrom('volunteers.expense_claim')
      .select((eb) => [
        'id',
        'status',
        'currency',
        'total_minor',
        'created_at',
        eb.cast<string | null>('paid_on', 'text').as('paid_on'),
        'note',
        'return_note',
        'updated_at',
      ])
      .where('volunteer_id', '=', volunteerId)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(200)
      .execute();
    const claimIds = rows.map((row) => row.id);
    const lines = await readLines(tx, claimIds);
    const files = await receiptsOf(tx, claimIds);
    return {
      ...base,
      claims: rows.map((row) => ({
        id: row.id,
        status: row.status as MyClaims['claims'][number]['status'],
        currency: row.currency,
        totalMinor: Number(row.total_minor),
        claimedAt: iso(row.created_at),
        paidOn: row.paid_on,
        note: row.note,
        returnNote: row.return_note,
        lines: (lines.get(row.id) ?? []).map((line) => ({
          id: line.id,
          kind: line.kind,
          spentOn: line.spentOn,
          detail: line.detail,
          quantity: line.quantity,
          amountMinor: line.amountMinor,
        })),
        receipts: [...(files.get(row.id) ?? [])],
        updatedAt: iso(row.updated_at),
      })),
    };
  }

  async function listMyClaims({ tx, context }: Args<unknown>): Promise<MyClaims> {
    return toClaims(tx, (await me(tx, context))?.id ?? null);
  }

  async function makeMyClaim({
    tx,
    context,
    input,
  }: Args<{ body: MyClaimInput }>): Promise<MyClaims> {
    const volunteerId = await mine(tx, context);
    await claims.make(tx, context, volunteerId, input.body);
    return toClaims(tx, volunteerId);
  }

  async function changeMyClaim({
    tx,
    context,
    input,
  }: Args<{ params: { claimId: string }; body: MyClaimInput }>): Promise<MyClaims> {
    const volunteerId = await mine(tx, context);
    const row = await claims.lock(tx, input.params.claimId, volunteerId);
    await claims.change(tx, context, row, input.body);
    return toClaims(tx, volunteerId);
  }

  async function withdrawMyClaim({
    tx,
    context,
    input,
  }: Args<{ params: { claimId: string } }>): Promise<MyClaims> {
    const volunteerId = await mine(tx, context);
    const row = await claims.lock(tx, input.params.claimId, volunteerId);
    if (row.status !== 'claimed' && row.status !== 'returned') throw refuse('claimAsked');
    await claims.setStatus(tx, context, row, 'withdrawn', 'volunteers.expense_claim.withdrawn');
    return toClaims(tx, volunteerId);
  }

  /**
   * When hours or a claim of the caller's own last changed, held for the save
   * (ADR 0089). Anybody else's reads as missing, as it does to the save.
   */
  const changeOfMine =
    (table: 'volunteers.hours' | 'volunteers.expense_claim') =>
    async (tx: Tx, session: VolunteersContext['session'], id: string): Promise<Date | null> => {
      const own = await me(tx, { session });
      if (own === null) return null;
      const row = await volunteersDb(tx)
        .selectFrom(table)
        .select('updated_at')
        .where('id', '=', id)
        .where('volunteer_id', '=', own.id)
        .forUpdate()
        .executeTakeFirst();
      return row?.updated_at ?? null;
    };
  const changed = {
    hours: changeOfMine('volunteers.hours'),
    claim: changeOfMine('volunteers.expense_claim'),
  };

  /** A claim of the caller's own, held for change, or the answer a missing one gets. */
  const myClaim = async (tx: Tx, context: VolunteersContext, claimId: string) =>
    claims.lock(tx, claimId, await mine(tx, context));

  async function addMyReceipt({
    tx,
    context,
    input,
  }: Args<{
    params: { claimId: string };
    body: { name: string; bytes: Uint8Array };
  }>): Promise<FileView> {
    const row = await myClaim(tx, context, input.params.claimId);
    return receipts.add(tx, context, row, input.body);
  }

  async function getMyReceipt({ tx, context, input }: Args<{ params: OnReceipt }>) {
    await myClaim(tx, context, input.params.claimId);
    return receipts.send(tx, context, input.params, { audit: false });
  }

  async function removeMyReceipt({
    tx,
    context,
    input,
  }: Args<{ params: OnReceipt }>): Promise<undefined> {
    const row = await myClaim(tx, context, input.params.claimId);
    return receipts.remove(tx, context, row, input.params.fileId);
  }

  async function readMyReceiptAgain(
    tx: Tx,
    context: VolunteersContext,
    on: OnReceipt,
  ): Promise<FileView> {
    await myClaim(tx, context, on.claimId);
    return receipts.again(tx, on);
  }

  return {
    changed,
    getMyVolunteering,
    getApplyState,
    applyToVolunteer,
    withdrawMyRole,
    listMyShifts,
    takeShift,
    giveUpShift,
    listMyHours,
    logMyHours,
    changeMyHours,
    removeMyHours,
    listMyClaims,
    makeMyClaim,
    changeMyClaim,
    withdrawMyClaim,
    addMyReceipt,
    getMyReceipt,
    removeMyReceipt,
    /** One receipt, for an upload sent again with the same key. */
    readMyReceiptAgain,
  };
}
