// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The emails to a group's members about something to decide between
// meetings, and to staff and members about comments (ADR 0091): the request
// queues one job for each reader, and the worker reads the record and the
// address again as it sends each (ADR 0009, ADR 0033).

import { defineQueue, JobError, sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  sendCommentEmail,
  sendProposalEmail,
  type GovernanceDependencies,
  type ProposalEmailDependencies,
  type ProposalEmailKind,
} from '@pixel-scientists/governance/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import { consoleLink, memberContact } from '../platform/members/contact.ts';
import { switchedOn } from './switched-on.ts';
import { transactionalSender } from './transactional-email.ts';
import type { ModuleJob } from '../worker/registry.ts';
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

/** One email to one reader about comments (migration 0481): on what and to whom, and nothing else. */
export const commentEmailQueue = defineQueue(
  'governance.comment_email',
  'tenant',
  z.strictObject({
    about: z.enum(['meeting', 'proposal']),
    recordId: idSchema,
    to: z.enum(['staff', 'trustee']),
    id: idSchema,
  }),
);

/** Several comments in a row make one email, and a quick answer makes none. */
const SETTLE_MS = 10 * 60_000;

export const emailAboutComment =
  (jobs: JobSender): GovernanceDependencies['emailAboutComment'] =>
  async (tx, context, { about, recordId }, readers) => {
    for (const { to, id } of readers) {
      await sendJob(
        tx,
        commentEmailQueue,
        { about, recordId, to, id },
        { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
        {
          singletonOn: ['about', 'recordId', 'to', 'id'],
          startAfter: new Date(Date.now() + SETTLE_MS),
        },
      );
    }
  };

/** Codes of a sender that may answer differently in a minute. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

const tenant = (tx: TenantTransaction) =>
  tx
    .$extendTables<{ 'app.tenant': { slug: string; name: string } }>()
    .selectFrom('app.tenant')
    .select(['slug', 'name'])
    .executeTakeFirstOrThrow();

/** Governance's jobs; its routes are composed in ../modules.ts. */
export const governanceJobs: ModuleFactory = (deps) => {
  const toMember = transactionalSender(deps, 'An email about a decision or a comment was not sent');
  const organisation = async (tx: TenantTransaction) => {
    const { slug, name } = await tenant(tx);
    return {
      name,
      address: (path: string) => `${deps.mail.portalOrigin}/${encodeURIComponent(slug)}${path}`,
    };
  };
  const auditFor =
    (trx: TenantTransaction, job: Parameters<ModuleJob['handler']>[1]) =>
    (event: Parameters<ProposalEmailDependencies['audit']>[0]) =>
      recordAudit(
        trx,
        { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
        event,
      );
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
            { send: toMember, organisation, audit: auditFor(trx, job) },
            payload.data,
            job.context.requestId,
          );
          if (outcome === 'missing') throw new JobError('not_found');
        },
      },
      {
        queue: commentEmailQueue,
        handler: async (trx, job) => {
          const payload = commentEmailQueue.data.safeParse(job.data);
          if (!payload.success) throw new JobError('invalid_payload');
          if (!(await switchedOn(trx, 'governance'))) return;
          const { requestId } = job.context;
          const outcome = await sendCommentEmail(
            trx,
            {
              send: toMember,
              organisation,
              audit: auditFor(trx, job),
              consoleLink: (tx, path) => consoleLink(tx, deps.mail.consoleAddress ?? null, path),
              sendToStaff: async (tx, membershipId, email) => {
                const contact = await memberContact(tx, membershipId, 'governance.meetings.manage');
                if (contact === null || contact.email === '') return;
                const sent = await deps.mail.sender.send({
                  to: contact.email,
                  ...email,
                  requestId,
                });
                if (!sent.sent && TRANSIENT.has(sent.code)) throw new JobError('internal');
              },
            },
            payload.data,
            requestId,
          );
          if (outcome === 'missing') throw new JobError('not_found');
        },
      },
    ],
  };
};
