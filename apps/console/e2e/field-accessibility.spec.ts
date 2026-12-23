// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Field App's phone screens and office pages (ADR 0080),
// at desktop width, at 320 px wide and at 200% zoom (ADR 0006), and at
// desktop width in the dark scheme, with the API's answers stubbed
// (field-api.ts).

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { GROUP, openVisit, PHONE, sendId, setUpPhone, stubField, unlock } from './field-api.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

// Behind the phone page's service worker, only Chromium lets a test answer the page's requests.
test.use({ serviceWorkers: 'block' });

const office = (path: string, heading: string) => async (page: Page) => {
  await stubField(page);
  await page.goto(`/northfield/field${path}`);
  await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
};

const onPhone = async (page: Page) => {
  await stubField(page);
  await setUpPhone(page);
  await expect(page.getByRole('button', { name: `Take out ${GROUP}` })).toBeVisible();
};

const states: { name: string; open: (page: Page) => Promise<unknown> }[] = [
  {
    name: 'setting up a phone, with its problems',
    open: async (page) => {
      await stubField(page);
      await page.goto(PHONE);
      await page.getByRole('button', { name: 'Set up this phone' }).click();
      await expect(page.getByRole('alert')).toBeFocused();
    },
  },
  { name: 'a phone with nothing on it', open: onPhone },
  {
    name: 'a locked phone after a wrong passcode',
    open: async (page) => {
      await onPhone(page);
      await page.getByRole('button', { name: 'Lock' }).click();
      await unlock(page, 'not the passcode 1');
      await expect(page.getByText('That passcode is not right.').first()).toBeVisible();
    },
  },
  {
    name: 'a visit being filled in',
    open: async (page) => {
      await onPhone(page);
      await openVisit(page);
      await page.getByRole('button', { name: 'Add a line' }).click();
    },
  },
  {
    name: 'the question before removing a visit from the phone',
    open: async (page) => {
      await onPhone(page);
      await openVisit(page);
      await page.getByRole('button', { name: 'Remove from this phone' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  { name: 'the first page', open: office('', 'Field App') },
  { name: 'everything sent', open: office('/sent', 'Everything sent') },
  { name: 'a send with a clash', open: office(`/sent/${sendId}`, GROUP) },
  { name: 'every phone', open: office('/devices', 'Phones') },
  { name: 'the settings', open: office('/settings', 'Field App settings') },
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
