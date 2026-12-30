// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reminders of appointments (ADR 0099). The worker's daily scan writes a row
// for each one due, in a service that sends them, for a client who agreed;
// a job for each then sends it. Everything is asked again at that moment,
// so an appointment cancelled or an agreement withdrawn in between sends
// nothing. The database shows the worker no other client's address
// (migration 0494).

import { funderFormats, funderToday } from '@pixel-scientists/db';
import { formatDay, momentWords, wallClock } from '@pixel-scientists/domain/platform';

import { appointmentReminderEmail, MAX_REMINDER_DAYS } from '../contracts/index.ts';
import { addDays, casesDb, tenantId, type Tx } from './context.ts';

type TenantSettings = { 'app.tenant': { timezone: string } };

const DAY_MS = 86_400_000;

const zoneOf = async (tx: Tx): Promise<string> =>
  (
    await tx
      .$extendTables<TenantSettings>()
      .selectFrom('app.tenant')
      .select('timezone')
      .executeTakeFirstOrThrow()
  ).timezone;

/**
 * Whether a scan on `today` reminds of an appointment on `day`: from
 * `reminderDays` before it until the day before. Never on the day, when the
 * email could arrive after they have set off.
 */
export const remindsOn = (today: string, day: string, reminderDays: number): boolean =>
  day > today && day <= addDays(today, reminderDays);

/** Every appointment the worker is shown: booked, on a case still going, where both have said yes. */
const agreed = (tx: Tx) =>
  casesDb(tx)
    .selectFrom('cases.appointment as a')
    .innerJoin('cases.case as c', 'c.id', 'a.case_id')
    .innerJoin('cases.service as s', 's.id', 'c.service_id')
    .innerJoin('cases.client as p', 'p.id', 'c.client_id')
    .where('a.state', '=', 'booked')
    .where('c.closed_on', 'is', null)
    .where('s.reminder_days', 'is not', null)
    .where('p.email_reminders', '=', true);

/**
 * Writes the reminders due today, and queues every one still to be settled:
 * those, and any the mail server could not take the day before.
 */
export async function scanAppointments(
  tx: Tx,
  now: Date,
  queue: (tx: Tx, reminderId: string) => Promise<void>,
): Promise<void> {
  const today = await funderToday(tx, now);
  const zone = await zoneOf(tx);
  const ahead = await agreed(tx)
    .where('a.starts_at', '>', now)
    // A day more, so that no time zone puts one out of reach.
    .where('a.starts_at', '<', new Date(now.getTime() + (MAX_REMINDER_DAYS + 2) * DAY_MS))
    .select(['a.id', 'a.starts_at', 's.reminder_days'])
    .orderBy('a.starts_at')
    .orderBy('a.id')
    .execute();
  for (const one of ahead) {
    const day = wallClock(one.starts_at, zone).slice(0, 10);
    if (!remindsOn(today, day, one.reminder_days ?? 0)) continue;
    await casesDb(tx)
      .insertInto('cases.appointment_reminder')
      .columns(['tenant_id', 'case_id', 'appointment_id', 'starts_at'])
      // Copied in the database: a time read into a Date loses its microseconds.
      .expression((eb) =>
        eb
          .selectFrom('cases.appointment as a')
          .select(['a.tenant_id', 'a.case_id', 'a.id', 'a.starts_at'])
          .where('a.id', '=', one.id),
      )
      // One already settled goes again where it was set aside and is wanted after all, or where
      // the last they heard was another time: the appointment moved, and then moved back.
      .onConflict((oc) =>
        oc
          .columns(['tenant_id', 'appointment_id', 'starts_at'])
          .doUpdateSet({ status: 'pending', outcome_code: null })
          .where((eb) =>
            eb.or([
              eb('cases.appointment_reminder.status', '=', 'skipped'),
              eb.and([
                eb('cases.appointment_reminder.status', '=', 'sent'),
                eb.exists(
                  eb
                    .selectFrom('cases.appointment_reminder as later')
                    .select('later.id')
                    .whereRef(
                      'later.appointment_id',
                      '=',
                      'cases.appointment_reminder.appointment_id',
                    )
                    .whereRef('later.updated_at', '>', 'cases.appointment_reminder.updated_at')
                    .where('later.status', '=', 'sent'),
                ),
              ]),
            ]),
          ),
      )
      .execute();
  }
  const pending = await casesDb(tx)
    .selectFrom('cases.appointment_reminder')
    .select('id')
    .where('status', '=', 'pending')
    .orderBy('starts_at')
    .orderBy('id')
    .execute();
  for (const { id } of pending) await queue(tx, id);
}

export interface ReminderMail {
  /** Hands one email to the mail server. `retry` for a failure worth another try. */
  readonly send: (email: {
    readonly to: string;
    readonly subject: string;
    readonly text: string;
  }) => Promise<'sent' | 'retry' | 'failed'>;
  /** Records on the case that its client was reminded. */
  readonly record: (tx: Tx, caseId: string) => Promise<void>;
  /** Whether the organisation still has Case Management on. */
  readonly on: (tx: Tx) => Promise<boolean>;
}

/** One attempt at one reminder. */
export async function sendReminder(
  tx: Tx,
  reminderId: string,
  now: Date,
  mail: ReminderMail,
): Promise<'done' | 'missing' | 'retry'> {
  const db = casesDb(tx);
  const reminder = await db
    .selectFrom('cases.appointment_reminder')
    .select(['status', 'case_id', 'starts_at'])
    .where('id', '=', reminderId)
    .forUpdate()
    .executeTakeFirst();
  if (reminder === undefined) return 'missing';
  if (reminder.status !== 'pending') return 'done';
  const settle = (
    values:
      | { status: 'sent' }
      | { status: 'skipped'; outcome_code: 'not_wanted' }
      | { status: 'failed'; outcome_code: 'delivery_failed' },
  ) =>
    db.updateTable('cases.appointment_reminder').set(values).where('id', '=', reminderId).execute();

  const to = (await mail.on(tx))
    ? await agreed(tx)
        .innerJoin('cases.appointment_reminder as r', (join) =>
          join.onRef('r.appointment_id', '=', 'a.id').onRef('r.starts_at', '=', 'a.starts_at'),
        )
        .where('r.id', '=', reminderId)
        .select(['p.email', 'p.person_id'])
        .executeTakeFirst()
    : undefined;
  if (to === undefined || (to.person_id !== null && (await isErased(tx, to.person_id)))) {
    await settle({ status: 'skipped', outcome_code: 'not_wanted' });
    return 'done';
  }
  const zone = await zoneOf(tx);
  if (wallClock(reminder.starts_at, zone).slice(0, 10) <= (await funderToday(tx, now))) {
    // The mail server was out of reach until the day itself: too late to help.
    await settle({ status: 'failed', outcome_code: 'delivery_failed' });
    return 'done';
  }
  const formats = await funderFormats(tx);
  const result = await mail.send({
    to: to.email,
    ...appointmentReminderEmail({
      day: formatDay(
        wallClock(reminder.starts_at, zone),
        { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
        formats,
      ),
      time: momentWords(reminder.starts_at, zone, formats).time,
    }),
  });
  if (result === 'retry') return 'retry';
  if (result === 'failed') {
    await settle({ status: 'failed', outcome_code: 'delivery_failed' });
    return 'done';
  }
  await settle({ status: 'sent' });
  await mail.record(tx, reminder.case_id);
  return 'done';
}

/** A person erased in CRM a moment ago, whose cases are still to be cleared. */
const isErased = async (tx: Tx, personId: string): Promise<boolean> =>
  (
    await casesDb(tx)
      .selectNoFrom((eb) =>
        eb
          .fn<boolean>('party.is_erased', [tenantId(eb), eb.cast<string>(eb.val(personId), 'uuid')])
          .as('erased'),
      )
      .executeTakeFirstOrThrow()
  ).erased;
