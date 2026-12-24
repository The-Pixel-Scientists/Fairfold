// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the Membership specs, over answers captured from
// the demo funder (test/fixtures/membership), which apps/api checks against
// the contracts. The page's clock is held at the day they were captured, so
// who is late and what is to come stay as they were.

import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { roles } from '@pixel-scientists/domain/platform';

import { stubSignedIn } from './auth-api.ts';
import type { Handler, SentRequest } from './auth-api.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const memberIds = { person: uuid(1), organisation: uuid(2), developing: uuid(9) };
export const applicationIds = { joining: uuid(3), changing: uuid(4) };
export const eventIds = { coming: uuid(5), past: uuid(6) };
export const chargeId = uuid(7);
export const reviewId = uuid(8);

const answers = JSON.parse(
  readFileSync(new URL('../../../test/fixtures/membership/console.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

export async function stubMembership(
  page: Page,
  more: Record<string, Handler> = {},
): Promise<SentRequest[]> {
  await page.clock.setFixedTime('2026-12-22T16:30:00Z');
  return stubSignedIn(
    page,
    { permissions: [...roles.membership_manager.permissions], modules: ['grants', 'membership'] },
    {
      ...Object.fromEntries(
        Object.entries(answers).map(([key, body]) => [key, { status: 200, body }]),
      ),
      ...more,
    },
  );
}
