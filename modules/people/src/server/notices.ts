// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The email that tells a candidate there is news of their application
// (migration 0426). It names no job, no stage and no answer: a mailbox can
// be read by others, so it says to sign in and links to their applications.
// The row is written with the change it tells of and sent by the worker, so
// a change that fails sends nothing.

import type {
  NoticeOutcome,
  PersonEmail,
  PersonEmailFacts,
  SendPersonEmail,
} from '@pixel-scientists/domain/platform';

import type { NoticeKind } from './moves.ts';
import { peopleDb, type Tx } from './context.ts';

const SUBJECTS: Readonly<Record<NoticeKind, string>> = {
  received: 'We have your application',
  moved: 'There is news about your application',
  // Sent for a first booking, a new time and a cancelled one.
  interview: 'There is news about your interview',
  offer: 'There is news about your application',
};

/** The email, in the words of docs/CONTENT-STYLE.md. It says nothing of what the news is. */
export function candidateNoticeEmail(
  kind: NoticeKind,
  { organisation, givenName, link }: PersonEmailFacts,
): PersonEmail {
  return {
    subject: `${SUBJECTS[kind]}: ${organisation}`,
    text: [
      `Hello ${givenName ?? 'there'},`,
      '',
      kind === 'received'
        ? `${organisation} has your job application. You can follow it, and see anything you still need to do, in your account.`
        : `${organisation} has updated your job application. Sign in to read it.`,
      '',
      `Your applications: ${link}`,
    ].join('\n'),
  };
}

/** One attempt at one notice. */
export function sendCandidateNotice(deliver: SendPersonEmail<Tx>) {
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
    const candidate = await db
      .selectFrom('people.candidate')
      .select('person_id')
      .where('id', '=', row.candidate_id)
      .executeTakeFirst();
    const result = await deliver(tx, {
      personId: candidate?.person_id ?? null,
      requestId: job.requestId,
      words: (facts) => candidateNoticeEmail(row.kind as NoticeKind, facts),
    });
    if (result === 'retry') return 'retry';
    await db
      .updateTable('people.notice')
      .set({ status: result.status, outcome_code: result.code })
      .where('id', '=', job.noticeId)
      .execute();
    return 'done';
  };
}
