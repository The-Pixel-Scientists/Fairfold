// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What money owed back needs from the rest of the server (ADR 0073): the
// grant it came from, who of the payer may be written to, and the job that
// sends a reminder. A repayment is recorded through the grant tool's own
// server, in the request's one transaction. An email goes through the
// platform's checked sender (ADR 0033) as a message about a matter in hand:
// it needs no consent, a hard suppression still stops it, and the address
// is read at the moment of sending.

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { currencyOf, LANGUAGE } from '@pixel-scientists/domain/platform';
import { sendOwedEmail, type GrantsOwed, type OwedPeople } from '@pixel-scientists/finance/server';
import { grantsOwed } from '@pixel-scientists/grants/server';
import { currentContacts, mayContactEach, peopleByIds } from '@pixel-scientists/party/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { grantsPayments } from './grants-payments.ts';
import { switchedOn } from './switched-on.ts';
import { transactionalSender } from './transactional-email.ts';
import type { ModuleDependencies } from './types.ts';

/** One reminder (migration 0423): the chase's id and nothing else. */
export const owedEmailQueue = defineQueue(
  'finance.owed_email',
  'tenant',
  z.strictObject({ chaseId: idSchema }),
);

/** The most contacts of one payer a member chooses from. */
const MAX_PEOPLE = 200;

type GrantsCaller = Parameters<typeof grantsOwed.repaid>[2];

export const owedGrants: GrantsOwed = {
  async ofPayer(tx, payerPartyId) {
    if (!(await switchedOn(tx, 'grants'))) return [];
    const grants = await grantsOwed.ofPayer(tx, grantsPayments, payerPartyId);
    return grants.map((grant) => ({
      ...grant,
      currency: currencyOf(grant.currency),
      path: `/grants/${grant.id}`,
    }));
  },

  async one(tx, grantId) {
    if (!(await switchedOn(tx, 'grants'))) return null;
    const grant = await grantsOwed.one(tx, grantsPayments, grantId);
    return grant === null
      ? null
      : { ...grant, currency: currencyOf(grant.currency), path: `/grants/${grant.id}` };
  },

  async named(tx, ids) {
    const grants = await grantsOwed.named(tx, ids);
    return new Map([...grants].map(([id, grant]) => [id, { ...grant, path: `/grants/${id}` }]));
  },

  // The context is the request's own, whose audit takes any module's
  // actions; each module sees it narrowed to its own.
  repaid: (tx, context, repayment) =>
    grantsOwed.repaid(tx, grantsPayments, context as unknown as GrantsCaller, repayment),

  unpaid: (tx, context, repaymentId) =>
    grantsOwed.unpaid(tx, context as unknown as GrantsCaller, repaymentId),
};

export function owedPeople(jobs: ModuleDependencies['jobs']): OwedPeople {
  return {
    async of(tx, payerPartyId) {
      const contacts = await currentContacts(tx, [payerPartyId], MAX_PEOPLE);
      // A payer that is a person is written to directly.
      const people = await peopleByIds(tx, [payerPartyId, ...contacts]);
      const current = [...people].filter(([, person]) => person.current);
      const allowed = await mayContactEach(tx, {
        personIds: current.map(([id]) => id),
        channel: 'email',
        message: { kind: 'transactional' },
      });
      return current
        .map(([id, { name }]) => ({
          id,
          name: name ?? '',
          canEmail: allowed.get(id)?.allowed === true,
        }))
        .toSorted((a, b) => a.name.localeCompare(b.name, LANGUAGE));
    },
    async queue(tx, context, chaseId) {
      await sendJob(
        tx,
        owedEmailQueue,
        { chaseId },
        { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
        { singletonOn: ['chaseId'] },
      );
    },
  };
}

/** The organisation's name, as its settings hold it. */
export async function organisationName(tx: TenantTransaction): Promise<string> {
  const { name } = await tx
    .$extendTables<{ 'app.tenant': { id: string; name: string } }>()
    .selectFrom('app.tenant')
    .select('name')
    .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
    .executeTakeFirstOrThrow();
  return name;
}

export function owedEmailJob(deps: ModuleDependencies): ModuleJob {
  const send = transactionalSender(deps, 'A reminder about money owed was not sent');
  return {
    queue: owedEmailQueue,
    handler: async (trx, job) => {
      const payload = owedEmailQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await sendOwedEmail(
        trx,
        {
          send,
          audit: (event) =>
            recordAudit(
              trx,
              { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
              event,
            ),
        },
        payload.data.chaseId,
        job.context.requestId,
      );
      if (outcome === 'missing') throw new JobError('not_found');
    },
  };
}
