// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails to members, and to the people who look after an organisation's
// membership (migration 0449). None says what someone owes or what was
// decided: a mailbox can be read by others, so each says to sign in and links
// to their own page. One about an event that has moved says when and where it
// was and is, because somebody may be about to set off for it, and leaves out
// what the event is. The row is written with the change it
// tells of, or by the daily scan, and sent by the worker.

import type {
  NoticeOutcome,
  PersonEmail,
  PersonEmailFacts,
  SendPersonEmail,
} from '@pixel-scientists/domain/platform';

import { membershipDb, type Tx } from './context.ts';

/** Where and when an event was, and is now, in words. */
interface Moved {
  readonly from: string;
  readonly to: string;
}

/** What an email is about, and for a reminder whether the term has ended yet. */
type News = 'application' | 'due' | 'run_out' | 'charge' | 'ended' | 'event' | 'development';

const WORDS: Readonly<Record<News, { subject: string; says: (organisation: string) => string }>> = {
  application: {
    subject: 'News about your membership application',
    says: (organisation) =>
      `${organisation} has answered an application for membership. Sign in to read it.`,
  },
  due: {
    subject: 'Your membership is due to be renewed',
    says: (organisation) =>
      `Your membership of ${organisation}, or one you look after, ends soon. Sign in to see when, and to renew it.`,
  },
  run_out: {
    subject: 'Your membership needs renewing',
    says: (organisation) =>
      `Your membership of ${organisation}, or one you look after, has come to the end of its term. Sign in to renew it, or to say you are leaving.`,
  },
  charge: {
    subject: 'Something to pay for your membership',
    says: (organisation) =>
      `${organisation} has asked for a payment for your membership, or for one you look after. Sign in to see what it is for and how to pay.`,
  },
  ended: {
    subject: 'Your membership has ended',
    says: (organisation) =>
      `Your membership of ${organisation}, or one you look after, has ended. Sign in to see it, or to join again.`,
  },
  event: {
    subject: 'A change to your place at an event',
    says: (organisation) =>
      `${organisation} has changed a place at one of its events for members. Sign in to see your events.`,
  },
  development: {
    subject: 'News about your professional development record',
    says: (organisation) =>
      `${organisation} is reviewing members' professional development, and has something for you to read. Sign in to see it.`,
  },
};

/** The email, in the words of docs/CONTENT-STYLE.md. */
export function memberNoticeEmail(
  kind: string,
  step: number | null,
  { organisation, givenName, link }: PersonEmailFacts,
  moved: Moved | null = null,
): PersonEmail {
  if (moved !== null) {
    return {
      subject: `An event you have a place at has changed: ${organisation}`,
      text: [
        `Hello ${givenName ?? 'there'},`,
        '',
        `${organisation} has changed an event you have a place at.`,
        '',
        `It was: ${moved.from}`,
        `It is now: ${moved.to}`,
        '',
        `If you can no longer come, sign in to give up your place, or let ${organisation} know.`,
        '',
        `Your membership: ${link}`,
      ].join('\n'),
    };
  }
  const reminds = kind === 'renewal' || kind === 'reminder';
  const { subject, says } = WORDS[reminds ? ((step ?? 0) > 0 ? 'run_out' : 'due') : (kind as News)];
  return {
    subject: `${subject}: ${organisation}`,
    text: [
      `Hello ${givenName ?? 'there'},`,
      '',
      says(organisation),
      '',
      `Your membership: ${link}`,
    ].join('\n'),
  };
}

/** One attempt at one notice. */
export function sendMemberNotice(deliver: SendPersonEmail<Tx>) {
  return async (
    tx: Tx,
    job: { readonly noticeId: string; readonly requestId: string },
  ): Promise<NoticeOutcome> => {
    const db = membershipDb(tx);
    const row = await db
      .selectFrom('membership.notice')
      .select(['status', 'kind', 'step', 'person_id', 'moved_from', 'moved_to'])
      .where('id', '=', job.noticeId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';
    const result = await deliver(tx, {
      personId: row.person_id,
      requestId: job.requestId,
      words: (facts) =>
        memberNoticeEmail(
          row.kind,
          row.step,
          facts,
          row.moved_from === null || row.moved_to === null
            ? null
            : { from: row.moved_from, to: row.moved_to },
        ),
    });
    if (result === 'retry') return 'retry';
    await db
      .updateTable('membership.notice')
      .set({ status: result.status, outcome_code: result.code })
      .where('id', '=', job.noticeId)
      .execute();
    return 'done';
  };
}
