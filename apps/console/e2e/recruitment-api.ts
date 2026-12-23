// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the Recruitment specs, over answers captured from
// the demo funder (test/fixtures/people), which apps/api checks against the
// contracts. The page's clock is held at the day they were captured, so what
// has been and what is to come stay as they were.

import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { roles } from '@pixel-scientists/domain/platform';

import { stubSignedIn } from './auth-api.ts';
import type { Handler, SentRequest } from './auth-api.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const vacancyIds = { shortlisting: uuid(1), interviewing: uuid(2), asked: uuid(5) };
export const candidateIds = { hidden: uuid(6), offered: uuid(7), interviewing: uuid(8) };

const answers = JSON.parse(
  readFileSync(new URL('../../../test/fixtures/people/console.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

export async function stubRecruitment(
  page: Page,
  more: Record<string, Handler> = {},
): Promise<SentRequest[]> {
  await page.clock.setFixedTime('2026-12-22T11:30:00Z');
  return stubSignedIn(
    page,
    { permissions: [...roles.recruiter.permissions], modules: ['grants', 'people'] },
    {
      ...Object.fromEntries(
        Object.entries(answers).map(([key, body]) => [key, { status: 200, body }]),
      ),
      ...more,
    },
  );
}
