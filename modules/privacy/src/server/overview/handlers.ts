// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The data protection overview's handlers (#191). Counts, dates and ids only:
// no person, description or summary leaves here, so nothing is audited. Each
// date is judged in the tenant's time zone against the server's one clock.

import {
  breachClock,
  breachStep,
  calendarDateIn,
  CONSENT_MONTHS,
  monthsTo,
  nextMonth,
  OVERVIEW_LIST,
  REVIEW_AHEAD_DAYS,
  startOfDayIn,
  type BreachOverview,
  type ConsentOverview,
  type ConsentOverviewQuery,
  type DpiaOverview,
  type RequestOverview,
} from '../../contracts/index.ts';
import { iso, privacyDb, type Args, type PrivacyDependencies, type Tx } from '../context.ts';
import { clockEnv } from '../requests/read.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** `date` moved by `days`, both `YYYY-MM-DD`. */
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Consent counted for one purpose, read through the party contract (#289). */
export interface ConsentCounts {
  /** The funder's purposes, in the order people see them, archived ones included. */
  purposes(tx: Tx): Promise<readonly { key: string; label: string; archived: boolean }[]>;
  /** People whose latest choice before `at` on a channel is given: on any channel, and on each. */
  holding(
    tx: Tx,
    at: Date,
    purpose: string,
  ): Promise<{
    any: number;
    channels: Readonly<Record<'email' | 'sms' | 'phone' | 'post', number>>;
  }>;
  /** For each span between consecutive instants: who started and stopped holding, and the holding at its end. */
  changes(
    tx: Tx,
    instants: readonly Date[],
    purpose: string,
  ): Promise<readonly { started: number; stopped: number; holding: number }[]>;
}

export function overviewHandlers(deps: PrivacyDependencies & { readonly consent: ConsentCounts }) {
  async function getRequestOverview({ tx, context }: Args<unknown>): Promise<RequestOverview> {
    const env = await clockEnv(deps, tx, context);
    const db = privacyDb(tx);
    const rows = await db
      .selectFrom('privacy.rights_request as r')
      .select((eb) => ['r.id', 'r.kind', eb.cast<string | null>('r.due_on', 'text').as('due_on')])
      .where('r.clock_state', '<>', 'closed')
      .orderBy('r.due_on', (order) => order.asc().nullsLast())
      .orderBy('r.id')
      .execute();
    const closed = await db
      .selectFrom('privacy.request_clock_event as e')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('e.kind', '=', 'closed')
      .where('e.occurred_on', '>', addDays(env.today, -90))
      .executeTakeFirstOrThrow();
    const waiting = await db
      .selectFrom('privacy.rights_request as r')
      .select('r.id')
      .where('r.sent_by', 'is not', null)
      .where('r.clock_state', '<>', 'closed')
      // The latest message is the person's, or nobody has written yet: the request itself waits.
      .where((eb) =>
        eb(
          eb.fn.coalesce(
            eb
              .selectFrom('privacy.request_message as m')
              .select('m.side')
              .whereRef('m.tenant_id', '=', 'r.tenant_id')
              .whereRef('m.request_id', '=', 'r.id')
              .orderBy('m.created_at', 'desc')
              .orderBy('m.id', 'desc')
              .limit(1),
            eb.val('person'),
          ),
          '=',
          'person',
        ),
      )
      .orderBy('r.due_on', (order) => order.asc().nullsLast())
      .orderBy('r.id')
      .execute();
    const holds = await db
      .selectFrom('privacy.legal_hold as h')
      .select((eb) => [
        eb.fn.countAll<string>().as('open'),
        eb.fn.countAll<string>().filterWhere('h.review_on', '<=', env.today).as('to_review'),
      ])
      .where('h.lifted_at', 'is', null)
      .executeTakeFirstOrThrow();
    const left = (dueOn: string) => daysBetween(env.today, dueOn);
    const dated = rows.flatMap((row) =>
      row.due_on === null ? [] : [{ ...row, due_on: row.due_on }],
    );
    return {
      open: rows.length,
      overdue: dated.filter((row) => left(row.due_on) < 0).length,
      dueThisWeek: dated.filter((row) => left(row.due_on) >= 0 && left(row.due_on) <= 7).length,
      dueThisMonth: dated.filter((row) => left(row.due_on) > 7 && left(row.due_on) <= 30).length,
      dueLater: dated.filter((row) => left(row.due_on) > 30).length,
      paused: rows.filter((row) => row.due_on === null).length,
      closedLast90Days: Number(closed.count),
      awaitingReply: waiting.length,
      awaitingFirst: waiting[0]?.id ?? null,
      holdsOpen: Number(holds.open),
      holdsToReview: Number(holds.to_review),
      soonest: dated.slice(0, OVERVIEW_LIST).map((row) => ({
        id: row.id,
        kind: row.kind as RequestOverview['soonest'][number]['kind'],
        dueOn: row.due_on,
        daysLeft: left(row.due_on),
      })),
    };
  }

  async function getBreachOverview({ tx }: Args<unknown>): Promise<BreachOverview> {
    const db = privacyDb(tx);
    const breaches = await db
      .selectFrom('privacy.breach as b')
      .select(['b.id', 'b.became_aware_at', 'b.ico_notified_at', 'b.subjects_notified_at'])
      .orderBy('b.became_aware_at')
      .orderBy('b.id')
      .execute();
    const latest = new Map(
      (
        await db
          .selectFrom('privacy.breach_assessment as a')
          .select(['a.breach_id', 'a.notify_ico', 'a.notify_subjects'])
          .distinctOn('a.breach_id')
          .orderBy('a.breach_id')
          .orderBy('a.created_at', 'desc')
          .orderBy('a.id', 'desc')
          .execute()
      ).map((row) => [
        row.breach_id,
        { notifyIco: row.notify_ico, notifySubjects: row.notify_subjects },
      ]),
    );
    const now = iso(deps.now());
    const steps = { assess: 0, tell_ico: 0, tell_people: 0, done: 0 };
    const running: BreachOverview['clockRunning'][number][] = [];
    for (const breach of breaches) {
      const step = breachStep({
        latest: latest.get(breach.id) ?? null,
        icoNotified: breach.ico_notified_at !== null,
        subjectsNotified: breach.subjects_notified_at !== null,
      });
      steps[step] += 1;
      const clock = breachClock(iso(breach.became_aware_at), null, now);
      // Past the 72 hours it still comes first, unless the assessment says the ICO need not hear.
      const waits = clock.late ? step === 'assess' || step === 'tell_ico' : step !== 'done';
      if (breach.ico_notified_at === null && waits) {
        running.push({
          id: breach.id,
          becameAwareAt: iso(breach.became_aware_at),
          step,
          hoursRemaining: Math.floor((Date.parse(clock.deadline) - Date.parse(now)) / HOUR),
        });
      }
    }
    return {
      steps,
      clockRunning: running
        .sort((a, b) => a.hoursRemaining - b.hoursRemaining)
        .slice(0, OVERVIEW_LIST),
    };
  }

  async function getDpiaOverview({ tx, context }: Args<unknown>): Promise<DpiaOverview> {
    const zone = await deps.tenantTimeZone(tx, context.session.tenant);
    const today = calendarDateIn(iso(deps.now()), zone);
    const rows = await privacyDb(tx)
      .selectFrom('privacy.dpia as d')
      .select((eb) => [
        'd.id',
        'd.title',
        'd.status',
        eb.cast<string | null>('d.review_on', 'text').as('review_on'),
      ])
      .orderBy('d.review_on', (order) => order.asc().nullsLast())
      .orderBy('d.id')
      .execute();
    const statuses = { draft: 0, in_review: 0, signed_off: 0, review_due: 0 };
    for (const row of rows) {
      if (row.status in statuses) statuses[row.status as keyof typeof statuses] += 1;
    }
    const reviews = rows.flatMap((row) =>
      (row.status === 'signed_off' || row.status === 'review_due') &&
      row.review_on !== null &&
      daysBetween(today, row.review_on) <= REVIEW_AHEAD_DAYS
        ? [
            {
              id: row.id,
              title: row.title,
              reviewOn: row.review_on,
              daysLeft: daysBetween(today, row.review_on),
            },
          ]
        : [],
    );
    return { statuses, reviews: reviews.slice(0, OVERVIEW_LIST) };
  }

  async function getConsentOverview({
    tx,
    context,
    input,
  }: Args<{ query?: ConsentOverviewQuery }>): Promise<ConsentOverview> {
    const zone = await deps.tenantTimeZone(tx, context.session.tenant);
    const now = deps.now();
    const purposes = (await deps.consent.purposes(tx)).map(({ key, label, archived }) => ({
      key,
      label,
      archived,
    }));
    const asked = input.query?.purpose;
    // The one asked for, else the first in use: a key the funder never had counts nothing.
    const purpose =
      purposes.find(({ key }) => key === asked)?.key ??
      purposes.find(({ archived }) => !archived)?.key ??
      purposes[0]?.key ??
      'future_funding';
    const months = monthsTo(calendarDateIn(iso(now), zone), CONSENT_MONTHS);
    const startOf = (month: string) => startOfDayIn(`${month}-01`, zone);
    const ends = months.map((month) => {
      const next = startOf(nextMonth(month));
      return next.getTime() > now.getTime() ? now : next;
    });
    const first = months[0];
    const spans = await deps.consent.changes(
      tx,
      [first === undefined ? now : startOf(first), ...ends],
      purpose,
    );
    const counted = months.map((month, index) => ({
      month,
      ...(spans[index] ?? { started: 0, stopped: 0, holding: 0 }),
    }));
    const current = await deps.consent.holding(tx, now, purpose);
    return { purpose, purposes, months: counted, channels: { ...current.channels } };
  }

  return { getRequestOverview, getBreachOverview, getDpiaOverview, getConsentOverview };
}
