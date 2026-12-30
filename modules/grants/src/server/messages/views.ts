// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An application's conversations as each side sees them, built field by field
// (ADR 0004, ADR 0096). Messages go through the domain's projections, so the
// applicant's side never sees a member's name; nor does it see whom a message
// was emailed to, or a held email. It sees the address an email came from only
// where the funder added it under somebody whose own address that is not, so
// nobody's words pass for another's.

import { fileTypes } from '@pixel-scientists/domain/files';
import {
  projectMessage,
  unreadCount,
  type MessageRecord,
  type ThreadRecord,
} from '@pixel-scientists/domain/notes';
import { peopleByIds, personAccounts } from '@pixel-scientists/party/server';

import { inOrder } from '../../contracts/index.ts';
import type {
  ApplicantConversation,
  ApplicantConversationDetail,
  EmailedFile,
  HeldEmail,
  HeldReason,
  MessageDelivery,
  StaffConversation,
  StaffConversationDetail,
} from '../../contracts/index.ts';
import { applicationCurrency } from '../currency.ts';
import { namesOf as membersNamed } from '../assessment/names.ts';
import type { NotesPlatform } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { readAsks } from '../variation-requests/read.ts';
import type { Conversation } from './conversations.ts';
import { messageDb } from './tables.ts';

/** What erasure leaves of an address. */
const ERASED = 'erased';

type Reading = Pick<NotesPlatform, 'readThreads'>;
type StaffReading = Pick<NotesPlatform, 'readThreads' | 'readBodies'>;

interface Held {
  readonly conversation: Conversation;
  readonly thread: ThreadRecord;
}

/** Each conversation with its messages, the one with the newest message first. */
async function withThreads(
  tx: Tx,
  notes: Reading,
  conversations: readonly Conversation[],
): Promise<Held[]> {
  const threads = await notes.readThreads(
    tx,
    conversations.map(({ id }) => id),
  );
  return conversations
    .flatMap((conversation) => {
      const thread = threads.get(conversation.id);
      return thread === undefined ? [] : [{ conversation, thread }];
    })
    .sort((a, b) => lastAt(b).getTime() - lastAt(a).getTime());
}

const lastAt = ({ conversation, thread }: Held): Date =>
  thread.messages.at(-1)?.createdAt ?? conversation.startedAt;

const summary = (held: Held, side: 'applicant' | 'staff') => ({
  id: held.conversation.id,
  subject: held.thread.subject,
  about: held.conversation.about,
  startedAt: held.conversation.startedAt.toISOString(),
  lastMessageAt: lastAt(held).toISOString(),
  messageCount: held.thread.messages.length,
  unreadCount: unreadCount(held.thread, side),
});

const applicantSummary = (held: Held): ApplicantConversation => ({
  ...summary(held, 'applicant'),
  justYou: held.conversation.audiencePersonId !== null,
});

export async function applicantConversations(
  tx: Tx,
  notes: Reading,
  conversations: readonly Conversation[],
): Promise<ApplicantConversation[]> {
  return (await withThreads(tx, notes, conversations)).map(applicantSummary);
}

/** The conversation as `personId` sees it. */
export async function applicantConversation(
  tx: Tx,
  notes: Reading,
  conversation: Conversation,
  personId: string,
): Promise<ApplicantConversationDetail> {
  const held = await oneThread(tx, notes, conversation);
  const emails = await emailsOf(tx, held.thread.messages);
  const accounts = await personAccounts(
    tx,
    held.thread.messages.flatMap(({ id, authorId }) =>
      authorId !== null && emails.get(id)?.dropped ? [authorId] : [],
    ),
  );
  /** Where it came from, unless that is the address of whoever it is said to be from. */
  const otherAddress = (authorId: string | null, email: BehindMessage | undefined) => {
    if (!email?.dropped || email.fromAddress === ERASED) return null;
    const own = accounts.get(authorId ?? '')?.email?.toLowerCase();
    return own === email.fromAddress ? null : email.fromAddress;
  };
  const reader = {
    audience: 'applicant',
    readAt: held.thread.applicantReadAt,
    personId,
  } as const;
  return {
    ...applicantSummary(held),
    messages: held.thread.messages.map((message) => {
      const email = emails.get(message.id);
      return {
        ...projectMessage(message, reader),
        byEmail: email !== undefined,
        addedByFunder: email?.dropped?.emailedAt ?? null,
        fromOtherAddress: otherAddress(message.authorId, email),
        files: email?.files ?? [],
      };
    }),
  };
}

export async function staffConversations(
  tx: Tx,
  notes: Reading,
  conversations: readonly Conversation[],
): Promise<StaffConversation[]> {
  const held = await withThreads(tx, notes, conversations);
  const names = await namesOf(tx, held);
  const waiting = await waitingCounts(
    tx,
    held.map(({ conversation }) => conversation.id),
  );
  return held.map((one) => staffSummary(one, names, waiting.get(one.conversation.id) ?? 0));
}

type Names = Awaited<ReturnType<typeof peopleByIds>>;

const staffSummary = (held: Held, names: Names, heldCount: number): StaffConversation => {
  const { audiencePersonId } = held.conversation;
  return {
    ...summary(held, 'staff'),
    with:
      audiencePersonId === null
        ? null
        : { personId: audiencePersonId, name: names.get(audiencePersonId)?.name ?? null },
    heldCount,
  };
};

export async function staffConversation(
  tx: Tx,
  notes: StaffReading,
  applicationId: string,
  conversation: Conversation,
): Promise<StaffConversationDetail> {
  const held = await oneThread(tx, notes, conversation);
  const { messages } = held.thread;
  const emails = await emailsOf(tx, messages);
  const deliveries = await deliveriesOf(tx, messages);
  const waiting = await heldEmails(tx, conversation.id);
  const asks = await readAsks(
    tx,
    notes,
    applicationId,
    { side: 'staff' },
    messages.flatMap(({ id, side }) => (side === 'applicant' ? [id] : [])),
  );
  const reader = { audience: 'staff', readAt: held.thread.staffReadAt } as const;
  return {
    ...staffSummary(held, await namesOf(tx, [held]), waiting.length),
    currency: await applicationCurrency(tx, applicationId),
    messages: messages.map((message) => {
      const email = emails.get(message.id);
      return {
        ...projectMessage(message, reader),
        fromAddress: email?.fromAddress ?? null,
        dropped: email?.dropped ?? null,
        files: email?.files ?? [],
        emailedTo: deliveries.get(message.id) ?? [],
        changes: inOrder(asks.filter(({ askedIn }) => askedIn?.messageId === message.id)),
      };
    }),
    held: waiting,
  };
}

async function oneThread(tx: Tx, notes: Reading, conversation: Conversation): Promise<Held> {
  const thread = (await notes.readThreads(tx, [conversation.id])).get(conversation.id);
  if (thread === undefined) throw new Error('A conversation has no thread.');
  return { conversation, thread };
}

const namesOf = (tx: Tx, held: readonly Held[]): Promise<Names> =>
  peopleByIds(
    tx,
    held.flatMap(({ conversation: { audiencePersonId: id } }) => (id === null ? [] : [id])),
  );

async function waitingCounts(
  tx: Tx,
  conversationIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (conversationIds.length === 0) return new Map();
  const rows = await messageDb(tx)
    .selectFrom('grants.message_email')
    .select((eb) => ['thread_id', eb.fn.countAll<string>().as('count')])
    .where('thread_id', 'in', conversationIds)
    .where('state', '=', 'waiting')
    .groupBy('thread_id')
    .execute();
  return new Map(rows.map((row) => [row.thread_id, Number(row.count)]));
}

/** The attachments of these emails, in the order each email gave them. */
async function filesOf(
  tx: Tx,
  emailIds: readonly string[],
): Promise<ReadonlyMap<string, EmailedFile[]>> {
  const files = new Map<string, EmailedFile[]>();
  if (emailIds.length === 0) return files;
  const rows = await messageDb(tx)
    .selectFrom('grants.message_email_file as l')
    .leftJoin('app.file as f', 'f.id', 'l.file_id')
    .select(['l.email_id', 'l.name', 'l.refusal', 'f.id', 'f.content_type', 'f.size_bytes'])
    .select('f.erased_at')
    .where('l.email_id', 'in', emailIds)
    .orderBy('l.position')
    .execute();
  for (const row of rows) {
    const type = fileTypes.find((candidate) => candidate === row.content_type);
    const kept = row.id !== null && row.erased_at === null && type !== undefined;
    files.set(row.email_id, [
      ...(files.get(row.email_id) ?? []),
      {
        name: row.name,
        file: kept ? { id: row.id as string, type, bytes: Number(row.size_bytes) } : null,
        refusal: row.refusal as EmailedFile['refusal'],
      },
    ]);
  }
  return files;
}

type BehindMessage = Pick<StaffConversationDetail['messages'][number], 'dropped' | 'files'> & {
  readonly fromAddress: string;
};

/** The email behind each message that came as one. */
async function emailsOf(
  tx: Tx,
  messages: readonly MessageRecord[],
): Promise<ReadonlyMap<string, BehindMessage>> {
  const ids = messages.flatMap(({ id, side }) => (side === 'applicant' ? [id] : []));
  if (ids.length === 0) return new Map();
  const rows = await messageDb(tx)
    .selectFrom('grants.message_email')
    .select(['id', 'message_id', 'from_address', 'held_for', 'decided_by', 'received_at'])
    .where('message_id', 'in', ids)
    .execute();
  const files = await filesOf(
    tx,
    rows.map((row) => row.id),
  );
  const members = await membersNamed(
    tx,
    rows.flatMap(({ held_for: why, decided_by: by }) =>
      why === 'dropped' && by !== null ? [by] : [],
    ),
  );
  return new Map(
    rows.flatMap((row): [string, BehindMessage][] =>
      row.message_id === null
        ? []
        : [
            [
              row.message_id,
              {
                fromAddress: row.from_address,
                dropped:
                  row.held_for === 'dropped'
                    ? {
                        by: members.get(row.decided_by ?? '') ?? null,
                        emailedAt: row.received_at.toISOString(),
                      }
                    : null,
                files: files.get(row.id) ?? [],
              },
            ],
          ],
    ),
  );
}

/** Whom each of the funder's messages was emailed to. An erased person is not named. */
async function deliveriesOf(
  tx: Tx,
  messages: readonly MessageRecord[],
): Promise<ReadonlyMap<string, MessageDelivery[]>> {
  const ids = messages.flatMap(({ id, side }) => (side === 'staff' ? [id] : []));
  const deliveries = new Map<string, MessageDelivery[]>();
  if (ids.length === 0) return deliveries;
  const rows = await messageDb(tx)
    .selectFrom('grants.message_notification')
    .select(['message_id', 'recipient_person_id', 'status'])
    .where('message_id', 'in', ids)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const names = await peopleByIds(
    tx,
    rows.flatMap(({ recipient_person_id: id }) => (id === null ? [] : [id])),
  );
  for (const row of rows) {
    const { recipient_person_id: personId } = row;
    deliveries.set(row.message_id, [
      ...(deliveries.get(row.message_id) ?? []),
      {
        name: personId === null ? null : (names.get(personId)?.name ?? null),
        status: row.status as MessageDelivery['status'],
      },
    ]);
  }
  return deliveries;
}

async function heldEmails(tx: Tx, conversationId: string): Promise<HeldEmail[]> {
  const rows = await messageDb(tx)
    .selectFrom('grants.message_email')
    .selectAll()
    .where('thread_id', '=', conversationId)
    .where('state', '=', 'waiting')
    .orderBy('received_at')
    .orderBy('id')
    .execute();
  const files = await filesOf(
    tx,
    rows.map((row) => row.id),
  );
  const names = await peopleByIds(
    tx,
    rows.map((row) => row.person_id),
  );
  return rows.map((row) => ({
    id: row.id,
    receivedAt: row.received_at.toISOString(),
    fromName: row.from_name,
    fromAddress: row.from_address,
    repliesFor: names.get(row.person_id)?.name ?? null,
    reason: row.held_for as HeldReason,
    body: row.body ?? '',
    files: files.get(row.id) ?? [],
  }));
}

/** Whether the file came with an email in this conversation; staff may have held ones too. */
export async function isEmailedFile(
  tx: Tx,
  conversationId: string,
  fileId: string,
  options: { readonly held: boolean },
): Promise<boolean> {
  const row = await messageDb(tx)
    .selectFrom('grants.message_email_file as l')
    .innerJoin('grants.message_email as e', 'e.id', 'l.email_id')
    .select('l.id')
    .where('e.thread_id', '=', conversationId)
    .where('l.file_id', '=', fileId)
    .where('e.state', 'in', options.held ? ['added', 'waiting'] : ['added'])
    .executeTakeFirst();
  return row !== undefined;
}
