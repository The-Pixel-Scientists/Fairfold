// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the funder's mailing service, composed (ADR 0131): the seal
// on its key, how an unsubscribe there is recorded here, and the worker's
// jobs. The key is sealed under TPS_CONNECT_SECRET, for this purpose alone.
// Every call to a service goes out through the outbound dispatcher (ADR
// 0010).
//
// A server links to a service only when it also has the marketing secrets.
// An unsubscribe is kept with a hash of the address, as one made from an
// email is (ADR 0033), so without them it could not be brought back.

import { createHash, randomUUID } from 'node:crypto';

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  openServices,
  serviceToSync,
  workOnService,
  type Audiences,
  type ServiceParts,
  type ServicePlace,
} from '@pixel-scientists/engage/server';
import { lastAgreed, mayContactEach, serviceContacts } from '@pixel-scientists/party/server';
import type { Transaction } from '@pixel-scientists/db';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import { addressHash, suppressionKeys, type SuppressionKeys } from '../email/suppression-hash.ts';
import { credentialKeys, openCredential, sealCredential } from '../platform/credentials.ts';
import { unsubscribeStoreOn } from '../public/unsubscribe/store.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { switchedOn } from './switched-on.ts';
import type { ModuleDependencies } from './types.ts';

/** One piece of work on one link (migration 0565). */
export const serviceWorkQueue = defineQueue(
  'engage.service_work',
  'tenant',
  z.strictObject({
    linkId: idSchema,
    task: z.enum(['refresh', 'sync', 'people']),
    tries: z.int().min(0).max(100),
    /** Where a long read of who left carries on. */
    reading: z
      .strictObject({
        since: z.iso.datetime(),
        started: z.iso.datetime(),
        page: z
          .strictObject({
            left: z.enum(['unsubscribed', 'bounced', 'archived']),
            skip: z.int().min(0).max(100_000_000),
          })
          .nullable(),
      })
      .optional(),
  }),
);

/** One tenant's hourly look at its mailing service. `slot` is the fan-out job's id. */
export const serviceScanQueue = defineQueue(
  'engage.service_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

const placeOf = ({ tenantId, linkId }: ServicePlace) => ({
  table: 'engage.service_link',
  rowId: linkId,
  tenantId,
});

type Settings = Pick<ModuleDependencies, 'settings'>;

const sealingKeys = ({ settings }: Settings) =>
  settings.connect === undefined
    ? undefined
    : credentialKeys(settings.connect.secret, 'tps-engage-service-link-credential');

export function hashingKeys({ settings }: Settings): SuppressionKeys | undefined {
  if (settings.marketing === undefined) return undefined;
  const { versions, current } = settings.marketing.suppression;
  return suppressionKeys(
    new Map([...versions].map(([version, secret]) => [version, secret.reveal()])),
    current,
  );
}

export function serviceParts(deps: ModuleDependencies): ServiceParts {
  const keys = sealingKeys(deps);
  return {
    demo: deps.demo,
    seal:
      keys === undefined || deps.settings.marketing === undefined
        ? undefined
        : (place, key) => sealCredential(keys, placeOf(place), key),
    newId: () => randomUUID(),
    async queue(tx, context, work) {
      await sendJob(
        tx,
        serviceWorkQueue,
        { ...work, tries: 0 },
        {
          sender: deps.jobs,
          requestId: context.requestId,
          causingUserId: context.membership.id,
        },
      );
    },
  };
}

/**
 * Records an unsubscribe at the service as one made here: consent withdrawn, and the address
 * suppressed where they still have one. Somebody erased a moment ago has neither left to record,
 * and Communications forgets them as soon as the erasure reaches it.
 */
async function recordUnsubscribe(
  tx: Transaction<unknown>,
  keys: SuppressionKeys | undefined,
  {
    personId,
    address,
    purpose,
  }: { personId: string; address: string | undefined; purpose: string },
  requestId: string,
): Promise<void> {
  // The secrets went after the link was made. Failing keeps the person to be dealt with later.
  if (keys === undefined) throw new JobError('precondition_failed');
  const { tenantId, erased } = await tx
    .selectNoFrom((eb) => {
      const tenant = eb.fn<string>('app.current_tenant_id', []);
      const person = eb.cast<string>(eb.val(personId), 'uuid');
      return [
        tenant.as('tenantId'),
        eb.fn<boolean>('party.is_erased', [tenant, person]).as('erased'),
      ];
    })
    .executeTakeFirstOrThrow();
  if (erased) return;
  const code = await unsubscribeStoreOn(tx).record(
    {
      tenantId,
      personId,
      purpose,
      channel: 'email',
      address: address === undefined ? null : addressHash(keys, tenantId, address),
    },
    requestId,
  );
  // Nothing was recorded, so the person is left to be dealt with again.
  if (code === 'refused') throw new JobError('precondition_failed');
}

export function serviceJobs(deps: ModuleDependencies, audiences: Audiences): readonly ModuleJob[] {
  const keys = sealingKeys(deps);
  const hashing = hashingKeys(deps);
  const open = openServices(
    (...args) => deps.outbound.fetch(...args),
    (words) => createHash('md5').update(words, 'utf8').digest('hex'),
  );
  return [
    {
      queue: serviceScanQueue,
      handler: async (trx, job) => {
        if (!serviceScanQueue.data.safeParse(job.data).success) {
          throw new JobError('invalid_payload');
        }
        const work = await serviceToSync(trx);
        if (work === undefined) return;
        await sendJob(trx, serviceWorkQueue, { ...work, tries: 0 }, job.context);
      },
    },
    {
      queue: serviceWorkQueue,
      handler: async (trx, job) => {
        const payload = serviceWorkQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        const next = await workOnService(
          trx,
          {
            open,
            unseal:
              keys === undefined
                ? undefined
                : (place, sealed, keyVersion) =>
                    openCredential(keys, placeOf(place), sealed, keyVersion),
            audiences,
            mayContactEach,
            details: serviceContacts,
            agreedAt: lastAgreed,
            unsubscribed: (tx, person) =>
              recordUnsubscribe(tx, hashing, person, job.context.requestId),
            sending: (tx) => switchedOn(tx, 'engage'),
            canRecord: hashing !== undefined,
            audit: (event) =>
              recordAudit(
                trx,
                { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
                event,
              ),
            now: () => new Date(),
          },
          payload.data,
        );
        if (next === 'missing') throw new JobError('not_found');
        for (const { work, waitSeconds } of next) {
          await sendJob(
            trx,
            serviceWorkQueue,
            work,
            job.context,
            waitSeconds === 0 ? {} : { startAfter: new Date(Date.now() + waitSeconds * 1000) },
          );
        }
      },
    },
  ];
}
