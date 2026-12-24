// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The logger the job wrapper gets. It keeps queue name, job id, request id,
// error code, payload paths and the error, of which the logger writes what
// serializeError() keeps: its class, its SQLSTATE and the words of an error
// we wrote, such as the status the file store answered. No message from
// Postgres or a library reaches a log. It counts each failure by queue and code.

import type { JobLogger } from '@pixel-scientists/db/jobs';

import { recordJobFailure } from '../telemetry/index.ts';

interface Log {
  error(fields: Record<string, unknown>, message: string): void;
  info(fields: Record<string, unknown>, message: string): void;
}

/** The job logger, with a line for a run that did work: names and counts only. */
export interface RunLogger extends JobLogger {
  info(fields: Record<string, unknown>, message: string): void;
}

export function jobLogger(log: Log): RunLogger {
  return {
    error({ err, queue, jobId, requestId, code, paths }, message) {
      if (typeof queue === 'string' && typeof code === 'string') recordJobFailure({ queue, code });
      log.error({ queue, jobId, requestId, code, paths, err }, message);
    },
    info({ queue, jobId, policy, table, deleted, anonymised }, message) {
      log.info({ queue, jobId, policy, table, deleted, anonymised }, message);
    },
  };
}
