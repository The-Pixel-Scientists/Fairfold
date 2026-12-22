// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emailing a vote's voters (ADR 0009, ADR 0068). Asking queues one job in the
// request's transaction, holding the vote's id. The worker finds who the ask
// is for and sends a job for each, holding the voter's id, so one address
// that fails holds nobody else up. A voter's key is made as their email is
// sent, so no job ever holds one.

import { defineQueue, JobError, sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  sendVoterLink,
  votersToEmail,
  type VoteDependencies,
  type VoteEmailDependencies,
} from '@pixel-scientists/grants/server';
import { z } from 'zod';

import type { ModuleJob } from './worker/registry.ts';

const to = z.enum(['waiting', 'not_voted']);

export const voteLinksQueue = defineQueue(
  'grants.vote_links',
  'tenant',
  z.strictObject({ voteId: idSchema, to }),
);

export const voteLinkQueue = defineQueue(
  'grants.vote_link',
  'tenant',
  z.strictObject({ voterId: idSchema, to }),
);

export function queueVoteLinks(sender: JobSender): VoteDependencies['queueVoteLinks'] {
  return async (tx, ask, by) => {
    await sendJob(
      tx,
      voteLinksQueue,
      ask,
      { sender, requestId: by.requestId, causingUserId: by.membershipId },
      { singletonOn: ['voteId', 'to'] },
    );
  };
}

export function voteLinksJob(): ModuleJob {
  return {
    queue: voteLinksQueue,
    handler: async (trx, job) => {
      const ask = voteLinksQueue.data.safeParse(job.data);
      if (!ask.success) throw new JobError('invalid_payload');
      for (const voterId of await votersToEmail(trx, ask.data)) {
        await sendJob(trx, voteLinkQueue, { voterId, to: ask.data.to }, job.context, {
          singletonOn: ['voterId'],
        });
      }
    },
  };
}

/** One voter's email: a mail server that cannot be reached fails the job, so it is tried again. */
export function voteLinkJob(deps: VoteEmailDependencies): ModuleJob {
  return {
    queue: voteLinkQueue,
    handler: async (trx, job) => {
      const payload = voteLinkQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await sendVoterLink(deps, trx, {
        ...payload.data,
        requestId: job.context.requestId,
      });
      if (outcome === 'retry') throw new JobError('internal');
    },
  };
}
