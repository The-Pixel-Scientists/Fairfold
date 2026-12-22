// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emailed reminders that a check, training or anything else a role asks for
// lapses soon or has lapsed (migration 0491). Each morning the worker's scan
// counts what nobody has been told about yet, writes one row for each member
// who works with volunteers, marks what it counted, and queues the send for
// each row in the same transaction. So a member gets one email a morning at
// most, however many there are, and is told about each one twice at most:
// before it lapses and once it has.
//
// The email says how many and links to the list. It names nobody: a mailbox
// is a poorer place for that than the list itself.

import { volunteersDb, type Tx } from './context.ts';
import { currentEvidence, evidenceDays } from './evidence-list.ts';

/** Rows marked in one statement. */
const BATCH = 1000;

/**
 * The worker's scan in one tenant. `recipients` are the active members who
 * may work with volunteers, as the platform's roles say today; with none,
 * nothing is written or marked. `queue` sends the job for one row in the
 * same transaction.
 */
export async function scanVolunteerReminders(
  tx: Tx,
  input: { readonly now: Date; readonly recipients: readonly string[] },
  queue: (tx: Tx, reminderId: string) => Promise<void>,
): Promise<number> {
  if (input.recipients.length === 0) return 0;
  const db = volunteersDb(tx);
  const days = await evidenceDays(tx, input.now);
  const due = await currentEvidence(tx)
    .select((eb) => ['e.id', eb('e.expires_on', '<', days.today).as('lapsed')])
    .where('e.status', '=', 'seen')
    .where((eb) =>
      eb.or([
        eb.and([eb('e.expires_on', '<', days.today), eb('e.lapsed_told_at', 'is', null)]),
        eb.and([
          eb('e.expires_on', '>=', days.today),
          eb('e.expires_on', '<=', days.soon),
          eb('e.soon_told_at', 'is', null),
        ]),
      ]),
    )
    .execute();
  if (due.length === 0) return 0;
  const lapsed = due.filter((row) => row.lapsed).map((row) => row.id);
  const soon = due.filter((row) => !row.lapsed).map((row) => row.id);
  const rows = await db
    .insertInto('volunteers.reminder')
    .values((eb) =>
      input.recipients.map((membershipId) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        day: days.today,
        recipient_membership_id: membershipId,
        soon: soon.length,
        lapsed: lapsed.length,
      })),
    )
    .onConflict((oc) => oc.columns(['tenant_id', 'recipient_membership_id', 'day']).doNothing())
    .returning('id')
    .execute();
  // A second scan the same day writes nothing, and leaves what it found for tomorrow.
  if (rows.length === 0) return 0;
  for (const [ids, column] of [
    [soon, 'soon_told_at'],
    [lapsed, 'lapsed_told_at'],
  ] as const) {
    for (let start = 0; start < ids.length; start += BATCH) {
      await db
        .updateTable('volunteers.evidence')
        .set((eb) => ({ [column]: eb.fn<Date>('now', []) }))
        .where('id', 'in', ids.slice(start, start + BATCH))
        .execute();
    }
  }
  for (const row of rows) await queue(tx, row.id);
  return rows.length;
}

/** The email, in the words of docs/CONTENT-STYLE.md. It names no person and nothing about one. */
export function volunteerReminderEmail(input: {
  readonly soon: number;
  readonly lapsed: number;
  readonly givenName: string | null;
  /** The list, or null where the console's address is not set. */
  readonly link: string | null;
}): { subject: string; text: string } {
  const many = (count: number, one: string, more: string) =>
    count === 1 ? one : more.replace('#', String(count));
  const lines = [
    ...(input.lapsed === 0
      ? []
      : [
          many(
            input.lapsed,
            'One check, training or reference for a volunteer has lapsed.',
            '# checks, training or references for volunteers have lapsed.',
          ),
        ]),
    ...(input.soon === 0
      ? []
      : [
          many(
            input.soon,
            'One check, training or reference for a volunteer lapses soon.',
            '# checks, training or references for volunteers lapse soon.',
          ),
        ]),
  ];
  return {
    subject:
      input.lapsed > 0
        ? 'Volunteer checks or training have lapsed'
        : 'Volunteer checks or training lapse soon',
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      ...lines,
      '',
      input.link === null
        ? 'Sign in to Fairfold and open the list from Volunteers, under Checks and training.'
        : `See which here: ${input.link}`,
      '',
      'You get this email because you may work with volunteers. It does not say who they are: that stays in Fairfold.',
    ].join('\n'),
  };
}

/** What the send needs from the platform. */
export interface VolunteerReminderDependencies {
  /** The member's own address and given name, if they are active and may still work with volunteers. */
  readonly recipient: (
    tx: Tx,
    membershipId: string,
  ) => Promise<{ readonly email: string; readonly givenName: string | null } | null>;
  /** The console page of the list, or null where the console's address is not set. */
  readonly listLink: (tx: Tx, state: 'lapsed' | 'soon') => Promise<string | null>;
  readonly send: (email: {
    readonly to: string;
    readonly subject: string;
    readonly text: string;
    readonly requestId: string;
  }) => Promise<{ readonly sent: true } | { readonly sent: false; readonly code: string }>;
  /** Mail server failures worth another try. */
  readonly transient: (code: string) => boolean;
}

/** `done` when the row is finished or was already; `retry` when the mail server could not be reached; `missing` for no such row. */
export type VolunteerReminderOutcome = 'done' | 'retry' | 'missing';

/** One attempt at one reminder row. */
export function sendVolunteerReminder(deps: VolunteerReminderDependencies) {
  return async (
    tx: Tx,
    job: { readonly reminderId: string; readonly requestId: string },
  ): Promise<VolunteerReminderOutcome> => {
    const db = volunteersDb(tx);
    const row = await db
      .selectFrom('volunteers.reminder')
      .select(['status', 'recipient_membership_id', 'soon', 'lapsed'])
      .where('id', '=', job.reminderId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';
    const finish = (
      status: 'sent' | 'skipped' | 'failed',
      code: 'no_recipient' | 'delivery_failed' | null,
    ) =>
      db
        .updateTable('volunteers.reminder')
        .set({ status, outcome_code: code })
        .where('id', '=', job.reminderId)
        .execute();

    const recipient = await deps.recipient(tx, row.recipient_membership_id);
    if (recipient === null || recipient.email === '') {
      await finish('skipped', 'no_recipient');
      return 'done';
    }
    const email = volunteerReminderEmail({
      soon: row.soon,
      lapsed: row.lapsed,
      givenName: recipient.givenName,
      link: await deps.listLink(tx, row.lapsed > 0 ? 'lapsed' : 'soon'),
    });
    const sent = await deps.send({ to: recipient.email, ...email, requestId: job.requestId });
    if (!sent.sent && deps.transient(sent.code)) return 'retry';
    await (sent.sent ? finish('sent', null) : finish('failed', 'delivery_failed'));
    return 'done';
  };
}
