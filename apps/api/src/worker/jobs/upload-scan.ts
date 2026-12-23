// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The scan of one file sent in parts (ADR 0065, migration 0440), queued by
// the request that said the last part was sent. The payload is the file's id
// alone. A scan that fails runs again, and one that keeps failing leaves the
// file pending, for the daily file sweep to give up on.

import { defineHandler, type JobHandler } from '@pixel-scientists/db/jobs';

import {
  scanUpload,
  uploadScanQueue,
  type UploadScanDependencies,
} from '../../platform/files/index.ts';
import { jobActor } from '../job-actor.ts';

export const uploadScanHandler = (deps: UploadScanDependencies): JobHandler<unknown> =>
  defineHandler<unknown, (typeof uploadScanQueue)['data'], 'tenant'>(
    uploadScanQueue,
    async (trx, job) => {
      const { id: tenant } = await trx
        .selectNoFrom((eb) => eb.fn<string>('app.current_tenant_id', []).as('id'))
        .executeTakeFirstOrThrow();
      await scanUpload(trx, deps, tenant, job.data.fileId, jobActor(job));
    },
  );
