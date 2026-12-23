// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a funder funds, on its public page (ADR 0071): axe checks of each
// state at desktop width, at 320 px wide, at 200% zoom (ADR 0006) and in the
// dark scheme, and finding an award, with the API's answers stubbed. In
// portal-production they run under the production content security policy.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { signedOut, stubApi } from './auth-api.ts';
import type { Handler } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';
import { solidPng } from './png.ts';

const PUBLIC = '/public/tenants/northfield';
const ADDRESS = '/northfield/what-we-fund';
const STORY = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const PICTURE = '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a';
const PROGRAMME = '8a1f3c5e-2b4d-4e6a-9c7b-0d1e2f3a4b5c';

const funding = {
  funder: 'Northfield Foundation',
  heading: 'What we fund',
  introduction: 'We back people who make things better close to home.',
  showsStories: true,
  showsAwards: true,
  showsAmounts: true,
  yearStartMonth: 4,
  found: 41,
  recipients: 38,
  amounts: [{ currency: 'GBP', amountMinor: 25_000_000 }],
  programmes: [{ id: PROGRAMME, title: 'Culture Fund', awards: 41 }],
  years: [{ year: 2026, awards: 41 }],
  awards: Array.from({ length: 20 }, (_, at) => ({
    recipient: at === 3 ? null : `Harbour Choir and Community Workshop ${String(at + 1)}`,
    programme: 'Culture Fund',
    round: 'Autumn 2026',
    awardedOn: '2026-10-01',
    amountMinor: 500_000 + at * 100,
    currency: 'GBP',
  })),
};

const story = {
  id: STORY,
  title: 'A harbour that sings again',
  body: 'The choir came back.\n\nNow it has a waiting list.',
  publishedAt: '2026-11-05T10:00:00.000Z',
  pictures: [
    {
      id: PICTURE,
      altText: 'A choir on a harbour wall',
      caption: 'The first evening.',
      credit: 'Ffion Synthetic',
    },
  ],
};

const ok = (body: unknown): Handler => ({ status: 200, body });

async function stub(page: Page, change: object = {}) {
  const sent = await stubApi(page, {
    'GET /auth/session': signedOut,
    [`GET ${PUBLIC}/funding`]: ok({ page: { ...funding, ...change } }),
    [`GET ${PUBLIC}/stories`]: ok({ heading: funding.heading, found: 4, stories: [story] }),
    [`GET ${PUBLIC}/stories/${STORY}`]: ok({ heading: funding.heading, story }),
  });
  await page.route(`**/api${PUBLIC}/stories/${STORY}/pictures/${PICTURE}`, (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: solidPng(120, 80, [30, 90, 130]),
    }),
  );
  return sent;
}

const states = [
  {
    name: 'the page',
    open: async (page: Page) => {
      await stub(page);
      await page.goto(ADDRESS);
      await expect(page.getByRole('heading', { level: 3, name: story.title })).toBeVisible();
      await expect(page.getByText('Page 1 of 3')).toBeVisible();
    },
  },
  {
    name: 'a search that finds nothing',
    open: async (page: Page) => {
      await stub(page, { found: 0, recipients: 0, amounts: [], awards: [] });
      await page.goto(`${ADDRESS}?search=lighthouse`);
      await expect(page.getByText('No awards match. Try fewer filters.')).toBeVisible();
    },
  },
  {
    name: 'the stories',
    open: async (page: Page) => {
      await stub(page);
      await page.goto(`${ADDRESS}/stories`);
      await expect(page.getByRole('heading', { level: 2, name: story.title })).toBeVisible();
    },
  },
  {
    name: 'a story',
    open: async (page: Page) => {
      await stub(page);
      await page.goto(`${ADDRESS}/stories/${STORY}`);
      await expect(page.getByRole('img', { name: 'A choir on a harbour wall' })).toBeVisible();
    },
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
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}

test('somebody finds an award and can share what they found', async ({ page }) => {
  await stub(page);
  await page.goto('/northfield');
  await page.getByRole('link', { name: 'What we fund' }).click();
  await page.getByLabel('Organisation').fill('Choir');
  await page.getByLabel('Programme').selectOption({ label: 'Culture Fund (41)' });
  await page.getByRole('button', { name: 'Show awards' }).click();
  await expect(page).toHaveURL(new RegExp(`what-we-fund\\?search=Choir&programme=${PROGRAMME}$`));
  await page.reload();
  await expect(page.getByLabel('Organisation')).toHaveValue('Choir');
  await page.getByRole('link', { name: 'Older' }).click();
  await expect(page).toHaveURL(/page=2$/);
});
