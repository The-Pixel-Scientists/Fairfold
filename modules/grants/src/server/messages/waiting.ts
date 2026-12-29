// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The conversations somebody on the team should open, across every submitted
// application and grant (ADR 0096): those with a message from the applicant's
// side that no member has opened, and those with an email that waits to be
// added or set aside. It gives whose each is and since when, never a word of
// it, so opening one stays the read that is audited.

import { funderToday } from '@pixel-scientists/db';
import { peopleByIds } from '@pixel-scientists/party/server';

import { WAITING_PAGE_SIZE } from '../../contracts/index.ts';
import type {
  WaitingConversation,
  WaitingConversationList,
  WaitingConversationQuery,
} from '../../contracts/index.ts';
import { applicantNames, applicantParty } from '../applicants.ts';
import { namesOf } from '../assessment/names.ts';
import { officersOf } from '../finance/officers.ts';
import type { Tx } from '../programme/tables.ts';
import { messageDb } from './tables.ts';

interface Waiting {
  readonly threadId: string;
  readonly unread: number;
  readonly held: number;
  readonly since: Date;
}

export async function waitingConversations(
  tx: Tx,
  query: WaitingConversationQuery,
  membershipId: string,
): Promise<WaitingConversationList> {
  const waiting = await everythingWaiting(tx);
  const applications = await applicationsOf(
    tx,
    waiting.map(({ threadId }) => threadId),
  );
  const officers = await officersOf(
    tx,
    [...new Set([...applications.values()].map(({ application_id: id }) => id))],
    await funderToday(tx),
  );
  const all = waiting.flatMap((one) => {
    const application = applications.get(one.threadId);
    return application === undefined
      ? []
      : [{ ...one, application, officerId: officers.get(application.application_id) ?? null }];
  });
  const mine = all.filter(({ officerId }) => officerId === membershipId);
  const chosen = query.officer === 'me' ? mine : all;
  const pages = Math.max(1, Math.ceil(chosen.length / WAITING_PAGE_SIZE));
  const page = Math.min(Number(query.page ?? '1'), pages);
  const shown = chosen.slice((page - 1) * WAITING_PAGE_SIZE, page * WAITING_PAGE_SIZE);

  const applicants = await applicantNames(
    tx,
    shown.map(({ application }) => applicantParty(application)),
  );
  const people = await peopleByIds(
    tx,
    shown.flatMap(({ application: { audience_person_id: id } }) => (id === null ? [] : [id])),
  );
  const members = await namesOf(
    tx,
    shown.flatMap(({ officerId }) => officerId ?? []),
  );
  return {
    conversations: shown.map((one): WaitingConversation => {
      const { application, officerId } = one;
      const personId = application.audience_person_id;
      return {
        id: one.threadId,
        submissionId: application.application_id,
        subject: application.subject,
        with: personId === null ? null : { personId, name: people.get(personId)?.name ?? null },
        applicant: applicants.get(applicantParty(application)) ?? '',
        programme: application.programme,
        unreadCount: one.unread,
        heldCount: one.held,
        waitingSince: one.since.toISOString(),
        officer:
          officerId === null
            ? null
            : { membershipId: officerId, name: members.get(officerId) ?? null },
      };
    }),
    counts: { all: all.length, mine: mine.length },
    page,
    pages,
  };
}

/** Each conversation with something in it to open, the longest waiting first. */
async function everythingWaiting(tx: Tx): Promise<Waiting[]> {
  const db = messageDb(tx);
  const messages = await db
    .selectFrom('app.message as m')
    .innerJoin('app.message_thread as t', 't.id', 'm.thread_id')
    .select((eb) => [
      'm.thread_id',
      eb.fn.countAll<string>().as('count'),
      eb.fn.min('m.created_at').as('since'),
    ])
    .where('m.side', '=', 'applicant')
    .where((eb) =>
      eb.or([
        eb('t.staff_read_at', 'is', null),
        eb('m.created_at', '>', eb.ref('t.staff_read_at')),
      ]),
    )
    .groupBy('m.thread_id')
    .execute();
  const emails = await db
    .selectFrom('grants.message_email')
    .select((eb) => [
      'thread_id',
      eb.fn.countAll<string>().as('count'),
      eb.fn.min('received_at').as('since'),
    ])
    .where('state', '=', 'waiting')
    .groupBy('thread_id')
    .execute();
  const waiting = new Map(
    messages.map((row): [string, Waiting] => [
      row.thread_id,
      { threadId: row.thread_id, unread: Number(row.count), held: 0, since: row.since },
    ]),
  );
  for (const { thread_id: threadId, count, since } of emails) {
    const unread = waiting.get(threadId);
    waiting.set(threadId, {
      threadId,
      unread: unread?.unread ?? 0,
      held: Number(count),
      since: unread === undefined || since < unread.since ? since : unread.since,
    });
  }
  return [...waiting.values()].sort(
    (a, b) => a.since.getTime() - b.since.getTime() || a.threadId.localeCompare(b.threadId),
  );
}

/** What each conversation is about, by its id. Staff never see a draft. */
async function applicationsOf(tx: Tx, threadIds: readonly string[]) {
  if (threadIds.length === 0) return new Map<string, never>();
  const rows = await messageDb(tx)
    .selectFrom('grants.application_message as l')
    .innerJoin('app.message_thread as t', 't.id', 'l.thread_id')
    .innerJoin('grants.application as a', 'a.id', 'l.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select(['l.thread_id', 'l.application_id', 'l.audience_person_id', 't.subject'])
    .select(['a.organisation_id', 'a.applicant_person_id', 'p.title as programme'])
    .where('l.thread_id', 'in', threadIds)
    .where('a.status', '<>', 'draft')
    .execute();
  return new Map(rows.map((row) => [row.thread_id, row]));
}
