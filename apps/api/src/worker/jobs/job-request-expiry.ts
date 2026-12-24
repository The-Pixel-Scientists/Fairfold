// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tenant job request expiry (ADR 0009, "Outputs are kept 7 days"): the
// hourly fan-out sends each tenant one job, which expires that tenant's ready
// requests past their expiry, as app_worker in the tenant's own transaction.
// Each request is expired in its own savepoint through app.expire_job_request(),
// which marks it expired and deletes its output's row, and the event is written
// in the same savepoint, so a request is never expired without its event. A
// request that fails is left for the next run and the rest go on. The objects
// are removed last, just before the commit; one that is not removed is an
// object no row points at, which the file sweep removes after an hour. The
// payload is a slot, and a failure is logged as a code only. An event holds
// the request's id and its new status, with the party a subject access
// request named while the tenant still holds that party: never a file name,
// a key or content.

import { attempt, type Transaction } from '@pixel-scientists/db';
import { defineHandler, defineQueue, type JobHandler } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import type { AuditAction } from '@pixel-scientists/domain/platform';
import { subjectAccessRequestSchema } from '@pixel-scientists/domain/platform/subject-access';
import { z } from 'zod';

import { expireJobRequest } from '../../../../../packages/db/src/job-request.ts';
import { recordAudit, type AuditEvent, type JobActor } from '../../audit/writer.ts';
import type { SweepStorage } from '../../platform/files/index.ts';
import { jobActor } from '../job-actor.ts';
import type { RunLogger } from '../job-logger.ts';

/** The most requests one batch reads, and the most batches one run takes; the rest wait for the next run. */
export const BATCH_SIZE = 100;
export const MAX_BATCHES = 20;

/** Migration 0029's tenant queue for the expiry. */
export const jobRequestExpiryQueue = defineQueue(
  'platform.job_request_expiry',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

// The domain lists no action for an expired request yet, so the retention
// action stands in, with the request as its entity.
const EXPIRED: AuditAction = 'platform.retention.applied';

type Tables = {
  'app.job_request': {
    id: string;
    kind: string;
    status: string;
    filters: unknown;
    expires_at: Date;
  };
  'party.party': { id: string };
};

interface Due {
  readonly id: string;
  readonly kind: string;
  readonly filters: unknown;
}

/** What the expiry does to the tenant's transaction, so the sweep's own logic is plain. */
export interface ExpiryPorts {
  /** Ready requests past their expiry, oldest first, leaving out the ids in `skip`. */
  readonly due: (skip: readonly string[]) => Promise<readonly Due[]>;
  /** app.expire_job_request(): the output's storage key if its row went. */
  readonly expire: (id: string) => Promise<string | null>;
  /** The party's id if the tenant still holds that party. */
  readonly heldParty: (id: string) => Promise<string | undefined>;
  readonly record: (event: AuditEvent) => Promise<void>;
  /** Run `work` in a savepoint; false, with its changes undone and the error given to `dropped`, if it threw. */
  readonly attempt: (
    work: () => Promise<void>,
    dropped: (error: unknown) => void,
  ) => Promise<boolean>;
}

/** Expire the tenant's due requests, remove their outputs, and return how many expired. */
export async function expireDueRequests(
  ports: ExpiryPorts,
  { removal }: Pick<SweepStorage, 'removal'>,
  log: RunLogger,
  jobId: string,
): Promise<number> {
  const failure = { queue: jobRequestExpiryQueue.name, jobId, code: 'internal' };
  const keys: string[] = [];
  const left: string[] = [];
  let expired = 0;

  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const due = await ports.due(left);
    if (due.length === 0) break;
    for (const request of due) {
      const removed: { key: string | null } = { key: null };
      const done = await ports.attempt(
        async () => {
          removed.key = await ports.expire(request.id);
          const named =
            request.kind === 'subject_access'
              ? subjectAccessRequestSchema.safeParse(request.filters)
              : undefined;
          const held = named?.success ? await ports.heldParty(named.data.partyId) : undefined;
          await ports.record({
            action: EXPIRED,
            entityId: request.id,
            ...(held === undefined ? {} : { subjectPartyId: held }),
            changes: { 'app.job_request.status': { after: 'expired' } },
          });
        },
        (error) => {
          log.error({ ...failure, err: error }, 'A job request was not expired.');
        },
      );
      if (!done) {
        left.push(request.id);
        continue;
      }
      expired++;
      if (removed.key !== null) keys.push(removed.key);
    }
  }

  for (const key of keys) {
    try {
      await removal.delete(key);
    } catch (error) {
      log.error({ ...failure, err: error }, 'An expired output was not removed.');
    }
  }
  if (expired > 0) {
    log.info(
      {
        queue: failure.queue,
        jobId,
        policy: 'job_request',
        table: 'app.job_request',
        deleted: keys.length,
      },
      'Job requests expired.',
    );
  }
  return expired;
}

function tenantPorts(trx: Transaction<unknown>, actor: JobActor): ExpiryPorts {
  const db = trx.$extendTables<Tables>();
  return {
    due: (skip) =>
      db
        .selectFrom('app.job_request')
        .select(['id', 'kind', 'filters'])
        .where('status', '=', 'ready')
        .where((eb) => eb('expires_at', '<', eb.fn<Date>('pg_catalog.now', [])))
        .$if(skip.length > 0, (query) => query.where('id', 'not in', skip))
        .orderBy('expires_at')
        .limit(BATCH_SIZE)
        .execute(),
    expire: (id) => expireJobRequest(trx, id),
    heldParty: async (id) =>
      (await db.selectFrom('party.party').select('id').where('id', '=', id).executeTakeFirst())?.id,
    record: (event) => recordAudit(trx, actor, event),
    attempt: (work, dropped) => attempt(trx, work, dropped),
  };
}

export const jobRequestExpiryHandler = (
  deps: Pick<SweepStorage, 'removal'>,
  log: RunLogger,
): JobHandler<unknown> =>
  defineHandler<unknown, (typeof jobRequestExpiryQueue)['data'], 'tenant'>(
    jobRequestExpiryQueue,
    async (trx, job) => {
      const actor = jobActor(job);
      await expireDueRequests(tenantPorts(trx, actor), deps, log, actor.jobId);
    },
  );
