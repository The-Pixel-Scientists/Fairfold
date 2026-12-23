// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The daily download of the Scottish and Northern Irish charity registers
// (ADR 0031). Migration 0418 registers the platform queue; the schedule in
// ../schedules.ts sends it one job each morning. The job itself is the
// assure module's: this file gives it the worker's connection, a transaction
// it opens only once a file is in hand, and the closed list of failure
// codes. A deployment with neither address set runs the job and does nothing.

import {
  registerRefresh,
  type ListFetcher,
  type RegisterUrls,
} from '@pixel-scientists/assure/server';
import { defineHandler, defineQueue, JobError, type JobHandler } from '@pixel-scientists/db/jobs';
import { z } from 'zod';

export const registerQueue = defineQueue('assure.register_refresh', 'platform', z.strictObject({}));

export interface RegisterDownloads {
  readonly urls: RegisterUrls;
  /** The client pinned to an address's host. */
  readonly fetcherFor: (url: URL) => ListFetcher;
}

export const registerHandler = (deps: RegisterDownloads): JobHandler<unknown> => {
  const refresh = registerRefresh({ ...deps, fail: (code) => new JobError(code) });
  return defineHandler<unknown, (typeof registerQueue)['data'], 'platform'>(
    registerQueue,
    (db, job) => refresh((work) => db.transaction().execute(work), { id: job.id, data: job.data }),
  );
};
