// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the Volunteers specs, over answers captured from
// the demo funder (test/fixtures/volunteers), which apps/api checks against
// the contracts. The page's clock is held at the day they were captured, so
// what has been and what is to come stay as they were.

import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import type { Handler, SentRequest } from './auth-api.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const roleId = uuid(1);
export const volunteerId = uuid(2);
export const pastShiftId = uuid(3);
export const comingShiftId = uuid(4);
export const claimId = uuid(5);

const answers = JSON.parse(
  readFileSync(new URL('../../../test/fixtures/volunteers/console.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

const coordinator = [
  'volunteers.records.read',
  'volunteers.records.manage',
  'volunteers.roles.manage',
  'volunteers.expenses.check',
  'volunteers.expenses.approve',
  'volunteers.settings.manage',
];

export async function stubVolunteers(
  page: Page,
  more: Record<string, Handler> = {},
): Promise<SentRequest[]> {
  await page.clock.setFixedTime('2026-12-22T11:30:00Z');
  return stubSignedIn(
    page,
    { permissions: coordinator, modules: ['grants', 'volunteers'] },
    {
      ...Object.fromEntries(
        Object.entries(answers).map(([key, body]) => [key, { status: 200, body }]),
      ),
      ...more,
    },
  );
}
