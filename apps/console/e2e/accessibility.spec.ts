// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the console in a real browser, because jsdom cannot judge
// colour contrast or target size (ADR 0006). Each page is checked at desktop
// width, at 320 px wide, and at 200% zoom. The sign-in screens and their
// states are in auth-accessibility.spec.ts.

import { expect, test } from '../../../scripts/e2e/fixtures.ts';

import { stubSignedIn } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

const pages = [
  {
    name: 'home page',
    path: '/northfield/',
    heading: 'Home',
    signedIn: true,
    gallery: false,
  },
  {
    name: 'programmes page',
    path: '/northfield/programmes',
    heading: 'Programmes',
    signedIn: true,
    gallery: false,
  },
  {
    name: 'start page',
    path: '/',
    heading: "Use your organisation's link",
    signedIn: false,
    gallery: false,
  },
  {
    name: 'not found page',
    path: '/Not-A-Funder',
    heading: 'Page not found',
    signedIn: false,
    gallery: false,
  },
  // Production builds leave the gallery out, so the console-gallery project runs this one.
  {
    name: 'component gallery',
    path: '/dev/components',
    heading: 'Component gallery',
    signedIn: false,
    gallery: true,
  },
];

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const target of pages) {
      const tag = target.gallery ? '@gallery ' : '';
      test(`@a11y ${tag}${target.name} has no axe violations`, async ({ page }) => {
        if (target.signedIn) {
          await stubSignedIn(
            page,
            {},
            { 'GET /console/programmes': { status: 200, body: { programmes: [] } } },
          );
        }
        await page.goto(target.path);
        // A development server compiles a page the first time it is opened, which can take longer than five seconds.
        await expect(page.getByRole('heading', { level: 1, name: target.heading })).toBeVisible({
          timeout: 30_000,
        });

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }

    test('@a11y the skip link has no axe violations while it has focus', async ({ page }) => {
      await page.goto('/');
      await expect(
        page.getByRole('heading', { level: 1, name: "Use your organisation's link" }),
      ).toBeVisible();

      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();

      await expectNoViolations(page);
    });

    test('@a11y @gallery the error summary and field errors have no axe violations', async ({
      page,
    }) => {
      await page.goto('/dev/components');
      await page.getByRole('button', { name: 'Check details' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeFocused();

      await expectNoViolations(page);
      await expectNoHorizontalScroll(page);
    });

    test('@a11y @gallery an open dialog has no axe violations', async ({ page }) => {
      await page.goto('/dev/components');
      await page.getByRole('button', { name: 'Open dialog' }).click();
      await expect(page.getByRole('dialog', { name: 'Switch organisation' })).toBeVisible();

      await expectNoViolations(page);
      await expectNoHorizontalScroll(page);
    });

    test('@a11y @gallery the step-up dialog, with its error, has no axe violations', async ({
      page,
    }) => {
      await page.goto('/dev/components');
      await page.getByRole('button', { name: 'Open step-up dialog' }).click();
      const dialog = page.getByRole('dialog', { name: 'Confirm it is you' });
      await dialog.getByLabel('Password').fill('correct horse battery');
      await dialog.getByLabel('Code from your authenticator app').fill('123456');
      await dialog.getByRole('button', { name: 'Confirm it is you' }).click();
      await expect(dialog.getByRole('alert', { name: 'There is a problem' })).toBeFocused();

      await expectNoViolations(page);
      await expectNoHorizontalScroll(page);
    });
  });
}
