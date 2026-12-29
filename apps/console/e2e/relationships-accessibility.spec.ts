// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the relationships page and the organisations behind its
// figures, at desktop width, at 320 px wide, at 200% zoom (ADR 0006) and in
// the dark scheme, with the API's answers stubbed.

import type { Reach, ReachedPage } from '@pixel-scientists/crm/contracts';
import type { Page } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import { consoleSession, stubApi } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const spoken = { three: 12, six: 5, year: 0, older: 9, never: 14 };

const reach: Reach = {
  today: '2026-12-29',
  grants: true,
  groups: (['live', 'funded', 'applied', 'never'] as const).map((standing) => ({
    standing,
    organisations: 40,
    spoken,
  })),
  months: Array.from({ length: 12 }, (_, month) => ({
    month: `2026-${String(month + 1).padStart(2, '0')}`,
    call: month,
    meeting: 3,
    email: 12 - month,
  })),
  links: [
    { label: 'Partner', from: 'organisation', links: 9, organisations: 14 },
    { label: 'Trustee', from: 'person', links: 4, organisations: 4 },
  ],
  linked: 14,
  introductions: {
    organisations: 1,
    first: [
      {
        id: uuid(1),
        name: 'Oakhanger Vale Young Carers',
        standing: 'never',
        through: [{ id: uuid(2), name: 'Low Fellgate Young Carers' }],
      },
    ],
  },
};

const reached: ReachedPage = {
  total: 2,
  organisations: [
    {
      id: uuid(1),
      name: 'Oakhanger Vale Young Carers',
      standing: 'live',
      lastSpoken: null,
      linkedTo: [],
    },
    {
      id: uuid(2),
      name: 'Low Fellgate Young Carers',
      standing: 'live',
      lastSpoken: { on: '2025-03-02', kind: 'call' },
      linkedTo: [{ id: uuid(1), name: 'Oakhanger Vale Young Carers' }],
    },
  ],
  nextCursor: null,
};

async function open(page: Page, path: string, heading: string) {
  const session = consoleSession({ permissions: ['crm.records.read'] });
  await stubApi(page, {
    'GET /auth/session': { status: 200, body: { ...session, modules: ['crm', 'grants'] } },
    'GET /console/crm/reach': { status: 200, body: reach },
    'GET /console/crm/reach/organisations': { status: 200, body: reached },
  });
  await page.goto(`/northfield${path}`);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.getByText(/^Loading/)).toHaveCount(0);
}

const states = [
  { name: 'the relationships page', path: '/crm/relationships', heading: 'Relationships' },
  {
    name: 'the organisations behind a figure',
    path: '/crm/relationships/organisations?standing=live&spoken=quiet',
    heading: 'Organisations you know',
  },
];

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const state of states) {
      test(`@a11y ${state.name} has no axe violations`, async ({ page }) => {
        await open(page, state.path, state.heading);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
