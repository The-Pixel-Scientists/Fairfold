// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The daily load of open grants data (ADR 0086). Migration 0439 registers
// the platform queue; the schedule in ../schedules.ts sends it one job each
// morning. The job itself is the atlas module's: this file gives it the
// worker's connection, a client pinned to each source's host and the hash.
// A source that fails is marked on its own row, so the job does not fail
// with it: trying a file of this size again straight away would help nobody.
// A deployment with no TPS_OPEN_GRANTS_SOURCES withdraws any it once had, but
// for a demo, whose seed loads made-up grants that no address serves: those
// are marked as checked and left alone.

import { createHash } from 'node:crypto';

import {
  keepOpenGrants,
  openGrantsRefresh,
  type RefreshDependencies,
} from '@pixel-scientists/atlas/server';
import { isDemoDatabase } from '@pixel-scientists/db';
import { defineHandler, defineQueue, type JobHandler } from '@pixel-scientists/db/jobs';
import { z } from 'zod';

export const openGrantsQueue = defineQueue(
  'atlas.open_grants_refresh',
  'platform',
  z.strictObject({}),
);

export type OpenGrantsDependencies = Pick<RefreshDependencies, 'sources' | 'fetcherFor'>;

export const openGrantsHandler = (deps: OpenGrantsDependencies): JobHandler<unknown> => {
  const refresh = openGrantsRefresh({ ...deps, hash: () => createHash('sha256') });
  return defineHandler<unknown, (typeof openGrantsQueue)['data'], 'platform'>(
    openGrantsQueue,
    async (db) => {
      if (deps.sources.length === 0 && (await isDemoDatabase(db))) {
        await db.transaction().execute(keepOpenGrants);
        return;
      }
      await refresh((work) => db.transaction().execute(work));
    },
  );
};
