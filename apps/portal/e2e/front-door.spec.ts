// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The signed-in home: a section for each tool the funder has switched on for
// the person, in a real browser, with the API's answers stubbed from the
// contracts (auth-api.ts).

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { applicantSession, custom, stubApi } from './auth-api.ts';
import type { Funder } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';

const h1 = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

const APPLICATION_ID = '4b2c6d8e-1f3a-4c5b-8d7e-9a0b1c2d3e4f';

/** An application sent back, as the applicant's list has it. */
const sentBack = {
  id: APPLICATION_ID,
  round: {
    id: '8a1f3c5e-2b4d-4e6a-9c7b-0d1e2f3a4b5c',
    title: 'Spring 2027',
    programmeTitle: 'Community Spaces Fund',
    closesAt: '2027-03-02T17:00',
    timeZone: 'Europe/London',
  },
  organisation: { id: '1c3e5a7b-9d0f-4b2c-8e4a-6f8b0d2c4e61', name: 'Fellgate Youth Hub' },
  status: 'changes_requested',
  updatedAt: '2026-10-20T10:30:00.000Z',
  submittedAt: '2026-10-19T10:30:00.000Z',
  outcome: null,
};

function open(
  page: Page,
  modules: string[],
  funder?: Funder,
  applications: readonly object[] = [],
) {
  return stubApi(
    page,
    {
      'GET /auth/session': { status: 200, body: applicantSession({ modules }) },
      'GET /portal/applications': { status: 200, body: { applications } },
    },
    funder,
  );
}

test.describe('the front door', () => {
  test('lists party and grants when grants is on', async ({ page }) => {
    await open(page, ['grants']);
    await page.goto('/northfield/');

    await expect(h1(page, 'Apply for a grant')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Your details and organisations' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Grants', exact: true })).toBeVisible();
  });

  test('puts what is waiting for the person first, with a way to it', async ({ page }) => {
    await open(page, ['grants'], undefined, [sentBack]);
    await page.goto('/northfield/');

    const waiting = page.getByRole('region', { name: 'What needs you' });
    await expect(waiting.getByText('Sent back to you')).toBeVisible();
    await waiting.getByRole('link', { name: /^Change your application and send it again/ }).click();
    await expect(page).toHaveURL(new RegExp(`/northfield/applications/${APPLICATION_ID}$`));
  });

  test('shows someone who has not applied where to begin', async ({ page }) => {
    await open(page, ['grants']);
    await page.goto('/northfield/');
    await expect(page.getByRole('link', { name: 'See what you can apply for' })).toBeVisible();
  });

  test('lists only party when grants is off, and its address is not found', async ({ page }) => {
    await open(page, []);
    await page.goto('/northfield/');

    await expect(page.getByRole('link', { name: 'Your details and organisations' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Grants', exact: true })).toHaveCount(0);

    await page.goto('/northfield/apply');
    await expect(h1(page, 'Page not found')).toBeVisible();
    await page.goto('/northfield/applications');
    await expect(h1(page, 'Page not found')).toBeVisible();
    await expect(page).toHaveTitle(/^Page not found/);
  });

  test('opens a tool only when its address is opened', async ({ page }) => {
    const chunks: string[] = [];
    page.on('request', (request) => {
      // The grants tool's own code: other modules' portal entries are part of the portal itself.
      if (/\/grants\/.*portal|grants[^/]*portal/i.test(request.url())) chunks.push(request.url());
    });
    await open(page, ['grants']);
    await page.goto('/northfield/');
    await expect(page.getByRole('link', { name: 'Grants', exact: true })).toBeVisible();
    expect(chunks).toEqual([]);

    await page.getByRole('link', { name: 'Grants', exact: true }).click();
    await expect(h1(page, 'Your applications')).toBeVisible();
  });

  test('reaches and opens every section with the keyboard', async ({ page }) => {
    await open(page, ['grants']);
    await page.goto('/northfield/');
    await expect(h1(page, 'Apply for a grant')).toBeVisible();

    await page.getByRole('link', { name: 'Your details and organisations' }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Grants', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(h1(page, 'Your applications')).toBeVisible();
  });
});

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const [name, modules, funder] of [
      ['with grants on', ['grants'], undefined],
      ['with grants off', [], undefined],
      ['in a custom theme', ['grants'], custom],
    ] as const) {
      test(`@a11y the front door ${name} has no axe violations`, async ({ page }) => {
        await open(page, [...modules], funder, [sentBack]);
        await page.goto('/northfield/');
        if (modules.length > 0) await expect(page.getByText('Sent back to you')).toBeVisible();
        await expect(
          page.getByRole('link', { name: 'Your details and organisations' }),
        ).toBeVisible();

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }

    test('@a11y a tool that is off shows a page with no axe violations', async ({ page }) => {
      await open(page, []);
      await page.goto('/northfield/applications');
      await expect(h1(page, 'Page not found')).toBeVisible();

      await expectNoViolations(page);
      await expectNoHorizontalScroll(page);
    });
  });
}
