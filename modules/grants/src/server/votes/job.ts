// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's part of a vote (ADR 0009, ADR 0068): who is to be emailed,
// one voter's link or reminder, and deleting registers whose time is up. A
// key is made here, as its email is sent, and only its hash is kept.
//
// A reminder goes to those who have not voted. Staff are not told who or
// how many that was, since the difference between two reminders would say
// who voted in between. Nothing here counts a ballot or moves a vote on
// (architecture rule 9).

import { funderFormats } from '@pixel-scientists/db';

import type { MailSender } from '../decisions/context.ts';
import { portalBase } from '../portal-link.ts';
import type { Tx } from '../programme/tables.ts';
import { linkEmail } from './emails.ts';
import { newLinkKey } from './keys.ts';
import { databaseClock, voteById } from './read.ts';
import { voteState } from './state.ts';
import { voteDb } from './tables.ts';

const DAY = 24 * 60 * 60 * 1000;

/** The failures worth another try: the mail server was not reached, or did not answer in time. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

export type LinksTo = 'waiting' | 'not_voted';

/** The voters an ask is for, read when it runs. Empty once voting is over. */
export async function votersToEmail(
  tx: Tx,
  { voteId, to }: { readonly voteId: string; readonly to: LinksTo },
): Promise<string[]> {
  const vote = await voteById(tx, voteId);
  if (vote === undefined) return [];
  const state = voteState(vote, await databaseClock(tx));
  if (state !== 'open' && (state !== 'upcoming' || to === 'not_voted')) return [];
  let voters = voteDb(tx)
    .selectFrom('grants.vote_voter as v')
    .select('v.id')
    .where('v.vote_id', '=', voteId)
    .where('v.email', 'is not', null)
    .orderBy('v.id');
  voters =
    to === 'waiting'
      ? voters.where('v.link_state', '=', 'waiting')
      : voters.where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('grants.vote_mark as m')
                .select('m.id')
                .whereRef('m.voter_id', '=', 'v.id'),
            ),
          ),
        );
  return (await voters.execute()).map(({ id }) => id);
}

export interface VoteEmailDependencies {
  readonly sender: MailSender;
  readonly portalOrigin: string;
}

/** `done` where there is nothing more to do, sent or not; `retry` where the mail server was not reached. */
export async function sendVoterLink(
  { sender, portalOrigin }: VoteEmailDependencies,
  tx: Tx,
  job: { readonly voterId: string; readonly to: LinksTo; readonly requestId: string },
): Promise<'done' | 'retry'> {
  const db = voteDb(tx);
  const voter = await db
    .selectFrom('grants.vote_voter')
    .select(['id', 'vote_id', 'email', 'link_state', 'links_sent'])
    .where('id', '=', job.voterId)
    .forUpdate()
    .executeTakeFirst();
  if (voter === undefined || voter.email === null) return 'done';
  if (job.to === 'waiting' && voter.link_state !== 'waiting') return 'done';
  const vote = await voteById(tx, voter.vote_id);
  if (vote === undefined) return 'done';
  const now = await databaseClock(tx);
  const state = voteState(vote, now);
  if (state !== 'open' && state !== 'upcoming') return 'done';
  const voted = await db
    .selectFrom('grants.vote_mark')
    .select('id')
    .where('voter_id', '=', voter.id)
    .executeTakeFirst();
  if (voted !== undefined) return 'done';

  const { name: funder } = await db
    .selectFrom('app.tenant')
    .select('name')
    .executeTakeFirstOrThrow();
  const fresh = await newLinkKey();
  const email = linkEmail(
    {
      funder,
      title: vote.title,
      opensAt: vote.opens_at,
      closesAt: vote.closes_at,
      timeZone: vote.timezone,
      formats: await funderFormats(tx),
    },
    `${await portalBase(tx, portalOrigin)}/votes/${vote.id}`,
    fresh.key,
    { why: job.to === 'waiting' ? 'listed' : 'reminder', now },
  );
  const result = await sender.send({ to: voter.email, ...email, requestId: job.requestId });
  if (!result.sent && TRANSIENT.has(result.code)) return 'retry';
  const update = db.updateTable('grants.vote_voter').where('id', '=', voter.id);
  if (result.sent) {
    await update
      .set({
        key_hash: fresh.hash,
        links_sent: voter.links_sent + 1,
        link_sent_at: now,
        // A reminder changes nothing staff can see.
        ...(job.to === 'waiting' ? { link_state: 'sent' as const } : {}),
      })
      .execute();
  } else if (job.to === 'waiting') {
    await update.set({ link_state: 'failed' }).execute();
  }
  return 'done';
}

/**
 * Deletes the voters of every vote whose time to keep them is up, and
 * answers whose they were. The database refuses to delete any other.
 */
export async function forgetVoters(tx: Tx): Promise<string[]> {
  const db = voteDb(tx);
  const now = await databaseClock(tx);
  const votes = await db
    .selectFrom('grants.vote as v')
    .select(['v.id', 'v.closes_at', 'v.keep_voters_days'])
    .where((eb) =>
      eb.exists(
        eb.selectFrom('grants.vote_voter as p').select('p.id').whereRef('p.vote_id', '=', 'v.id'),
      ),
    )
    .execute();
  const due = votes
    .filter((vote) => vote.closes_at.getTime() + vote.keep_voters_days * DAY < now.getTime())
    .map(({ id }) => id);
  const gone = await db
    .deleteFrom('grants.vote_voter')
    .where((eb) =>
      eb.or([
        // Whatever the vote says, nobody is kept for more than a year.
        eb('created_at', '<', new Date(now.getTime() - 365 * DAY)),
        ...(due.length === 0 ? [] : [eb('vote_id', 'in', due)]),
      ]),
    )
    .returning('vote_id')
    .execute();
  return [...new Set(gone.map(({ vote_id }) => vote_id))];
}
