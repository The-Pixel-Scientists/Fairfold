// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The landing page and the figures over time. Everything is counted from the
// rows themselves when it is asked for, so a correction shows at once. The
// figures count people and hours; none of them says how good anybody is.

import { funderToday } from '@pixel-scientists/db';
import { addDays, localAt } from '@pixel-scientists/domain/platform';

import type { Figures, FiguresQuery, Overview } from '../contracts/index.ts';
import {
  helpers,
  tenantOf,
  volunteersDb,
  type Args,
  type Tx,
  type VolunteersDependencies,
} from './context.ts';
import { evidenceCounts, evidenceDays, evidenceListing } from './evidence-list.ts';
import { hoursRows, readHoursLeads } from './hours-leads.ts';
import { lastTwelveMonths, peopleHandlers } from './people.ts';
import { readRules } from './settings.ts';
import { dayStart, shiftHandlers } from './shifts.ts';

/** How far ahead the landing page looks for places to fill. */
const SHIFT_DAYS = 14;
/** Rows of each kind on the landing page. */
const SHOWN = 6;

const lastDayOf = (month: string): string =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);

/** Whole months between two days. */
export function monthsBetween(from: string, to: string): number {
  const [fy = 0, fm = 0, fd = 0] = from.split('-').map(Number);
  const [ty = 0, tm = 0, td = 0] = to.split('-').map(Number);
  return Math.max(0, (ty - fy) * 12 + tm - fm - (td < fd ? 1 : 0));
}

/** The middle value, or the lower of the middle two; null for none. */
export function median(values: readonly number[]): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? null;
}

export function overviewHandlers(deps: VolunteersDependencies) {
  const { now } = helpers(deps);
  const people = peopleHandlers(deps);
  const shifts = shiftHandlers(deps);
  const evidence = evidenceListing(deps);

  /** Different people active in a role on a day, whether they still are or not. */
  async function activeOn(tx: Tx, day: string, role: string | undefined): Promise<string[]> {
    const rows = await volunteersDb(tx)
      .selectFrom('volunteers.involvement')
      .select('volunteer_id')
      .distinct()
      .where('started_on', '<=', day)
      .where((eb) => eb.or([eb('ended_on', 'is', null), eb('ended_on', '>', day)]))
      .$if(role !== undefined, (query) => query.where('role_id', '=', role ?? ''))
      .execute();
    return rows.map((row) => row.volunteer_id);
  }

  async function getVolunteerOverview({ tx, context }: Args<unknown>): Promise<Overview> {
    const db = volunteersDb(tx);
    const moment = now();
    const days = await evidenceDays(tx, moment);
    const { timeZone } = await tenantOf(tx);
    const kinds = await db
      .selectFrom('volunteers.involvement as i')
      .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
      .select((eb) => [
        's.kind',
        eb.fn.countAll<string>().as('rows'),
        eb.fn.count<string>('i.volunteer_id').distinct().as('people'),
      ])
      .where('i.ended_on', 'is', null)
      .groupBy('s.kind')
      .execute();
    const kind = (name: string) => kinds.find((row) => row.kind === name);
    const { open } = await db
      .selectFrom('volunteers.role')
      .select((eb) => eb.fn.countAll<string>().as('open'))
      .where('status', '=', 'open')
      .executeTakeFirstOrThrow();
    const hours = await db
      .selectFrom('volunteers.hours')
      .select((eb) => [
        eb.fn
          .sum<string | null>('minutes')
          .filterWhere('status', '=', 'confirmed')
          .filterWhere('worked_on', '>', addDays(days.today, -365))
          .as('minutes'),
      ])
      .executeTakeFirstOrThrow();
    const { waiting } = await (
      await readHoursLeads(deps, tx, context)
    )
      .confirmable(hoursRows(tx))
      .select((eb) => eb.fn.countAll<string>().as('waiting'))
      .executeTakeFirstOrThrow();
    const claims = await db
      .selectFrom('volunteers.expense_claim')
      .select((eb) => ['status', eb.fn.countAll<string>().as('n')])
      .where('status', 'in', ['claimed', 'asked', 'approved'])
      .groupBy('status')
      .execute();
    const claim = (status: string) => Number(claims.find((row) => row.status === status)?.n ?? 0);
    const { attendance } = await db
      .selectFrom('volunteers.booking as b')
      .innerJoin('volunteers.shift as s', 's.id', 'b.shift_id')
      .select((eb) => eb.fn.count<string>('s.id').distinct().as('attendance'))
      .where('b.status', '=', 'booked')
      .where('s.status', '=', 'planned')
      .where('s.ends_at', '<', moment)
      .executeTakeFirstOrThrow();
    const span = { from: moment, to: dayStart(timeZone, addDays(days.today, SHIFT_DAYS + 1)) };
    const room = await db
      .selectFrom('volunteers.shift as s')
      .select((eb) => [
        eb.fn.sum<string | null>('s.places').as('places'),
        eb.fn
          .sum<string | null>(
            eb
              .selectFrom('volunteers.booking as b')
              .select((inner) => inner.fn.countAll<number>().as('n'))
              .whereRef('b.shift_id', '=', 's.id')
              .where('b.status', '!=', 'cancelled'),
          )
          .as('taken'),
      ])
      .where('s.status', '=', 'planned')
      .where('s.starts_at', '>=', span.from)
      .where('s.starts_at', '<', span.to)
      .executeTakeFirstOrThrow();
    const counts = await evidenceCounts(tx, days);
    const lapsed = await evidence.page(tx, days, 'lapsed', undefined, null, SHOWN);
    const soon =
      lapsed.items.length < SHOWN
        ? await evidence.page(tx, days, 'soon', undefined, null, SHOWN - lapsed.items.length)
        : { items: [] };
    return {
      setUp: (await readRules(tx)) !== null,
      now: {
        active: Number(kind('active')?.people ?? 0),
        applying: Number(kind('applying')?.people ?? 0),
        openRoles: Number(open),
        minutesLastYear: Number(hours.minutes ?? 0),
      },
      waiting: {
        applications: Number(kind('applying')?.rows ?? 0),
        hours: Number(waiting),
        claimsToCheck: claim('claimed'),
        claimsToApprove: claim('asked'),
        claimsToPay: claim('approved'),
        lapsingSoon: counts.soon,
        lapsed: counts.lapsed,
        missing: counts.missing,
        attendance: Number(attendance),
        placesToFill: Number(room.places ?? 0) - Number(room.taken ?? 0),
      },
      applications: (await people.applications(tx, {}, SHOWN)).items,
      shifts: (await shifts.between(tx, span, { unfilled: 'yes' }, SHOWN)).items,
      evidence: [...lapsed.items, ...soon.items],
    };
  }

  async function getVolunteerFigures({
    tx,
    input,
  }: Args<{ query: FiguresQuery }>): Promise<Figures> {
    const { role } = input.query;
    const db = volunteersDb(tx);
    const moment = now();
    const today = await funderToday(tx, moment);
    const { timeZone } = await tenantOf(tx);
    const thisMonth = localAt(timeZone, moment).slice(0, 7);
    const lastMonth =
      input.query.to === undefined || input.query.to > thisMonth ? thisMonth : input.query.to;
    const months = lastTwelveMonths(`${lastMonth}-01`);
    const from = `${months[0] ?? lastMonth}-01`;
    const to = lastMonth === thisMonth ? today : lastDayOf(lastMonth);
    const after = dayStart(timeZone, addDays(to, 1));
    const inRole = <Query extends { where: (column: never, op: '=', value: never) => Query }>(
      query: Query,
      column: string,
    ): Query => (role === undefined ? query : query.where(column as never, '=', role as never));

    const hours = await inRole(
      db
        .selectFrom('volunteers.hours as h')
        .select((eb) => [
          eb.fn<string>('to_char', ['h.worked_on', eb.val('YYYY-MM')]).as('month'),
          'h.volunteer_id',
          eb.fn.sum<string>('h.minutes').as('minutes'),
        ])
        .where('h.status', '=', 'confirmed')
        .where('h.worked_on', '>=', from)
        .where('h.worked_on', '<=', to)
        .groupBy(['month', 'h.volunteer_id']),
      'h.role_id',
    ).execute();
    const shiftRows = await inRole(
      db
        .selectFrom('volunteers.shift as s')
        .leftJoin('volunteers.booking as b', (join) =>
          join.onRef('b.shift_id', '=', 's.id').on('b.status', '!=', 'cancelled'),
        )
        .select((eb) => [
          eb
            .fn<string>('to_char', [
              eb.fn('timezone', [eb.val(timeZone), 's.starts_at']),
              eb.val('YYYY-MM'),
            ])
            .as('month'),
          's.id',
          's.places',
          eb.fn.count<string>('b.id').as('filled'),
          eb.fn
            .agg<string[] | null>('array_agg', ['b.volunteer_id'])
            .filterWhere('b.status', '=', 'attended')
            .as('came'),
        ])
        .where('s.status', '=', 'planned')
        .where('s.starts_at', '>=', dayStart(timeZone, from))
        .where('s.starts_at', '<', after)
        .where('s.starts_at', '<=', moment)
        .groupBy(['s.id', 's.places', 's.starts_at']),
      's.role_id',
    ).execute();
    // Everyone whose time in a role touched the year, or who applied in it.
    const spans = await inRole(
      db
        .selectFrom('volunteers.involvement as i')
        .select((eb) => [
          'i.volunteer_id',
          'i.role_id',
          eb.cast<string | null>('i.started_on', 'text').as('started_on'),
          eb.cast<string | null>('i.ended_on', 'text').as('ended_on'),
          eb
            .fn<string>('to_char', [
              eb.fn('timezone', [eb.val(timeZone), 'i.created_at']),
              eb.val('YYYY-MM'),
            ])
            .as('applied'),
        ])
        .where((eb) => eb.or([eb('i.ended_on', 'is', null), eb('i.ended_on', '>=', from)])),
      'i.role_id',
    ).execute();
    // Leaving a role, or leaving altogether when no role is chosen.
    const gone =
      role === undefined
        ? await db
            .selectFrom('volunteers.volunteer as v')
            .leftJoin('volunteers.list_item as r', 'r.id', 'v.leaving_reason_id')
            .select((eb) => [
              eb.cast<string>('v.since_on', 'text').as('from'),
              eb.cast<string>('v.left_on', 'text').as('to'),
              'r.name as reason',
            ])
            .where('v.left_on', '>=', from)
            .where('v.left_on', '<=', to)
            .execute()
        : spans.flatMap((row) =>
            row.started_on !== null && row.ended_on !== null && row.ended_on <= to
              ? [{ from: row.started_on, to: row.ended_on, reason: null }]
              : [],
          );
    const activeAt = (day: string) =>
      new Set(
        spans
          .filter(
            (row) =>
              row.started_on !== null &&
              row.started_on <= day &&
              (row.ended_on === null || row.ended_on > day),
          )
          .map((row) => row.volunteer_id),
      ).size;
    const then = await activeOn(tx, addDays(to, -365), role);
    const still = new Set(await activeOn(tx, to, role));
    const reasons = new Map<string | null, number>();
    if (role === undefined) {
      for (const row of gone) reasons.set(row.reason, (reasons.get(row.reason) ?? 0) + 1);
    }
    const byRole = await db
      .selectFrom('volunteers.role as r')
      .select((eb) => [
        'r.id',
        'r.title',
        eb
          .selectFrom('volunteers.hours as h')
          .select((inner) => inner.fn.sum<string | null>('h.minutes').as('minutes'))
          .whereRef('h.role_id', '=', 'r.id')
          .where('h.status', '=', 'confirmed')
          .where('h.worked_on', '>=', from)
          .where('h.worked_on', '<=', to)
          .as('minutes'),
        eb
          .selectFrom('volunteers.involvement as i')
          .select((inner) => inner.fn.countAll<string>().as('n'))
          .whereRef('i.role_id', '=', 'r.id')
          .where('i.started_on', '<=', to)
          .where((inner) =>
            inner.or([inner('i.ended_on', 'is', null), inner('i.ended_on', '>', to)]),
          )
          .as('active'),
      ])
      .$if(role !== undefined, (query) => query.where('r.id', '=', role ?? ''))
      .orderBy('r.title')
      .orderBy('r.id')
      .execute();
    return {
      from,
      to,
      months: months.map((month) => {
        const given = hours.filter((row) => row.month === month);
        const held = shiftRows.filter((row) => row.month === month);
        return {
          month,
          minutes: given.reduce((sum, row) => sum + Number(row.minutes), 0),
          gaveTime: new Set([
            ...given.map((row) => row.volunteer_id),
            ...held.flatMap((row) => row.came ?? []),
          ]).size,
          active: activeAt(month === thisMonth ? today : lastDayOf(month)),
          started: spans.filter((row) => row.started_on?.startsWith(month)).length,
          left: gone.filter((row) => row.to.startsWith(month)).length,
          applied: spans.filter((row) => row.applied === month).length,
          shiftPlaces: held.reduce((sum, row) => sum + row.places, 0),
          shiftPlacesFilled: held.reduce((sum, row) => sum + Number(row.filled), 0),
        };
      }),
      retention: { then: then.length, still: then.filter((id) => still.has(id)).length },
      medianStayMonths: median(gone.map((row) => monthsBetween(row.from, row.to))),
      roles: byRole
        .map((row) => ({
          id: row.id,
          title: row.title,
          minutes: Number(row.minutes ?? 0),
          active: Number(row.active ?? 0),
        }))
        .filter((row) => row.minutes > 0 || row.active > 0),
      leavingReasons: [...reasons]
        .map(([reason, count]) => ({ reason, people: count }))
        .toSorted((a, b) => b.people - a.people),
    };
  }

  return { getVolunteerOverview, getVolunteerFigures };
}
