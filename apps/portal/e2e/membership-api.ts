// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the membership specs share: answers captured from the demo funder
// (test/fixtures/membership), which apps/api checks against the contracts,
// and the day they were captured.

import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { applicantSession, signedOut, stubApi } from './auth-api.ts';
import type { Handler, SentRequest } from './auth-api.ts';

export const membershipId = '00000000-0000-4000-8000-000000000001';
export const gradeId = '00000000-0000-4000-8000-000000000010';

const NOW = '2026-12-22T16:30:00.000Z';

export const answers = JSON.parse(
  readFileSync(new URL('../../../test/fixtures/membership/portal.json', import.meta.url), 'utf8'),
) as Record<string, object>;

export async function stubMembership(
  page: Page,
  { signedIn = true, more = {} }: { signedIn?: boolean; more?: Record<string, Handler> } = {},
): Promise<SentRequest[]> {
  await page.clock.setFixedTime(NOW);
  // The session ends hours after the page's own clock, which the router sets a timer by.
  const expiresAt = new Date(Date.parse(NOW) + 8 * 3_600_000).toISOString();
  const session = applicantSession({ modules: ['grants', 'membership'], expiresAt });
  return stubApi(page, {
    'GET /auth/session': signedIn ? { status: 200, body: session } : signedOut,
    ...Object.fromEntries(
      Object.entries(answers).map(([key, body]) => [key, { status: 200, body }]),
    ),
    ...more,
  });
}
