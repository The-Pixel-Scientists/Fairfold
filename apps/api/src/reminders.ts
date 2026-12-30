// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The reminder queues and their jobs (ADR 0009, ADR 0020). The hourly
// platform fan-out sends each tenant one scan, holding a slot id and nothing
// else. The scan writes an outbox row for each reminder due and sends the
// send job for it in the same transaction, holding the row's id and nothing
// else. Both run as app_worker in the payload's tenant. A reminder only
// reminds (rule 9): no job here changes an application or an assignment. The
// scan also finds the referees to remind, one job each, and deletes the voters
// of votes past their time to keep them.

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  databaseNow,
  forgetVoters,
  refereesToRemind,
  remindReferee,
  scanReminders,
  sendReminder,
  type RefereeReminderDependencies,
  type ReminderSendDependencies,
} from '@pixel-scientists/grants/server';
import { z } from 'zod';

import { recordAudit } from './audit/writer.ts';
import { jobActor } from './worker/job-actor.ts';
import type { ModuleJob } from './worker/registry.ts';

export const reminderScanQueue = defineQueue(
  'grants.reminder_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const reminderSendQueue = defineQueue(
  'grants.reminder_send',
  'tenant',
  z.strictObject({ reminderEmailId: idSchema }),
);

/** One referee who has not answered, a week before their link stops (ADR 0117). */
export const refereeReminderQueue = defineQueue(
  'grants.referee_reminder',
  'tenant',
  z.strictObject({ referenceId: idSchema }),
);

/** The worker's scan: a repeat for one slot, or a job delivered twice, writes and sends nothing new. */
export function reminderScanJob(): ModuleJob {
  return {
    queue: reminderScanQueue,
    handler: async (trx, job) => {
      if (!reminderScanQueue.data.safeParse(job.data).success) {
        throw new JobError('invalid_payload');
      }
      await scanReminders(trx, await databaseNow(trx), async (tx, reminderEmailId) => {
        await sendJob(tx, reminderSendQueue, { reminderEmailId }, job.context, {
          singletonOn: ['reminderEmailId'],
        });
      });
      for (const referenceId of await refereesToRemind(trx)) {
        await sendJob(trx, refereeReminderQueue, { referenceId }, job.context, {
          singletonOn: ['referenceId'],
        });
      }
      // The same hourly pass deletes the registers of votes whose time is up (ADR 0068).
      for (const voteId of await forgetVoters(trx)) {
        await recordAudit(trx, jobActor(job), {
          action: 'grants.vote.voters_deleted',
          entityId: voteId,
        });
      }
    },
  };
}

/** The worker's send: a mail server that cannot be reached fails the job, so it is tried again. */
export function reminderSendJob(deps: ReminderSendDependencies): ModuleJob {
  const send = sendReminder(deps);
  return {
    queue: reminderSendQueue,
    handler: async (trx, job) => {
      const payload = reminderSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await send(trx, {
        reminderEmailId: payload.data.reminderEmailId,
        requestId: job.context.requestId,
        now: await databaseNow(trx),
      });
      if (outcome === 'missing') throw new JobError('not_found');
      if (outcome === 'retry') throw new JobError('internal');
    },
  };
}

/** One referee's reminder: a mail server that cannot be reached fails the job, so it is tried again. */
export function refereeReminderJob(deps: RefereeReminderDependencies): ModuleJob {
  return {
    queue: refereeReminderQueue,
    handler: async (trx, job) => {
      const payload = refereeReminderQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await remindReferee(
        deps,
        trx,
        { ...payload.data, requestId: job.context.requestId },
        async (event) => {
          await recordAudit(trx, jobActor(job), event);
        },
      );
      if (outcome === 'retry') throw new JobError('internal');
    },
  };
}
