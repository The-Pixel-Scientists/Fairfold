// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An application's conversations (ADR 0096): who each is with, and the one a
// message belongs in. The platform holds the threads and their messages;
// grants holds which application each is about, the one person it is with
// when it is not with everyone, and what Fairfold started it about.

import type { ConversationTopic } from '../../contracts/index.ts';
import type { NotesPlatform } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { messageDb } from './tables.ts';

export interface Conversation {
  readonly id: string;
  /** The one person it is with, or null for everyone who works on the application. */
  readonly audiencePersonId: string | null;
  readonly about: ConversationTopic | null;
  readonly startedAt: Date;
}

export interface PersonOnApplication {
  readonly personId: string;
  readonly part: 'applicant' | 'colleague';
}

/** Everyone who works on the application: its applicant, then the colleagues who joined and stayed. */
export async function peopleOn(tx: Tx, applicationId: string): Promise<PersonOnApplication[]> {
  const db = messageDb(tx);
  const application = await db
    .selectFrom('grants.application')
    .select('applicant_person_id')
    .where('id', '=', applicationId)
    .executeTakeFirst();
  if (application === undefined) return [];
  const colleagues = await db
    .selectFrom('grants.application_colleague')
    .select('person_id')
    .where('application_id', '=', applicationId)
    .where('person_id', 'is not', null)
    .where('ending', 'is', null)
    .orderBy('accepted_at')
    .orderBy('id')
    .execute();
  const others = new Set(colleagues.flatMap(({ person_id: id }) => (id === null ? [] : [id])));
  others.delete(application.applicant_person_id);
  return [
    { personId: application.applicant_person_id, part: 'applicant' },
    ...[...others].map((personId) => ({ personId, part: 'colleague' as const })),
  ];
}

/** The application's conversations, or only those `personId` is in. */
export async function conversationsOn(
  tx: Tx,
  applicationId: string,
  options: { readonly personId?: string; readonly conversationId?: string } = {},
): Promise<Conversation[]> {
  let query = messageDb(tx)
    .selectFrom('grants.application_message')
    .select(['thread_id', 'audience_person_id', 'about', 'created_at'])
    .where('application_id', '=', applicationId);
  const { personId, conversationId } = options;
  if (personId !== undefined) {
    query = query.where((eb) =>
      eb.or([eb('audience_person_id', 'is', null), eb('audience_person_id', '=', personId)]),
    );
  }
  if (conversationId !== undefined) query = query.where('thread_id', '=', conversationId);
  const rows = await query.execute();
  return rows.map((row) => ({
    id: row.thread_id,
    audiencePersonId: row.audience_person_id,
    about: row.about as ConversationTopic | null,
    startedAt: row.created_at,
  }));
}

/** Starts a conversation with everyone on the application, or with one of them. */
export async function startConversation(
  tx: Tx,
  notes: Pick<NotesPlatform, 'addThread'>,
  conversation: {
    readonly applicationId: string;
    readonly subject: string;
    readonly audiencePersonId?: string | null;
    readonly about?: ConversationTopic;
    readonly progressReportId?: string;
  },
): Promise<string> {
  const { audiencePersonId = null, about, progressReportId } = conversation;
  const threadId = await notes.addThread(tx, conversation.subject);
  await messageDb(tx)
    .insertInto('grants.application_message')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      application_id: conversation.applicationId,
      thread_id: threadId,
      // The jobs hold no right to the audience, and what they start is everyone's.
      ...(audiencePersonId === null ? {} : { audience_person_id: audiencePersonId }),
      ...(about === undefined ? {} : { about }),
      ...(progressReportId === undefined ? {} : { progress_report_id: progressReportId }),
    }))
    .execute();
  return threadId;
}

/** What Fairfold writes about, each in a conversation of its own that later messages join. */
export type Topic =
  | {
      readonly about: 'report';
      readonly report: { readonly id: string; readonly title: string };
    }
  | { readonly about: 'decision' | 'agreement'; readonly subject: string };

/**
 * The application's conversation about a report, its decision or its agreement, started if there
 * is none. It takes a lock on the application's conversations until the transaction ends, so a
 * request and a job that both write the first message share one.
 */
export async function conversationAbout(
  tx: Tx,
  notes: Pick<NotesPlatform, 'addThread'>,
  applicationId: string,
  topic: Topic,
): Promise<string> {
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn('pg_advisory_xact_lock', [
          eb.fn('hashtextextended', [
            eb.val(`grants.application_message:${applicationId}`),
            eb.val(0),
          ]),
        ])
        .as('locked'),
    )
    .execute();
  let query = messageDb(tx)
    .selectFrom('grants.application_message')
    .select('thread_id')
    .where('application_id', '=', applicationId)
    .where('about', '=', topic.about);
  if (topic.about === 'report') query = query.where('progress_report_id', '=', topic.report.id);
  const existing = await query.executeTakeFirst();
  if (existing !== undefined) return existing.thread_id;
  return startConversation(tx, notes, {
    applicationId,
    about: topic.about,
    ...(topic.about === 'report'
      ? { subject: `Progress report: ${topic.report.title}`, progressReportId: topic.report.id }
      : { subject: topic.subject }),
  });
}

/** The conversation a message is in, so what follows from it is answered there. */
export async function conversationOf(tx: Tx, messageId: string): Promise<string> {
  const { thread_id: threadId } = await messageDb(tx)
    .selectFrom('app.message')
    .select('thread_id')
    .where('id', '=', messageId)
    .executeTakeFirstOrThrow();
  return threadId;
}
