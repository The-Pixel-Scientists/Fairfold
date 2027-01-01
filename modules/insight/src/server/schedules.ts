// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Scheduled reports (issue 192). A member who reads reports keeps at most
// one schedule per warehouse report, which only they read or change, and
// may send it only to themselves or a team they are in. The scan, run in
// each tenant every hour, writes one email row for each recipient of each
// schedule due, as the team stands then, and moves the schedule on; the
// send makes one attempt at one row. The email names the report and links
// to it: no figure leaves the product (ADR 0032), and opening the link
// needs a sign-in and a role that reads reports, as any other page does.

import {
  insightRefusals,
  type ReportScheduleInput,
  type ReportScheduleState,
  type ScheduleFrequency,
  type ScheduleRecipients,
} from '../contracts/index.ts';
import { insightDb, iso, type Args, type InsightDependencies, type Tx } from './context.ts';
import { nextSendAt } from './schedule-time.ts';

type PlatformTables = {
  'app.tenant': { timezone: string; fiscal_year_start_month: number };
  'app.team': { id: string; name: string; archived_at: Date | null };
  'app.team_member': { team_id: string; membership_id: string; removed_at: Date | null };
  'app.membership': { id: string; status: string };
};

const db = (tx: Tx) => insightDb(tx).$extendTables<PlatformTables>();

/** The funder's time zone, which a schedule's hour and a report's months are on. */
export async function timeZone(tx: Tx): Promise<string> {
  const tenant = await db(tx).selectFrom('app.tenant').select('timezone').executeTakeFirst();
  return tenant?.timezone ?? 'Europe/London';
}

/** The funder's time zone and the month its financial year starts in, which a report's periods are on. */
export async function calendar(tx: Tx): Promise<{ zone: string; yearStartMonth: number }> {
  const tenant = await db(tx)
    .selectFrom('app.tenant')
    .select(['timezone', 'fiscal_year_start_month'])
    .executeTakeFirst();
  return {
    zone: tenant?.timezone ?? 'Europe/London',
    yearStartMonth: tenant?.fiscal_year_start_month ?? 4,
  };
}

/** The database's clock, so a schedule and the scan agree on what is due. */
async function now(tx: Tx): Promise<Date> {
  const { at } = await db(tx)
    .selectNoFrom((eb) => eb.fn<Date>('statement_timestamp', []).as('at'))
    .executeTakeFirstOrThrow();
  return at;
}

export interface ScheduleParams {
  readonly params: { readonly reportId: string };
}

export function scheduleHandlers(deps: InsightDependencies) {
  async function state(tx: Tx, reportId: string, me: string): Promise<ReportScheduleState> {
    const row = await db(tx)
      .selectFrom('insight.report_schedule as s')
      .leftJoin('app.team as t', 't.id', 's.team_id')
      .select([
        's.id',
        's.report_id',
        's.frequency',
        's.day',
        's.hour',
        's.recipients',
        's.team_id',
        't.name as team_name',
        's.paused_at',
        's.next_send_at',
        's.last_sent_at',
        's.updated_at',
      ])
      .where('s.report_id', '=', reportId)
      .where('s.created_by', '=', me)
      .executeTakeFirst();
    return {
      timezone: await timeZone(tx),
      schedule:
        row === undefined
          ? null
          : {
              id: row.id,
              reportId: row.report_id,
              frequency: row.frequency as ScheduleFrequency,
              day: row.day,
              hour: row.hour,
              recipients: row.recipients as ScheduleRecipients,
              teamId: row.team_id,
              teamName: row.team_name,
              paused: row.paused_at !== null,
              nextSendAt: row.paused_at === null ? iso(row.next_send_at) : null,
              lastSentAt: row.last_sent_at === null ? null : iso(row.last_sent_at),
              updatedAt: iso(row.updated_at),
            },
    };
  }

  /** The report, if the member may see it; a refusal if it cannot be emailed. */
  async function emailable(tx: Tx, reportId: string): Promise<void> {
    const report = await db(tx)
      .selectFrom('insight.report_definition')
      .select(['kind', 'archived_at'])
      .where('id', '=', reportId)
      .executeTakeFirst();
    if (report === undefined) throw deps.notFound();
    if (report.kind !== 'warehouse' || report.archived_at !== null) {
      throw deps.refuse(409, insightRefusals.scheduleReport);
    }
  }

  async function inTeam(tx: Tx, teamId: string, me: string): Promise<boolean> {
    const row = await db(tx)
      .selectFrom('app.team_member as m')
      .innerJoin('app.team as t', 't.id', 'm.team_id')
      .select('m.team_id')
      .where('m.team_id', '=', teamId)
      .where('m.membership_id', '=', me)
      .where('m.removed_at', 'is', null)
      .where('t.archived_at', 'is', null)
      .executeTakeFirst();
    return row !== undefined;
  }

  async function getReportSchedule({ tx, context, input }: Args<ScheduleParams>) {
    const { reportId } = input.params;
    const report = await db(tx)
      .selectFrom('insight.report_definition')
      .select('id')
      .where('id', '=', reportId)
      .executeTakeFirst();
    if (report === undefined) throw deps.notFound();
    return state(tx, reportId, context.membership.id);
  }

  async function saveReportSchedule({
    tx,
    context,
    input,
  }: Args<ScheduleParams & { body: ReportScheduleInput }>) {
    const me = context.membership.id;
    const { reportId } = input.params;
    const body = input.body;
    await emailable(tx, reportId);
    if (body.teamId !== null && !(await inTeam(tx, body.teamId, me))) {
      throw deps.refuse(400, insightRefusals.notYourTeam);
    }
    const at = await now(tx);
    const next = nextSendAt(body, await timeZone(tx), at);
    const before = await db(tx)
      .selectFrom('insight.report_schedule')
      .select(['id', 'frequency', 'day', 'hour', 'recipients', 'team_id', 'paused_at'])
      .where('report_id', '=', reportId)
      .where('created_by', '=', me)
      .forUpdate()
      .executeTakeFirst();
    const values = {
      frequency: body.frequency,
      day: body.day,
      hour: body.hour,
      recipients: body.recipients,
      team_id: body.teamId,
      next_send_at: next,
      updated_by: me,
    };
    if (before === undefined) {
      const { id } = await db(tx)
        .insertInto('insight.report_schedule')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          report_id: reportId,
          ...values,
          created_by: me,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      if (body.paused) {
        await db(tx)
          .updateTable('insight.report_schedule')
          .set({ paused_at: at })
          .where('id', '=', id)
          .execute();
      }
      await context.audit.record({ action: 'insight.report_schedule.saved', entityId: id });
      return state(tx, reportId, me);
    }
    const pausedAt = body.paused ? (before.paused_at ?? at) : null;
    const was = { ...before, paused_at: before.paused_at && iso(before.paused_at) };
    const set = { ...values, paused_at: pausedAt && iso(pausedAt) };
    const changed = (
      ['frequency', 'day', 'hour', 'recipients', 'team_id', 'paused_at'] as const
    ).filter((field) => was[field] !== set[field]);
    if (changed.length === 0) return state(tx, reportId, me);
    await db(tx)
      .updateTable('insight.report_schedule')
      .set({
        ...values,
        paused_at: pausedAt,
      })
      .where('id', '=', before.id)
      .execute();
    await context.audit.record({
      action: 'insight.report_schedule.saved',
      entityId: before.id,
      changes: Object.fromEntries(
        changed.map((field) => [
          `insight.report_schedule.${field}`,
          { before: was[field], after: set[field] },
        ]),
      ),
    });
    return state(tx, reportId, me);
  }

  async function removeReportSchedule({ tx, context, input }: Args<ScheduleParams>) {
    const removed = await db(tx)
      .deleteFrom('insight.report_schedule')
      .where('report_id', '=', input.params.reportId)
      .where('created_by', '=', context.membership.id)
      .returning('id')
      .executeTakeFirst();
    if (removed === undefined) throw deps.notFound();
    await context.audit.record({ action: 'insight.report_schedule.removed', entityId: removed.id });
    return undefined;
  }

  return { getReportSchedule, saveReportSchedule, removeReportSchedule };
}

/** The most schedules one scan moves on; the rest wait for the next hour. */
const SCAN_LIMIT = 500;

/**
 * The worker's hourly scan in one tenant: for each schedule due, an email
 * row for each recipient, then the schedule's next time. `queue` sends the
 * job for one row in the same transaction. A schedule whose owner is
 * suspended or has left, or whose team has nobody in it, sends nothing and
 * moves on. A repeat run finds nothing due, and a row written twice is
 * refused by its key.
 */
export async function scanReportSchedules(
  tx: Tx,
  queue: (tx: Tx, reportEmailId: string) => Promise<void>,
): Promise<number> {
  const at = await now(tx);
  const zone = await timeZone(tx);
  const due = await db(tx)
    .selectFrom('insight.report_schedule')
    .select([
      'id',
      'frequency',
      'day',
      'hour',
      'recipients',
      'team_id',
      'created_by',
      'next_send_at',
    ])
    .where('paused_at', 'is', null)
    .where('next_send_at', '<=', at)
    .orderBy('next_send_at')
    .limit(SCAN_LIMIT)
    .forUpdate()
    .skipLocked()
    .execute();
  // Only whoever made a schedule can change or stop it, so it sends nothing while they are
  // suspended or once they have left (#1195). It starts again if they come back.
  const owners = new Set(
    due.length === 0
      ? []
      : (
          await db(tx)
            .selectFrom('app.membership')
            .select('id')
            .where('id', 'in', [...new Set(due.map((schedule) => schedule.created_by))])
            .where('status', '=', 'active')
            .execute()
        ).map(({ id }) => id),
  );
  const teamOf = async (teamId: string) =>
    (
      await db(tx)
        .selectFrom('app.team_member')
        .select('membership_id')
        .where('team_id', '=', teamId)
        .where('removed_at', 'is', null)
        .execute()
    ).map(({ membership_id }) => membership_id);
  let written = 0;
  for (const schedule of due) {
    const recipients = !owners.has(schedule.created_by)
      ? []
      : schedule.recipients === 'team' && schedule.team_id !== null
        ? await teamOf(schedule.team_id)
        : [schedule.created_by];
    if (recipients.length > 0) {
      const rows = await db(tx)
        .insertInto('insight.report_email')
        .values((eb) =>
          recipients.map((membershipId) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            schedule_id: schedule.id,
            recipient_membership_id: membershipId,
            due_at: schedule.next_send_at,
          })),
        )
        .onConflict((oc) =>
          oc.columns(['schedule_id', 'recipient_membership_id', 'due_at']).doNothing(),
        )
        .returning('id')
        .execute();
      for (const row of rows) await queue(tx, row.id);
      written += rows.length;
    }
    await db(tx)
      .updateTable('insight.report_schedule')
      .set({
        next_send_at: nextSendAt(
          {
            frequency: schedule.frequency as ScheduleFrequency,
            day: schedule.day,
            hour: schedule.hour,
          },
          zone,
          // A worker that was down sends one email, not one for each missed time.
          at,
        ),
        ...(recipients.length === 0 ? {} : { last_sent_at: schedule.next_send_at }),
      })
      .where('id', '=', schedule.id)
      .execute();
  }
  return written;
}

/** What the send needs from the platform: who a member is, and the mail server. */
export interface ReportEmailDependencies {
  /** The member's own address and given name, if they are active and have one. */
  readonly recipient: (
    tx: Tx,
    membershipId: string,
  ) => Promise<{ readonly email: string; readonly givenName: string | null } | null>;
  readonly send: (email: {
    readonly to: string;
    readonly subject: string;
    readonly text: string;
    readonly requestId: string;
  }) => Promise<{ readonly sent: true } | { readonly sent: false; readonly code: string }>;
  /** Mail server failures worth another try. */
  readonly transient: (code: string) => boolean;
  /** A report's console page, under the funder's slug; null leaves the link out. */
  readonly reportLink: (tx: Tx, reportId: string) => Promise<string | null>;
}

/** `done` when the row is finished or was already; `retry` when the mail server could not be reached; `missing` for no such row. */
export type ReportEmailOutcome = 'done' | 'retry' | 'missing';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The email, in the words of docs/CONTENT-STYLE.md. It names the report and links to it, and holds no figure. */
export function reportEmail(input: {
  readonly reportName: string;
  readonly frequency: ScheduleFrequency;
  readonly day: number;
  readonly givenName: string | null;
  readonly teamName: string | null;
  /** The report's page, or null where the console's address is not set. */
  readonly link: string | null;
}): { subject: string; text: string } {
  const when =
    input.frequency === 'weekly'
      ? `every ${weekdays[input.day - 1] ?? 'week'}`
      : `on day ${String(input.day)} of each month`;
  const link =
    input.link === null
      ? `Sign in to Fairfold and open "${input.reportName}" from Reporting.`
      : `Open it here: ${input.link}`;
  const why =
    input.teamName === null
      ? 'You asked for this email. To change or stop it, open the report and choose "Email this report".'
      : `You get this email because you are in the ${input.teamName} team. The person who set it up can change or stop it.`;
  return {
    subject: `Report ready: ${input.reportName}`,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      `It is time to look at "${input.reportName}", which is sent ${when}. Its figures are worked out when you open it, so they are up to date.`,
      '',
      link,
      '',
      why,
    ].join('\n'),
  };
}

/** One attempt at one email row. */
export function sendReportEmail(deps: ReportEmailDependencies) {
  return async (
    tx: Tx,
    job: { readonly reportEmailId: string; readonly requestId: string },
  ): Promise<ReportEmailOutcome> => {
    const row = await db(tx)
      .selectFrom('insight.report_email as e')
      .innerJoin('insight.report_schedule as s', 's.id', 'e.schedule_id')
      .innerJoin('insight.report_definition as r', 'r.id', 's.report_id')
      .leftJoin('app.team as t', 't.id', 's.team_id')
      .select([
        'e.status',
        'e.recipient_membership_id',
        's.frequency',
        's.day',
        's.recipients',
        'r.id as report_id',
        'r.name as report_name',
        'r.archived_at',
        't.name as team_name',
      ])
      .where('e.id', '=', job.reportEmailId)
      .forUpdate('e')
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';

    const finish = (
      status: 'sent' | 'skipped' | 'failed',
      code: 'report_archived' | 'no_recipient' | 'delivery_failed' | null,
    ) =>
      db(tx)
        .updateTable('insight.report_email')
        .set({ status, outcome_code: code })
        .where('id', '=', job.reportEmailId)
        .execute();

    if (row.archived_at !== null) {
      await finish('skipped', 'report_archived');
      return 'done';
    }
    const recipient = await deps.recipient(tx, row.recipient_membership_id);
    if (recipient === null || recipient.email === '') {
      await finish('skipped', 'no_recipient');
      return 'done';
    }
    const email = reportEmail({
      reportName: row.report_name,
      frequency: row.frequency as ScheduleFrequency,
      day: row.day,
      givenName: recipient.givenName,
      teamName: row.recipients === 'team' ? row.team_name : null,
      link: await deps.reportLink(tx, row.report_id),
    });
    const sent = await deps.send({ to: recipient.email, ...email, requestId: job.requestId });
    if (!sent.sent && deps.transient(sent.code)) return 'retry';
    await (sent.sent ? finish('sent', null) : finish('failed', 'delivery_failed'));
    return 'done';
  };
}
