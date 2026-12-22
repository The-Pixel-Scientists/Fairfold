// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The email that tells a candidate there is news of their application
// (migration 0415). It names no job, no stage and no answer: a mailbox can
// be read by others, so it says to sign in and links to their applications.
// The row is written with the change it tells of and sent by the worker, so
// a change that fails sends nothing.

import type { NoticeKind } from './moves.ts';
import { peopleDb, type Tx } from './context.ts';

const SUBJECTS: Readonly<Record<NoticeKind, string>> = {
  received: 'We have your application',
  moved: 'There is news about your application',
  interview: 'Your interview time has changed',
  offer: 'There is news about your application',
};

/** The email, in the words of docs/CONTENT-STYLE.md. It says nothing of what the news is. */
export function candidateNoticeEmail(input: {
  readonly kind: NoticeKind;
  readonly organisation: string;
  readonly givenName: string | null;
  /** The person's applications, or null where the portal's address is not set. */
  readonly link: string | null;
}): { subject: string; text: string } {
  return {
    subject: `${SUBJECTS[input.kind]}: ${input.organisation}`,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      input.kind === 'received'
        ? `${input.organisation} has your job application. You can follow it, and see anything you still need to do, in your account.`
        : `${input.organisation} has updated your job application. Sign in to read it.`,
      '',
      input.link === null
        ? 'Sign in to your account and open Your job applications.'
        : `Your applications: ${input.link}`,
    ].join('\n'),
  };
}

/** What the send needs from the platform. */
export interface NoticeDependencies {
  /** The person's address and given name, or null when there is nobody to write to. */
  readonly recipient: (
    tx: Tx,
    personId: string,
  ) => Promise<{ readonly email: string; readonly givenName: string | null } | null>;
  readonly organisation: (tx: Tx) => Promise<string>;
  /** The portal page of the person's applications, or null where the portal's address is not set. */
  readonly link: (tx: Tx) => Promise<string | null>;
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
export type NoticeOutcome = 'done' | 'retry' | 'missing';

/** One attempt at one notice. */
export function sendCandidateNotice(deps: NoticeDependencies) {
  return async (
    tx: Tx,
    job: { readonly noticeId: string; readonly requestId: string },
  ): Promise<NoticeOutcome> => {
    const db = peopleDb(tx);
    const row = await db
      .selectFrom('people.notice')
      .select(['status', 'kind', 'candidate_id'])
      .where('id', '=', job.noticeId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';
    const finish = (
      status: 'sent' | 'skipped' | 'failed',
      code: 'no_recipient' | 'delivery_failed' | null,
    ) =>
      db
        .updateTable('people.notice')
        .set({ status, outcome_code: code })
        .where('id', '=', job.noticeId)
        .execute();
    const candidate = await db
      .selectFrom('people.candidate')
      .select('person_id')
      .where('id', '=', row.candidate_id)
      .executeTakeFirst();
    const personId = candidate?.person_id ?? null;
    const recipient = personId === null ? null : await deps.recipient(tx, personId);
    if (recipient === null) {
      await finish('skipped', 'no_recipient');
      return 'done';
    }
    const email = candidateNoticeEmail({
      kind: row.kind as NoticeKind,
      organisation: await deps.organisation(tx),
      givenName: recipient.givenName,
      link: await deps.link(tx),
    });
    const sent = await deps.send({ to: recipient.email, ...email, requestId: job.requestId });
    if (!sent.sent && deps.transient(sent.code)) return 'retry';
    await (sent.sent ? finish('sent', null) : finish('failed', 'delivery_failed'));
    return 'done';
  };
}
