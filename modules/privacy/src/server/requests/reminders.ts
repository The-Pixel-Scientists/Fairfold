// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails about a rights request. First, reminders of its due date (migration 0390): Home
// shows the requests that are due or late, but only to someone who signs in;
// a statutory deadline should not hang on that. Each morning the worker's
// scan writes one row for each member who may manage requests, for each open
// request due within REMIND_DAYS (due_soon) or past its due date (overdue),
// and queues the send for each row in the same transaction. A row's key is
// the request, the kind, the due date and the member, so a repeat scan adds
// nothing and a request whose due date moves is reminded about the new one.
//
// Two more kinds are written as they happen (migration 0433, notices.ts):
// `received` when a request arrives from the portal, and `message` when one
// side has written to the other or the request's dates have changed. A
// third, `file`, tells the person that a file is there to download
// (migration 0467), and is not sent if it has been taken back since.
//
// The email names the kind of request, its due date and a link to it. It
// never names the person the request is about or what they asked: a
// mailbox is a poorer place for that than the request's own page.

import { funderFormats } from '@pixel-scientists/db';
import { formatDay, type FormatCountry } from '@pixel-scientists/domain/platform';
import { privacyDb, type Tx } from '../context.ts';

/** How many days before its due date a request is first reminded about. */
export const REMIND_DAYS = 7;

export type RequestReminderKind = 'due_soon' | 'overdue';

/** Every kind of email staff get about a request. */
export type RequestEmailKind = RequestReminderKind | 'received' | 'message';

const DAY = 86_400_000;

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** Which reminder a request due on `dueOn` needs on `today`, if any. */
export function reminderKind(today: string, dueOn: string): RequestReminderKind | null {
  const left = daysBetween(today, dueOn);
  if (left < 0) return 'overdue';
  return left <= REMIND_DAYS ? 'due_soon' : null;
}

/** The most rows one scan writes; the rest wait for the next morning. */
const SCAN_LIMIT = 2_000;

/**
 * The worker's scan in one tenant. `recipients` are the active members who
 * may manage requests, as the platform's roles say today; with none, nothing
 * is written. `queue` sends the job for one row in the same transaction.
 */
export async function scanRequestReminders(
  tx: Tx,
  input: { readonly today: string; readonly recipients: readonly string[] },
  queue: (tx: Tx, reminderId: string) => Promise<void>,
): Promise<number> {
  if (input.recipients.length === 0) return 0;
  const db = privacyDb(tx);
  const open = await db
    .selectFrom('privacy.rights_request')
    .select((eb) => ['id', eb.cast<string>('due_on', 'text').as('due_on')])
    .where('clock_state', '<>', 'closed')
    .where('due_on', 'is not', null)
    .where('due_on', '<=', addDays(input.today, REMIND_DAYS))
    .orderBy('due_on')
    .orderBy('id')
    .execute();
  const values = open.flatMap((request) => {
    const kind = reminderKind(input.today, request.due_on);
    return kind === null
      ? []
      : input.recipients.map((membershipId) => ({
          request_id: request.id,
          kind,
          due_on: request.due_on,
          recipient_membership_id: membershipId,
        }));
  });
  let written = 0;
  for (let start = 0; start < Math.min(values.length, SCAN_LIMIT); start += 500) {
    const rows = await db
      .insertInto('privacy.request_reminder')
      .values((eb) =>
        values.slice(start, Math.min(start + 500, SCAN_LIMIT)).map((value) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...value,
        })),
      )
      .onConflict((oc) =>
        oc.columns(['request_id', 'kind', 'due_on', 'recipient_membership_id']).doNothing(),
      )
      .returning('id')
      .execute();
    for (const row of rows) await queue(tx, row.id);
    written += rows.length;
  }
  return written;
}

/** `date` moved by `days`, both `YYYY-MM-DD`. */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** Each kind of request as the email's sentence names it. */
const kindNames: Readonly<Record<string, string>> = {
  access: 'subject access',
  rectification: 'rectification',
  erasure: 'erasure',
  restriction: 'restriction',
  portability: 'data portability',
  objection: 'objection',
  automated_decision: 'automated decision',
  complaint: 'complaint',
};

const WEEKDAY = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const;

/** The email, in the words of docs/CONTENT-STYLE.md. It names no person and nothing they asked. */
export function requestReminderEmail(input: {
  readonly kind: RequestEmailKind;
  readonly requestKind: string;
  /** Null while its clock is stopped, or once it is closed. */
  readonly dueOn: string | null;
  readonly givenName: string | null;
  /** The request's page, or null where the console's address is not set. */
  readonly link: string | null;
  /** The country its date is written for: the funder's. */
  readonly formats?: FormatCountry;
}): { subject: string; text: string } {
  const what = `${kindNames[input.requestKind] ?? 'rights'} request`;
  const a = /^[aeiou]/.test(what) ? 'An' : 'A';
  const day = input.dueOn === null ? null : formatDay(input.dueOn, WEEKDAY, input.formats);
  const due = day === null ? '' : ` It is due on ${day}.`;
  const words: Readonly<Record<RequestEmailKind, { subject: string; lead: string }>> = {
    overdue: {
      subject: `Rights request overdue since ${day ?? 'its due date'}`,
      lead: `${a} ${what} was due on ${day ?? 'its due date'} and is still open. That is past the time the law allows, so please answer it as soon as you can.`,
    },
    due_soon: {
      subject: `Rights request due on ${day ?? 'its due date'}`,
      lead: `${a} ${what} is due on ${day ?? 'its due date'}. Please answer it by then, or record an extension if the law allows one.`,
    },
    received: {
      subject: 'New rights request from the portal',
      lead: `${a} ${what} has arrived from the portal, and its clock has started.${due}`,
    },
    message: {
      subject: 'News on a rights request',
      lead: `The person who sent ${a.toLowerCase()} ${what} has written to you about it, or withdrawn it.${due}`,
    },
  };
  const { subject, lead } = words[input.kind];
  const open =
    input.link === null
      ? 'Sign in to Fairfold and open it from Data Protection, under Requests.'
      : `Open it here: ${input.link}`;
  return {
    subject,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      lead,
      '',
      open,
      '',
      'You get this email because you may manage rights requests in Data Protection. It does not say who the request is about: that stays in Fairfold.',
    ].join('\n'),
  };
}

/** The email to the person who sent a request from the portal. It says nothing of what was asked or written. */
export function senderUpdateEmail(input: {
  readonly funder: string;
  readonly givenName: string | null;
  /** The request's page in the portal. */
  readonly link: string;
}): { subject: string; text: string } {
  return {
    subject: `Your request to ${input.funder} about your data`,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      `There is an update on the request you sent ${input.funder} about your personal data. Sign in to read it:`,
      '',
      input.link,
      '',
      'If you did not send a request, please tell them.',
    ].join('\n'),
  };
}

/** The email to that person when a file has been added for them. It names no file and says nothing of what is in it. */
export function senderFileEmail(input: {
  readonly funder: string;
  readonly givenName: string | null;
  readonly link: string;
}): { subject: string; text: string } {
  return {
    subject: `${input.funder} has a file for you`,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      `${input.funder} has answered the request you sent about your personal data with a file for you to download. Sign in to get it:`,
      '',
      input.link,
      '',
      'You will be asked to confirm it is you first. The page says how long the file stays there.',
      '',
      'If you did not send a request, please tell them.',
    ].join('\n'),
  };
}

/** What the send needs from the platform. */
export interface RequestReminderDependencies {
  /** The member's own address and given name, if they are active and may still manage requests. */
  readonly recipient: (
    tx: Tx,
    membershipId: string,
  ) => Promise<{ readonly email: string; readonly givenName: string | null } | null>;
  /** The address, given name and portal page for the person who sent a request, with the funder's name, if their account may still send one. */
  readonly sender: (
    tx: Tx,
    membershipId: string,
    requestId: string,
  ) => Promise<{
    readonly email: string;
    readonly givenName: string | null;
    readonly funder: string;
    readonly link: string;
  } | null>;
  /** The console page of a request, or null where the console's address is not set. */
  readonly requestLink: (tx: Tx, requestId: string) => Promise<string | null>;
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
export type RequestReminderOutcome = 'done' | 'retry' | 'missing';

type ReminderCode =
  'request_closed' | 'date_moved' | 'no_recipient' | 'delivery_failed' | 'file_gone';

/** One attempt at one reminder row. A request closed or given a new date since the scan sends nothing. */
export function sendRequestReminder(deps: RequestReminderDependencies) {
  return async (
    tx: Tx,
    job: { readonly reminderId: string; readonly requestId: string },
  ): Promise<RequestReminderOutcome> => {
    const db = privacyDb(tx);
    const row = await db
      .selectFrom('privacy.request_reminder as m')
      .innerJoin('privacy.rights_request as r', 'r.id', 'm.request_id')
      .select((eb) => [
        'm.status',
        'm.kind',
        eb.cast<string>('m.due_on', 'text').as('reminder_due_on'),
        'm.recipient_membership_id',
        'm.request_id',
        'r.kind as request_kind',
        'r.sent_by',
        'r.clock_state',
        eb.cast<string | null>('r.due_on', 'text').as('request_due_on'),
      ])
      .where('m.id', '=', job.reminderId)
      .forUpdate('m')
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';

    const finish = (status: 'sent' | 'skipped' | 'failed', code: ReminderCode | null) =>
      db
        .updateTable('privacy.request_reminder')
        .set({ status, outcome_code: code })
        .where('id', '=', job.reminderId)
        .execute();

    const toSender =
      (row.kind === 'message' || row.kind === 'file') &&
      row.recipient_membership_id === row.sent_by;
    const dated = row.kind === 'due_soon' || row.kind === 'overdue';

    // Closing a request is itself news to either side; every other email is about an open one.
    if (row.clock_state === 'closed' && !toSender && row.kind !== 'message') {
      await finish('skipped', 'request_closed');
      return 'done';
    }
    if (dated && row.request_due_on !== row.reminder_due_on) {
      await finish('skipped', 'date_moved');
      return 'done';
    }
    if (row.kind === 'file') {
      const waiting = await db
        .selectFrom('privacy.request_file as l')
        .innerJoin('app.file as f', 'f.id', 'l.file_id')
        .select('l.id')
        .where('l.request_id', '=', row.request_id)
        .where('f.erased_at', 'is', null)
        .limit(1)
        .executeTakeFirst();
      if (waiting === undefined) {
        await finish('skipped', 'file_gone');
        return 'done';
      }
    }
    let to: string;
    let email: { subject: string; text: string };
    if (toSender) {
      const sender = await deps.sender(tx, row.recipient_membership_id, row.request_id);
      if (sender === null || sender.email === '') {
        await finish('skipped', 'no_recipient');
        return 'done';
      }
      to = sender.email;
      email = row.kind === 'file' ? senderFileEmail(sender) : senderUpdateEmail(sender);
    } else {
      const recipient = await deps.recipient(tx, row.recipient_membership_id);
      if (recipient === null || recipient.email === '') {
        await finish('skipped', 'no_recipient');
        return 'done';
      }
      to = recipient.email;
      email = requestReminderEmail({
        formats: await funderFormats(tx),
        kind: row.kind as RequestEmailKind,
        requestKind: row.request_kind,
        dueOn: dated ? row.reminder_due_on : row.request_due_on,
        givenName: recipient.givenName,
        link: await deps.requestLink(tx, row.request_id),
      });
    }
    const sent = await deps.send({ to, ...email, requestId: job.requestId });
    if (!sent.sent && deps.transient(sent.code)) return 'retry';
    await (sent.sent ? finish('sent', null) : finish('failed', 'delivery_failed'));
    return 'done';
  };
}
