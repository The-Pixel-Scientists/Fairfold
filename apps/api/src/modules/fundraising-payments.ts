// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's reading of the payment services a charity connected
// (ADR 0103): every night, and whenever somebody asks. Each request goes out
// through the outbound dispatcher (ADR 0010), and only ever reads.

import { allowLongWaits } from '@pixel-scientists/db';
import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  forgetPayers,
  openService,
  readService,
  sourcesToRead,
} from '@pixel-scientists/fundraising/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import { openCredential } from '../platform/credentials.ts';
import type { ModuleJob } from '../worker/registry.ts';
import {
  fundraisingDependencies,
  letterEmailQueue,
  paymentKeyPlace,
  paymentKeys,
  paymentReadQueue,
} from './fundraising-parts.ts';
import { switchedOn } from './switched-on.ts';
import type { ModuleDependencies } from './types.ts';

/** One tenant's nightly look at its payment services. `slot` is the fan-out job's id. */
export const paymentScanQueue = defineQueue(
  'fundraising.payment_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

/** A week of a busy service's answers can take minutes, with no word to the database in between. */
const LONGEST_SILENCE_MS = 300_000;

export function paymentJobs(deps: ModuleDependencies): readonly ModuleJob[] {
  const keys = paymentKeys(deps);
  const open = openService((...args) => deps.outbound.fetch(...args));
  const fundraising = fundraisingDependencies(deps);
  return [
    {
      queue: paymentScanQueue,
      handler: async (trx, job) => {
        if (!paymentScanQueue.data.safeParse(job.data).success) {
          throw new JobError('invalid_payload');
        }
        await forgetPayers(trx, new Date());
        if (!(await switchedOn(trx, 'fundraising'))) return;
        for (const sourceId of await sourcesToRead(trx)) {
          await sendJob(trx, paymentReadQueue, { sourceId, tries: 0 }, job.context);
        }
      },
    },
    {
      queue: paymentReadQueue,
      handler: async (trx, job) => {
        const payload = paymentReadQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        await allowLongWaits(trx, LONGEST_SILENCE_MS);
        const next = await readService(
          trx,
          {
            fundraising,
            open,
            unseal:
              keys === undefined
                ? undefined
                : (place, sealed, keyVersion) =>
                    openCredential(keys, paymentKeyPlace(place), sealed, keyVersion),
            audit: (event) =>
              recordAudit(
                trx,
                { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
                event,
              ),
            queueLetter: async (letterId) => {
              await sendJob(trx, letterEmailQueue, { letterId }, job.context, {
                singletonOn: ['letterId'],
              });
            },
            now: () => new Date(),
          },
          payload.data,
        );
        if (next === 'missing') throw new JobError('not_found');
        for (const { work, waitSeconds } of next) {
          await sendJob(
            trx,
            paymentReadQueue,
            work,
            job.context,
            waitSeconds === 0 ? {} : { startAfter: new Date(Date.now() + waitSeconds * 1000) },
          );
        }
      },
    },
  ];
}
