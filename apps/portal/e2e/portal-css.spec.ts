// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own stylesheet on the portal, in a real browser and under the
// page's own content security policy (ADR 0046): it wins over ours where it
// applies, goes as the person reaches a page that never has it, comes back
// after, and a preview link shows a draft in its place.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { signedOut, stubApi } from './auth-api.ts';

const DRAFT = '00000000-0000-4000-8000-0000000000d1';
const h1 = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const header = (page: Page) => page.getByRole('banner');
const primary = (page: Page) => page.getByRole('link', { name: 'Create an account' });

/** A stylesheet that says which one it is by the width of the line under the header. */
const line = (width: number) => `
  [data-part='header'] { border-block-end: ${String(width)}px solid var(--color-accent); }
  [data-part='button'][data-variant='primary'] { text-transform: uppercase; }`;

async function open(page: Page, path: string) {
  await stubApi(page, {
    'GET /auth/session': signedOut,
    'GET /public/tenants/northfield': {
      status: 200,
      body: {
        name: 'Northfield Foundation',
        theme: { brandColour: '#1f4bb8', preset: 'standard', hasLogo: false },
        portalCss: true,
        open: ['grants'],
      },
    },
    'GET /public/tenants/northfield/rounds': { status: 200, body: { rounds: [] } },
  });
  for (const [address, width] of [
    ['portal.css', 7],
    [`portal-css-drafts/${DRAFT}`, 9],
  ] as const) {
    await page.route(`**/api/public/tenants/northfield/${address}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/css; charset=utf-8',
        headers: { 'cache-control': 'public, max-age=300' },
        body: line(width),
      }),
    );
  }
  await page.goto(path);
}

test('is on the start page, off the sign-in page, and back again', async ({ page }) => {
  await open(page, '/northfield/');
  await expect(h1(page, 'Apply for a grant')).toBeVisible();
  await expect(header(page)).toHaveCSS('border-block-end-width', '7px');
  await expect(primary(page)).toHaveCSS('text-transform', 'uppercase');

  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(h1(page, 'Sign in')).toBeVisible();
  await expect(header(page)).toHaveCSS('border-block-end-width', '1px');
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCSS('text-transform', 'none');

  await page.goBack();
  await expect(h1(page, 'Apply for a grant')).toBeVisible();
  await expect(header(page)).toHaveCSS('border-block-end-width', '7px');
});

test('is never asked for by a page that opens on the sign-in form', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('portal.css')) asked.push(request.url());
  });
  await open(page, '/northfield/sign-in');
  await expect(h1(page, 'Sign in')).toBeVisible();
  await expect(header(page)).toHaveCSS('border-block-end-width', '1px');
  expect(asked).toEqual([]);
});

test('is a draft for someone with the preview link, until they stop', async ({ page }) => {
  await open(page, `/northfield/?draft-look=${DRAFT}`);
  await expect(page.getByText('You are looking at a draft look')).toBeVisible();
  await expect(header(page)).toHaveCSS('border-block-end-width', '9px');

  await page.getByRole('link', { name: 'See open grants' }).click();
  await expect(h1(page, 'Open grants')).toBeVisible();
  await expect(header(page)).toHaveCSS('border-block-end-width', '9px');

  await page.getByRole('button', { name: 'Stop looking at it' }).click();
  await expect(page.getByText('You are looking at a draft look')).toHaveCount(0);
  await expect(header(page)).toHaveCSS('border-block-end-width', '7px');
});
