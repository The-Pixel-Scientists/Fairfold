// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The voting page's handlers (ADR 0068): no session, no tenant, no cookie.
// The database finds the funder from the address inside three approved
// functions. A voter's key is hashed here and goes no further. Nothing logs
// a key, an address, a postcode or a choice.
//
// Asking for a link answers the same, and as fast, whoever asks: the email
// goes after the answer does.

import type { z } from 'zod';

import { outwardCode, publicVoteMessages, publicVoteSchema } from '../../contracts/index.ts';
import type { castBallot, checkVoter, PublicVote, signUpToVote } from '../../contracts/index.ts';
import type { MailSender } from '../decisions/context.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import { linkEmail, noLinkEmail, votePage, type VoteFacts } from './emails.ts';
import { emailKey, hashOf, newLinkKey } from './keys.ts';

export type JoinCode = 'ok' | 'voted' | 'wait' | 'unknown' | 'outside' | 'closed' | 'not_found';
export type CastCode = 'ok' | 'not_found' | 'not_open' | 'closed' | 'unknown' | 'invalid' | 'voted';

/**
 * How many a client network, or one address, may ask for. A hall full of
 * people share one connection, so a ballot's limit is far above a form's.
 */
export const voteLimits = {
  /** Each guesses at a key, though 60 bits is far past guessing. */
  vote_key: { max: 600, windowSeconds: 3600 },
  vote_ballot: { max: 600, windowSeconds: 3600 },
  vote_sign_up: { max: 60, windowSeconds: 3600 },
  /** One address in one vote, so nobody can fill a stranger's inbox. */
  vote_address: { max: 5, windowSeconds: 3600 },
} as const;
export type VoteLimit = keyof typeof voteLimits;

interface VoteAddress {
  readonly slug: string;
  readonly voteId: string;
}

export interface PublicVoteDependencies extends Pick<GrantsDependencies, 'notFound' | 'refuse'> {
  readonly votes: {
    /** The page as the database answers it, and null where there is none to see. */
    read(
      vote: VoteAddress,
      keyHash: Buffer | null,
    ): Promise<{ readonly voter: string | null } | null>;
    join(
      vote: VoteAddress,
      voter: {
        readonly email: string;
        readonly emailKey: string;
        readonly outwardCode: string | null;
        readonly keyHash: Buffer;
        readonly requestId: string;
      },
    ): Promise<{ readonly code: JoinCode; readonly vote: VoteFacts | null }>;
    cast(
      vote: VoteAddress,
      ballot: {
        readonly keyHash: Buffer;
        readonly choices: readonly string[];
        readonly requestId: string;
      },
    ): Promise<CastCode>;
  };
  /** Adds one to a limit's counter for a subject, which is stored only as a keyed hash. */
  count(
    limit: VoteLimit,
    subject: string,
    windowSeconds: number,
  ): Promise<{ readonly count: number; readonly retryAfter: number }>;
  slowDown(retryAfterSeconds: number): Error;
  readonly sender: MailSender;
  readonly portalOrigin: string;
  /** An email that did not go, by its code. The person asks again. */
  notSent(code: string): void;
}

interface PublicVoteArgs<I> {
  readonly context: { readonly requestId: string };
  readonly input: I;
  /** The network the request came from, which only a limit's counter sees. */
  readonly client: string;
}
type Body<R extends { readonly body: z.ZodType }> = z.output<R['body']>;
interface Params {
  readonly params: VoteAddress;
}

/** Postgres reads a uuid in any case, so a vote has one spelling wherever it is counted. */
const canonical = ({ slug, voteId }: VoteAddress): VoteAddress => ({
  slug,
  voteId: voteId.toLowerCase(),
});

export function publicVoteHandlers(deps: PublicVoteDependencies) {
  async function limit(name: VoteLimit, subject: string): Promise<{ over: number | null }> {
    const { max, windowSeconds } = voteLimits[name];
    const { count, retryAfter } = await deps.count(name, subject, windowSeconds);
    return { over: count > max ? retryAfter : null };
  }
  async function slowDownOver(name: VoteLimit, client: string): Promise<void> {
    const { over } = await limit(name, client);
    if (over !== null) throw deps.slowDown(over);
  }
  const refuse = (field: string, message: string) =>
    deps.refuse(400, message, [{ field, message }]);

  async function getPublicVote({
    input,
  }: Pick<PublicVoteArgs<Params>, 'input'>): Promise<PublicVote> {
    const page = await deps.votes.read(canonical(input.params), null);
    if (page === null) throw deps.notFound();
    const { voter: _voter, ...shown } = page;
    const parsed = publicVoteSchema.safeParse(shown);
    // The page's own words stay out of the log: a schema message can quote a value.
    if (!parsed.success) throw new Error('A public vote did not pass its schema.');
    return parsed.data;
  }

  async function checkVoterHandler({
    input,
    client,
  }: PublicVoteArgs<Params & { body: Body<typeof checkVoter> }>): Promise<{
    voter: 'ready' | 'voted' | 'unknown';
  }> {
    await slowDownOver('vote_key', client);
    const hash = hashOf(input.body.key);
    const page = await deps.votes.read(canonical(input.params), hash);
    if (page === null) throw deps.notFound();
    return { voter: page.voter === 'ready' || page.voter === 'voted' ? page.voter : 'unknown' };
  }

  async function signUp({
    context,
    input: { params, body },
    client,
  }: PublicVoteArgs<Params & { body: Body<typeof signUpToVote> }>): Promise<{ asked: true }> {
    await slowDownOver('vote_sign_up', client);
    const vote = canonical(params);
    const page = await deps.votes.read(vote, null);
    if (page === null) throw deps.notFound();
    const outward = body.postcode === '' ? null : outwardCode(body.postcode);
    if ((page as { asksPostcode?: unknown }).asksPostcode === true && outward === null) {
      throw refuse('body.postcode', publicVoteMessages.postcode);
    }
    const key = emailKey(body.email);
    const { over } = await limit('vote_address', `${vote.voteId}\0${key}`);
    if (over !== null) return { asked: true };

    const fresh = newLinkKey();
    const joined = await deps.votes.join(vote, {
      email: body.email,
      emailKey: key,
      outwardCode: outward,
      keyHash: fresh.hash,
      requestId: context.requestId,
    });
    if (joined.code === 'closed') throw deps.refuse(409, publicVoteMessages.closed);
    if (joined.code === 'not_found' || joined.vote === null) throw deps.notFound();
    if (joined.code !== 'wait') {
      const email =
        joined.code === 'ok'
          ? linkEmail(joined.vote, votePage(deps.portalOrigin, vote.slug, vote.voteId), fresh.key, {
              why: 'asked',
              now: new Date(),
            })
          : noLinkEmail(joined.vote, joined.code);
      void deps.sender
        .send({ to: body.email, ...email, requestId: context.requestId })
        .then((result) => {
          if (!result.sent) deps.notSent(result.code);
        });
    }
    return { asked: true };
  }

  async function cast({
    context,
    input: { params, body },
    client,
  }: PublicVoteArgs<Params & { body: Body<typeof castBallot> }>): Promise<{ cast: true }> {
    await slowDownOver('vote_ballot', client);
    const hash = hashOf(body.key);
    if (hash === null) throw refuse('body.key', publicVoteMessages.unknown);
    const code = await deps.votes.cast(canonical(params), {
      keyHash: hash,
      choices: body.choices,
      requestId: context.requestId,
    });
    switch (code) {
      case 'ok':
        return { cast: true };
      case 'not_found':
        throw deps.notFound();
      case 'unknown':
        throw refuse('body.key', publicVoteMessages.unknown);
      case 'invalid':
        throw refuse('body.choices', publicVoteMessages.invalid);
      case 'voted':
        throw deps.refuse(409, publicVoteMessages.voted);
      case 'closed':
        throw deps.refuse(409, publicVoteMessages.closed);
      case 'not_open':
        throw deps.refuse(409, publicVoteMessages.notOpen);
    }
  }

  return { getPublicVote, checkVoter: checkVoterHandler, signUpToVote: signUp, castBallot: cast };
}
