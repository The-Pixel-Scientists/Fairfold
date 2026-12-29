// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The warehouse feed queues (migration 0294, ADR 0061). Every five minutes
// platform.warehouse_fan_out sends each tenant a platform.warehouse_scan,
// which gives every due feed a waiting run, and every due source of figures a
// waiting read, and queues them. Each platform.warehouse_feed job runs one
// run, and each platform.warehouse_read job (migration 0580, ADR 0130) one
// read, scheduled or asked for in the console, in its own transaction.
// Payloads carry ids only.

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import type { ModuleJob } from '../../../worker/registry.ts';
import { recordAudit } from '../../../audit/writer.ts';
import { jobActor } from '../../../worker/job-actor.ts';
import { readSource, scheduleReads, type FigureHolders } from '../sources/read.ts';
import { runFeed, scheduleRuns, type FeedRunDependencies } from './run.ts';

export const warehouseScanQueue = defineQueue(
  'platform.warehouse_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const warehouseFeedQueue = defineQueue(
  'platform.warehouse_feed',
  'tenant',
  z.strictObject({ run: idSchema }),
);

/** Reads a source's table back from the funder's warehouse (ADR 0130). */
export const warehouseReadQueue = defineQueue(
  'platform.warehouse_read',
  'tenant',
  z.strictObject({ read: idSchema }),
);

export function warehouseFeedJobs(
  deps: FeedRunDependencies & { readonly holders: FigureHolders },
): readonly ModuleJob[] {
  const now = deps.now ?? (() => new Date());
  return [
    {
      queue: warehouseScanQueue,
      handler: async (trx, job) => {
        if (!warehouseScanQueue.data.safeParse(job.data).success) {
          throw new JobError('invalid_payload');
        }
        for (const run of await scheduleRuns(trx, deps.contributions, now())) {
          await sendJob(trx, warehouseFeedQueue, { run }, job.context, { singletonOn: ['run'] });
        }
        for (const read of await scheduleReads(trx, now())) {
          await sendJob(trx, warehouseReadQueue, { read }, job.context, { singletonOn: ['read'] });
        }
      },
    },
    {
      queue: warehouseFeedQueue,
      handler: async (trx, job) => {
        const payload = warehouseFeedQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        if ((await runFeed(trx, deps, payload.data.run)) === 'missing') {
          throw new JobError('not_found');
        }
      },
    },
    {
      queue: warehouseReadQueue,
      handler: async (trx, job) => {
        const payload = warehouseReadQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        const outcome = await readSource(trx, deps, payload.data.read, (event) =>
          recordAudit(trx, jobActor(job), event),
        );
        if (outcome === 'missing') throw new JobError('not_found');
      },
    },
  ];
}
