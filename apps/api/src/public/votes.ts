// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The voting page's routes, with what they read from the platform (ADR 0068):
// the database's three approved functions, the request limits' counters and
// the mail sender. No tenant is set on the connection. The counters live in
// `app.request_limit`'s `public` bucket under an HMAC, so the table holds no
// address, vote or email in clear.

import { createHmac, randomBytes } from 'node:crypto';

import { setLocalLockTimeout } from '@pixel-scientists/db';
import { formatCountryOf } from '@pixel-scientists/domain/platform';
import { publicVoteRoutes } from '@pixel-scientists/grants/contracts';
import {
  publicVoteHandlers,
  type CastCode,
  type JoinCode,
  type PublicVoteDependencies,
} from '@pixel-scientists/grants/server';

import type { Secret } from '../config.ts';
import type { ModuleDependencies } from '../modules/types.ts';
import { ApiError } from '../problems.ts';
import { route, type Route } from '../routes/register.ts';

interface JoinRow {
  code: JoinCode;
  funder: string | null;
  title: string | null;
  opens_at: Date | null;
  closes_at: Date | null;
  timezone: string | null;
  formats: string | null;
}

export function votePublicRoutes(
  { database, mail, log, platform }: ModuleDependencies,
  limitKey: Secret | undefined,
): Route[] {
  const secret = limitKey === undefined ? randomBytes(32) : Buffer.from(limitKey.reveal(), 'utf8');

  const votes: PublicVoteDependencies['votes'] = {
    async read({ slug, voteId }, keyHash) {
      const row = await database.pool
        .selectFrom((eb) =>
          eb
            .fn<{ code: string; page: { voter: string | null } | null }>('grants.public_vote', [
              eb.val(slug),
              eb.cast(eb.val(voteId), 'uuid'),
              eb.cast(eb.val(keyHash), 'bytea'),
            ])
            .as('found'),
        )
        .selectAll()
        .executeTakeFirst();
      return row?.code === 'ok' ? row.page : null;
    },

    async join({ slug, voteId }, voter) {
      const row = await database.pool
        .selectFrom((eb) =>
          eb
            .fn<JoinRow>('grants.join_vote', [
              eb.val(slug),
              eb.cast(eb.val(voteId), 'uuid'),
              eb.val(voter.email),
              eb.val(voter.emailKey),
              eb.cast(eb.val(voter.outwardCode), 'text'),
              eb.cast(eb.val(voter.keyHash), 'bytea'),
              eb.cast(eb.val(voter.requestId), 'uuid'),
            ])
            .as('joined'),
        )
        .selectAll()
        .executeTakeFirstOrThrow();
      const { funder, title, opens_at, closes_at, timezone, formats } = row;
      return {
        code: row.code,
        vote:
          funder === null ||
          title === null ||
          opens_at === null ||
          closes_at === null ||
          timezone === null
            ? null
            : {
                funder,
                title,
                opensAt: opens_at,
                closesAt: closes_at,
                timeZone: timezone,
                formats: formatCountryOf(formats),
              },
      };
    },

    cast: ({ slug, voteId }, ballot) =>
      database.pool.transaction().execute(async (trx) => {
        await setLocalLockTimeout(trx, '5s');
        const { code } = await trx
          .selectNoFrom((eb) =>
            eb
              .fn<CastCode>('grants.cast_vote', [
                eb.val(slug),
                eb.cast(eb.val(voteId), 'uuid'),
                eb.cast(eb.val(ballot.keyHash), 'bytea'),
                eb.val([...ballot.choices]),
                eb.cast(eb.val(ballot.requestId), 'uuid'),
              ])
              .as('code'),
          )
          .executeTakeFirstOrThrow();
        return code;
      }),
  };

  const handlers = publicVoteHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    votes,
    count: (limit, subject, windowSeconds) =>
      database.requestLimits.count(
        'public',
        createHmac('sha256', secret).update(`votes.limit.${limit}\0`).update(subject).digest(),
        windowSeconds,
      ),
    slowDown: (retryAfterSeconds) =>
      new ApiError(429, undefined, {
        reason: 'public_vote_limit',
        headers: { 'Retry-After': String(retryAfterSeconds) },
      }),
    notSent: (code) => {
      log?.warn({ code }, 'A voting link was not emailed');
    },
    ...mail,
  });
  return [
    route(publicVoteRoutes.getPublicVote, handlers.getPublicVote),
    route(publicVoteRoutes.checkVoter, handlers.checkVoter),
    route(publicVoteRoutes.signUpToVote, handlers.signUpToVote),
    route(publicVoteRoutes.castBallot, handlers.castBallot),
  ];
}
