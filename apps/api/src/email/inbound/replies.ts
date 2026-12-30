// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The job that reads the replies people email to a conversation (ADR 0096).
// It runs as app_mail_log, as the mail log's job does (ADR 0062).
//
// For each waiting reply, oldest first and at most BATCH a run:
// - not a readable email: refused, `unreadable`;
// - the applicant, or whoever the address was given to, has been erased:
//   refused, `erased`;
// - a Message-ID the relay has brought the conversation before: `repeated`. A
//   copy a member dropped (ADR 0110) is no reason: nobody vouched for that one;
// - otherwise it is read, and kept in the conversation.
// It becomes a message from whoever it is from when the relay vouches for
// the sender, the address is that of somebody the conversation is with now, a
// person wrote it, and it says something or has a file. Any other is held in
// the conversation with the reason, for staff to add or set aside: nothing
// sent to a conversation is dropped without somebody seeing it. The raw email
// is wiped in every outcome. A storage or scanner outage fails the job,
// which pg-boss retries; the reply waits.

import { attempt, asMailLogger, type Transaction } from '@pixel-scientists/db';
import type { DB as AppTables } from '@pixel-scientists/db/generated/app';
import type { DB as GrantsTables } from '@pixel-scientists/db/generated/grants';
import type { DB as PartyTables } from '@pixel-scientists/db/generated/party';
import { JobError, sendJob, type RunningJob } from '@pixel-scientists/db/jobs';
import type { HeldReason } from '@pixel-scientists/grants/contracts';
import { randomUUID } from 'node:crypto';

import { recordAudit } from '../../audit/writer.ts';
import type { FileService } from '../../platform/files/index.ts';
import { notesPlatform } from '../../platform/notes/index.ts';
import { ApiError } from '../../problems.ts';
import { jobActor } from '../../worker/job-actor.ts';
import type { ModuleJob } from '../../worker/registry.ts';
import { jobFiles, plainLine, storeAttachments } from './attachments.ts';
import { matchingDb, peopleWith, teamOf } from './matching.ts';
import { parseMessage, UnreadableMessage, type ParsedMessage } from './mime.ts';
import { replyMailQueue, vouchedFor } from './receive.ts';
import { isAutomaticReply, NO_WORDS, ONLY_FILES, replyText, wholeText } from './reply-text.ts';

/** Replies one run reads; a fuller inbox sends the next run. */
const BATCH = 20;

type Tables = Pick<AppTables, 'app.membership' | 'app.tenant_module'> &
  Pick<PartyTables, 'party.party' | 'party.person'> &
  Pick<
    GrantsTables,
    | 'grants.application'
    | 'grants.application_colleague'
    | 'grants.application_message'
    | 'grants.message_address'
    | 'grants.message_email'
    | 'grants.message_email_file'
    | 'grants.message_email_party'
    | 'grants.reply_inbox'
  >;

const tablesOf = (trx: Transaction<unknown>) => trx.$extendTables<Tables>();
type Db = ReturnType<typeof tablesOf>;

type Outcome =
  | { readonly status: 'read' | 'repeated' }
  | { readonly status: 'refused'; readonly problem: 'unreadable' | 'erased' };

export interface ReplyMailJobDependencies {
  /** The worker's file service, which stores each attachment as an upload is stored. */
  readonly files: FileService;
  /** The relay's name in Authentication-Results; with none, every reply is held. */
  readonly authservId: string | undefined;
}

export function replyMailJob(deps: ReplyMailJobDependencies): ModuleJob {
  return {
    queue: replyMailQueue,
    handler: async (trx, job) => {
      if (!replyMailQueue.data.safeParse(job.data).success) throw new JobError('invalid_payload');
      // Read as app_worker, before the role changes. A module that is off keeps its replies waiting.
      const grants = await tablesOf(trx)
        .selectFrom('app.tenant_module')
        .select('enabled')
        .where('module', '=', 'grants')
        .executeTakeFirst();
      if (grants?.enabled !== true) return;
      const more = await asMailLogger(trx, (tx) => readWaiting(tx, job, deps));
      if (more) {
        await sendJob(
          trx,
          replyMailQueue,
          { slot: randomUUID() },
          { sender: job.context.sender, requestId: job.context.requestId, causingUserId: null },
        );
      }
    },
  };
}

/** Reads up to BATCH waiting replies; true when there may be more. */
async function readWaiting(
  trx: Transaction<unknown>,
  job: RunningJob<unknown>,
  deps: ReplyMailJobDependencies,
): Promise<boolean> {
  const db = tablesOf(trx);
  const waiting = await db
    .selectFrom('grants.reply_inbox')
    .select(['id', 'address_id', 'message', 'received_at'])
    .where('status', '=', 'waiting')
    .orderBy('received_at')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of waiting) {
    // As Outcome, for the callback below assigns it.
    let outcome = { status: 'refused', problem: 'unreadable' } as Outcome;
    let failure: unknown;
    const done = await attempt(trx, async () => {
      try {
        outcome = await readOne(trx, job, deps, {
          addressId: row.address_id,
          bytes: row.message ?? Buffer.alloc(0),
          receivedAt: row.received_at,
        });
      } catch (error) {
        failure = error;
        throw error;
      }
    });
    if (!done) {
      // An outage is retried with the reply still waiting; anything else is one Fairfold cannot read.
      if (failure instanceof ApiError && failure.status === 503) throw failure;
      job.recordsFailure?.('unreadable', failure);
      outcome = { status: 'refused', problem: 'unreadable' };
    }
    await db
      .updateTable('grants.reply_inbox')
      .set({
        message: null,
        status: outcome.status,
        problem: outcome.status === 'refused' ? outcome.problem : null,
        finished_at: new Date(),
      })
      .where('id', '=', row.id)
      .execute();
  }
  return waiting.length === BATCH;
}

interface Arrived {
  readonly addressId: string;
  readonly bytes: Uint8Array;
  readonly receivedAt: Date;
}

async function readOne(
  trx: Transaction<unknown>,
  job: RunningJob<unknown>,
  deps: ReplyMailJobDependencies,
  arrived: Arrived,
): Promise<Outcome> {
  const db = tablesOf(trx);
  let parsed: ParsedMessage;
  try {
    parsed = parseMessage(arrived.bytes);
  } catch (error) {
    if (error instanceof UnreadableMessage) return { status: 'refused', problem: 'unreadable' };
    throw error;
  }
  const { from } = parsed;
  if (from === null) return { status: 'refused', problem: 'unreadable' };

  const conversation = await db
    .selectFrom('grants.message_address as d')
    .innerJoin('grants.application_message as l', 'l.thread_id', 'd.thread_id')
    .innerJoin('grants.application as a', 'a.id', 'l.application_id')
    .innerJoin('party.party as t', 't.id', 'd.person_id')
    .innerJoin('party.party as p', 'p.id', 'a.applicant_person_id')
    .select([
      'd.tenant_id',
      'd.thread_id',
      'd.person_id',
      'l.audience_person_id',
      'a.id as application_id',
      'a.applicant_person_id',
      'a.created_by',
      't.status as person_status',
      'p.status as applicant_status',
    ])
    .where('d.id', '=', arrived.addressId)
    .executeTakeFirstOrThrow();
  if (conversation.person_status === 'erased' || conversation.applicant_status === 'erased') {
    return { status: 'refused', problem: 'erased' };
  }

  const headerId = parsed.messageId === null ? null : plainLine(parsed.messageId, 998) || null;
  if (headerId !== null) {
    const first = await db
      .selectFrom('grants.message_email')
      .select('id')
      .where('thread_id', '=', conversation.thread_id)
      .where('header_message_id', '=', headerId)
      .where('held_for', 'is distinct from', 'dropped')
      .executeTakeFirst();
    if (first !== undefined) return { status: 'repeated' };
  }

  const sender = await senderIn(db, conversation, from.address);
  const written = replyText(parsed.text);
  const heldFor: HeldReason | null = isAutomaticReply(parsed.headers)
    ? 'automatic_reply'
    : sender === null
      ? 'other_sender'
      : deps.authservId === undefined || !vouchedFor(arrived.bytes, deps.authservId)
        ? 'not_vouched'
        : written === null && parsed.attachments.length === 0
          ? 'empty'
          : null;
  // A held email shows staff all it said when nothing could be told apart as the reply.
  const body =
    written ??
    (heldFor === null ? null : wholeText(parsed.text)) ??
    (parsed.attachments.length === 0 ? NO_WORDS : ONLY_FILES);

  const messageId =
    heldFor === null && sender !== null
      ? await notesPlatform.addMessage(trx, {
          threadId: conversation.thread_id,
          side: 'applicant',
          body,
          authorId: sender.personId,
        })
      : null;
  const { id: emailId } = await db
    .insertInto('grants.message_email')
    .values({
      tenant_id: conversation.tenant_id,
      thread_id: conversation.thread_id,
      person_id: sender?.personId ?? conversation.person_id,
      message_id: messageId,
      header_message_id: headerId,
      from_name: from.name === null ? null : plainLine(from.name, 200) || null,
      from_address: from.address.slice(0, 320),
      state: messageId === null ? 'waiting' : 'added',
      held_for: heldFor,
      body: messageId === null ? body : null,
      received_at: arrived.receivedAt,
    })
    .returning('id')
    .executeTakeFirstOrThrow();

  // Kept under whoever the address was given to, it may be from somebody else in the records, whose
  // erasure and subject access reach it by this. Not from the team, as everywhere else.
  const under = sender?.personId ?? conversation.person_id;
  const records = matchingDb(trx);
  const others = (
    await peopleWith(records, new Map([[from.address, 'from' as const]]), await teamOf(records))
  ).filter(({ id }) => id !== under);
  if (others.length > 0) {
    await db
      .insertInto('grants.message_email_party')
      .values(
        others.map(({ id }) => ({
          tenant_id: conversation.tenant_id,
          email_id: emailId,
          person_id: id,
        })),
      )
      .execute();
  }

  // A file counts as its sender's upload, or, for somebody with no account, as that of whoever
  // opened the application.
  const member = sender?.membershipId ?? conversation.created_by;
  const files = await storeAttachments(
    member === null ? null : jobFiles(trx, job, deps.files, conversation.tenant_id, member),
    parsed,
  );
  if (files.length > 0) {
    await db
      .insertInto('grants.message_email_file')
      .values(
        files.map((file) => ({ tenant_id: conversation.tenant_id, email_id: emailId, ...file })),
      )
      .execute();
  }

  await recordAudit(trx, jobActor(job), {
    action:
      messageId === null ? 'grants.application.email_held' : 'grants.application.message_sent',
    entityId: conversation.application_id,
    subjectPartyId: conversation.applicant_person_id,
    changes: {
      'grants.message_email.id': { after: emailId },
      ...(messageId === null
        ? { 'grants.message_email.held_for': { after: heldFor } }
        : {
            'app.message.id': { after: messageId },
            'app.message.side': { after: 'applicant' },
          }),
    },
  });
  return { status: 'read' };
}

/**
 * Whoever has this address among the people the conversation is with now, whoever the reply
 * address was given to first: two people may share an address, and one may answer an email sent
 * on. Somebody who has left the application is nobody here, so staff see their email first.
 */
async function senderIn(
  db: Db,
  conversation: {
    readonly application_id: string;
    readonly applicant_person_id: string;
    readonly person_id: string;
    readonly audience_person_id: string | null;
  },
  address: string,
): Promise<{ personId: string; membershipId: string | null } | null> {
  const colleagues = await db
    .selectFrom('grants.application_colleague')
    .select('person_id')
    .where('application_id', '=', conversation.application_id)
    .where('person_id', 'is not', null)
    .where('ending', 'is', null)
    .execute();
  const only = conversation.audience_person_id;
  const people = [
    conversation.applicant_person_id,
    ...colleagues.flatMap(({ person_id: id }) => (id === null ? [] : [id])),
  ].filter((id) => only === null || id === only);
  if (people.length === 0) return null;
  const found = await db
    .selectFrom('party.person as p')
    .leftJoin('app.membership as m', 'm.user_id', 'p.user_id')
    .select(['p.id', 'm.id as membership_id'])
    .where('p.id', 'in', people)
    .where((eb) => eb(eb.fn('lower', ['p.email']), '=', address))
    .execute();
  const first = found.find(({ id }) => id === conversation.person_id) ?? found[0];
  return first === undefined ? null : { personId: first.id, membershipId: first.membership_id };
}
