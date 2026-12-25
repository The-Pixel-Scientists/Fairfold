// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The emails to a group's members about something to decide between
// meetings (ADR 0091): the request queues one job for each member, and the
// worker reads the proposal and the address again as it sends each
// (ADR 0009, ADR 0033).

import { defineQueue, JobError, sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  sendProposalEmail,
  type GovernanceDependencies,
  type ProposalEmailKind,
} from '@pixel-scientists/governance/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import { switchedOn } from './switched-on.ts';
import { transactionalSender } from './transactional-email.ts';
import type { ModuleFactory } from './types.ts';

const kinds = ['opened', 'reminder'] as const satisfies readonly ProposalEmailKind[];

/** One email to one member (migration 0471): whose it is and why, and nothing else. */
export const proposalEmailQueue = defineQueue(
  'governance.proposal_email',
  'tenant',
  z.strictObject({ proposalId: idSchema, personId: idSchema, kind: z.enum(kinds) }),
);

export const emailAboutProposal =
  (jobs: JobSender): GovernanceDependencies['emailAboutProposal'] =>
  async (tx, context, proposalId, personIds, kind) => {
    for (const personId of personIds) {
      await sendJob(
        tx,
        proposalEmailQueue,
        { proposalId, personId, kind },
        { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
        { singletonOn: ['proposalId', 'personId', 'kind'] },
      );
    }
  };

const tenant = (tx: TenantTransaction) =>
  tx
    .$extendTables<{ 'app.tenant': { slug: string; name: string } }>()
    .selectFrom('app.tenant')
    .select(['slug', 'name'])
    .executeTakeFirstOrThrow();

/** Governance's one job; its routes are composed in ../modules.ts. */
export const governanceJobs: ModuleFactory = (deps) => {
  const send = transactionalSender(deps, 'An email about a decision was not sent');
  return {
    jobs: [
      {
        queue: proposalEmailQueue,
        handler: async (trx, job) => {
          const payload = proposalEmailQueue.data.safeParse(job.data);
          if (!payload.success) throw new JobError('invalid_payload');
          if (!(await switchedOn(trx, 'governance'))) return;
          const outcome = await sendProposalEmail(
            trx,
            {
              send,
              organisation: async (tx) => {
                const { slug, name } = await tenant(tx);
                return {
                  name,
                  address: (path) => `${deps.mail.portalOrigin}/${encodeURIComponent(slug)}${path}`,
                };
              },
              audit: (event) =>
                recordAudit(
                  trx,
                  { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
                  event,
                ),
            },
            payload.data,
            job.context.requestId,
          );
          if (outcome === 'missing') throw new JobError('not_found');
        },
      },
    ],
  };
};
