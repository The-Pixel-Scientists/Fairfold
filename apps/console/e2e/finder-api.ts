// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for Bid Manager's screens, with the made-up charity
// in src/finder/fixtures.ts.

import type { Page } from '@playwright/test';

import { AT, blankOverview, ids, reads, waitingBid } from '../src/finder/fixtures.ts';
import { consoleSession, stubApi } from './auth-api.ts';
import type { SentRequest } from './auth-api.ts';

export { ids };

export interface FinderOptions {
  /** Before anybody has set the tool up. */
  empty?: boolean;
  /** The bid waits for the reader to sign it off. */
  waiting?: boolean;
}

export function stubFinder(
  page: Page,
  { empty = false, waiting = false }: FinderOptions = {},
): Promise<SentRequest[]> {
  return stubApi(page, {
    'GET /auth/session': {
      status: 200,
      body: consoleSession({
        modules: ['grants', 'finder', 'atlas'],
        permissions: [
          'finder.bids.read',
          'finder.bids.manage',
          'finder.settings.manage',
          'atlas.map.read',
          'party.records.read',
        ],
      }),
    },
    ...reads,
    ...(empty ? { [`GET ${AT}`]: { status: 200, body: blankOverview } } : {}),
    ...(waiting ? { [`GET ${AT}/bids/${ids.bid}`]: { status: 200, body: waitingBid } } : {}),
  });
}
