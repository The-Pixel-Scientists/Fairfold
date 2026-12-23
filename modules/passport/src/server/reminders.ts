// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emailed reminders that a document is running out or has (migration 0420).
// The landing page says so too, but only to somebody who signs in, and a
// lapsed insurance certificate is found when a funder asks for it. Each
// morning the worker's scan writes one row for each member who keeps the
// profile, for each document in use whose newest version is inside its
// kind's reminder or past its day, and queues the send in the same
// transaction. A row's key is the version, the kind of reminder, the day
// and the member, so a repeat scan adds nothing, and a version whose day
// moves is reminded about the new one.

import { funderFormats } from '@pixel-scientists/db';
import { formatDay, type FormatCountry } from '@pixel-scientists/domain/platform';

import { addDays, passportDb, type Tx } from './context.ts';

export type DocumentReminderKind = 'running_out' | 'run_out';

/** The most rows one scan writes; the rest wait for the next morning. */
const SCAN_LIMIT = 2_000;
const BATCH = 500;

/** The newest version of each document in use, where it has a last day. */
async function datedVersions(tx: Tx) {
  const rows = await passportDb(tx)
    .selectFrom('passport.document as d')
    .innerJoin('passport.document_kind as k', 'k.id', 'd.kind_id')
    .innerJoin('passport.document_version as v', 'v.document_id', 'd.id')
    .distinctOn('d.id')
    .select((eb) => [
      'v.id',
      'k.remind_days',
      eb.cast<string | null>('v.expires_on', 'text').as('expires_on'),
    ])
    .where('d.archived_at', 'is', null)
    .orderBy('d.id')
    .orderBy('v.number', 'desc')
    .execute();
  return rows.flatMap(({ id, remind_days, expires_on }) =>
    expires_on === null ? [] : [{ id, remindDays: remind_days, expiresOn: expires_on }],
  );
}

/**
 * The worker's scan in one tenant. `recipients` are the active members who
 * keep the profile, as the platform's roles say today; with none, nothing
 * is written. `queue` sends the job for one row in the same transaction.
 */
export async function scanDocumentReminders(
  tx: Tx,
  input: { readonly today: string; readonly recipients: readonly string[] },
  queue: (tx: Tx, reminderId: string) => Promise<void>,
): Promise<number> {
  if (input.recipients.length === 0) return 0;
  const due = (await datedVersions(tx))
    .filter(({ expiresOn, remindDays }) => expiresOn <= addDays(input.today, remindDays))
    .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
  const values = due
    .flatMap(({ id, expiresOn }) =>
      input.recipients.map((membershipId) => ({
        version_id: id,
        kind: expiresOn < input.today ? 'run_out' : 'running_out',
        expires_on: expiresOn,
        recipient_membership_id: membershipId,
      })),
    )
    .slice(0, SCAN_LIMIT);
  let written = 0;
  for (let start = 0; start < values.length; start += BATCH) {
    const rows = await passportDb(tx)
      .insertInto('passport.document_reminder')
      .values((eb) =>
        values.slice(start, start + BATCH).map((value) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...value,
        })),
      )
      .onConflict((oc) =>
        oc
          .columns(['tenant_id', 'version_id', 'kind', 'expires_on', 'recipient_membership_id'])
          .doNothing(),
      )
      .returning('id')
      .execute();
    for (const { id } of rows) await queue(tx, id);
    written += rows.length;
  }
  return written;
}

/** The email, in the words of docs/CONTENT-STYLE.md. */
export function documentReminderEmail(input: {
  readonly kind: DocumentReminderKind;
  readonly title: string;
  readonly expiresOn: string;
  /** The organisation's way of writing dates. */
  readonly formats: FormatCountry;
  readonly givenName: string | null;
  /** The document's page, or null where the console's address is not set. */
  readonly link: string | null;
}): { subject: string; text: string } {
  const day = formatDay(input.expiresOn, undefined, input.formats);
  const past = input.kind === 'run_out';
  return {
    subject: past ? `${input.title} ran out on ${day}` : `${input.title} runs out on ${day}`,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      past
        ? `${input.title}, in your organisation's profile, ran out on ${day}. A funder that asks for it now would get one that is out of date.`
        : `${input.title}, in your organisation's profile, runs out on ${day}.`,
      '',
      'Add the new version when you have it. The old one is kept.',
      '',
      input.link === null
        ? 'Sign in to Fairfold and open it from Organisation Profile, under Documents.'
        : `Open it here: ${input.link}`,
      '',
      "You get this email because you may change your organisation's profile.",
    ].join('\n'),
  };
}

/** What the send needs from the platform. */
export interface DocumentReminderDependencies {
  /** The member's own address and given name, if they are active and may still keep the profile. */
  readonly recipient: (
    tx: Tx,
    membershipId: string,
  ) => Promise<{ readonly email: string; readonly givenName: string | null } | null>;
  /** The console page of a document, or null where the console's address is not set. */
  readonly documentLink: (tx: Tx, documentId: string) => Promise<string | null>;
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
export type DocumentReminderOutcome = 'done' | 'retry' | 'missing';

type ReminderCode = 'replaced' | 'date_moved' | 'no_recipient' | 'delivery_failed';

/** One attempt at one row. A version replaced, archived or given a new day since the scan sends nothing. */
export function sendDocumentReminder(deps: DocumentReminderDependencies) {
  return async (
    tx: Tx,
    job: { readonly reminderId: string; readonly requestId: string },
  ): Promise<DocumentReminderOutcome> => {
    const db = passportDb(tx);
    const row = await db
      .selectFrom('passport.document_reminder as m')
      .innerJoin('passport.document_version as v', 'v.id', 'm.version_id')
      .innerJoin('passport.document as d', 'd.id', 'v.document_id')
      .select((eb) => [
        'm.status',
        'm.kind',
        eb.cast<string>('m.expires_on', 'text').as('reminder_day'),
        'm.recipient_membership_id',
        'd.id as document_id',
        'd.title',
        'd.archived_at',
        eb.cast<string | null>('v.expires_on', 'text').as('version_day'),
        eb
          .exists(
            eb
              .selectFrom('passport.document_version as newer')
              .select('newer.id')
              .whereRef('newer.document_id', '=', 'v.document_id')
              .whereRef('newer.number', '>', 'v.number'),
          )
          .as('replaced'),
      ])
      .where('m.id', '=', job.reminderId)
      .forUpdate('m')
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';

    const finish = async (
      status: 'sent' | 'skipped' | 'failed',
      code: ReminderCode | null,
    ): Promise<'done'> => {
      await db
        .updateTable('passport.document_reminder')
        .set({ status, outcome_code: code })
        .where('id', '=', job.reminderId)
        .execute();
      return 'done';
    };

    if (row.replaced === true || row.archived_at !== null) return finish('skipped', 'replaced');
    if (row.version_day !== row.reminder_day) return finish('skipped', 'date_moved');
    const recipient = await deps.recipient(tx, row.recipient_membership_id);
    if (recipient === null || recipient.email === '') return finish('skipped', 'no_recipient');
    const email = documentReminderEmail({
      kind: row.kind === 'run_out' ? 'run_out' : 'running_out',
      title: row.title,
      expiresOn: row.reminder_day,
      formats: await funderFormats(tx),
      givenName: recipient.givenName,
      link: await deps.documentLink(tx, row.document_id),
    });
    const sent = await deps.send({ to: recipient.email, ...email, requestId: job.requestId });
    if (!sent.sent && deps.transient(sent.code)) return 'retry';
    return sent.sent ? finish('sent', null) : finish('failed', 'delivery_failed');
  };
}
