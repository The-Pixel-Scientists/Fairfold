// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a feed hands its destination (ADR 0061): the published tables, under
// their star-schema names, with only the versions to send in each table that
// keeps history and the calendar and rollups whole. A writer makes any table
// or column that is missing, never drops one, and writes in a way a repeat
// of the same batch leaves as it was: versions are matched on their
// surrogate key, and the calendar and rollups are replaced.

import type { FeedProblem } from '@pixel-scientists/domain/warehouse';

import type { PublishedTable } from '../publish.ts';

export interface FeedBatch {
  readonly tables: readonly PublishedTable[];
  /** Every table replaced whole: a first run, a new destination or a new model version. */
  readonly whole: boolean;
  readonly modelVersion: number;
  /** The last change number this batch holds, kept in the destination's feed table. */
  readonly sentThrough: string;
  readonly sentAt: Date;
}

export interface FeedWriter {
  write(batch: FeedBatch): Promise<void>;
}

/** A send that failed for a reason the funder can act on. */
export class FeedFailure extends Error {
  readonly problem: FeedProblem;
  /** The warehouse's own code for it, where there is one. Never its words, which may quote data. */
  reason?: string;

  constructor(problem: FeedProblem) {
    super(`The feed failed: ${problem}.`);
    this.name = 'FeedFailure';
    this.problem = problem;
  }
}

/** The name of the table in the destination that records what was sent. */
export const FEED_TABLE = 'fairfold_feed';

/** A name that is safe as an identifier. The model's names always are. */
export function safeName(name: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) {
    throw new Error('A warehouse name is not a safe identifier.');
  }
  return name;
}
