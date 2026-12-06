// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The daily sanctions list download (ADR 0031). Migration 0053 registers the
// platform queue; the schedule in ../schedules.ts sends it one job each
// morning. The job itself is the assure module's: this file gives it the
// worker's connection, a transaction it opens only once the download is in
// hand, and the closed list of failure codes. A deployment with no
// TPS_SANCTIONS_LIST_URL runs the job and does nothing.

import { defineHandler, defineQueue, JobError, type JobHandler } from '@pixel-scientists/db/jobs';
import { sanctionsListRefresh, type ListFetcher } from '@pixel-scientists/assure/server';
import { z } from 'zod';

export const sanctionsListQueue = defineQueue(
  'assure.sanctions_list_refresh',
  'platform',
  z.strictObject({}),
);

export interface SanctionsListDependencies {
  /** The configured list address; with none the job does nothing. */
  readonly url: URL | undefined;
  /** The client pinned to the list's host. */
  readonly fetcher: ListFetcher;
}

export const sanctionsListHandler = (deps: SanctionsListDependencies): JobHandler<unknown> => {
  const refresh = sanctionsListRefresh({
    url: deps.url,
    fetcher: deps.fetcher,
    fail: (code) => new JobError(code),
  });
  return defineHandler<unknown, (typeof sanctionsListQueue)['data'], 'platform'>(
    sanctionsListQueue,
    (db, job) => refresh((work) => db.transaction().execute(work), { id: job.id, data: job.data }),
  );
};
