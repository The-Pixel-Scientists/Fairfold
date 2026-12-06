// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the governance screens and dialogs, at desktop width, at
// 320 px wide and at 200% zoom (ADR 0006), and at desktop width in the dark
// scheme, with the API's answers stubbed (governance-tool-api.ts). In
// console-production they run under the production content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { stubGovernance } from './governance-tool-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

/** A group, made through the screens as a member would. */
async function withBoard(page: Page) {
  await stubGovernance(page);
  await page.goto('/northfield/governance');
  await page.getByRole('button', { name: 'Add a board or group' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a board or group' });
  await dialog.getByLabel('Name', { exact: true }).fill('Grants circle');
  await dialog.getByRole('button', { name: 'Add group' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Grants circle' })).toBeVisible();
}

/** A planned meeting of that group with one agenda item. */
async function withMeeting(page: Page) {
  await withBoard(page);
  await page.getByRole('button', { name: 'Plan a meeting' }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan a meeting' });
  await dialog.getByLabel('Title').fill('Winter meeting');
  await dialog.getByLabel('Date').fill('2026-12-01');
  await dialog.getByRole('button', { name: 'Add an agenda item' }).click();
  await dialog.getByLabel('Item 1', { exact: true }).fill('Awards over the limit');
  await dialog.getByRole('button', { name: 'Plan meeting' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Winter meeting' })).toBeVisible();
}

async function withRules(page: Page) {
  await stubGovernance(page);
  await page.goto('/northfield/governance/delegations');
  await expect(page.getByText('With no rule, an approval takes 2 people')).toBeVisible();
}

const states = [
  {
    name: 'the empty list of groups',
    open: async (page: Page) => {
      await stubGovernance(page);
      await page.goto('/northfield/governance');
      await expect(page.getByText('No boards or groups yet')).toBeVisible();
    },
  },
  {
    name: 'the add a group dialog with its problems',
    open: async (page: Page) => {
      await stubGovernance(page);
      await page.goto('/northfield/governance');
      await page.getByRole('button', { name: 'Add a board or group' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add a board or group' });
      await dialog.getByRole('button', { name: 'Add group' }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
    },
  },
  { name: 'a group with no meetings or decisions', open: withBoard },
  {
    name: 'the plan a meeting dialog with an agenda item',
    open: async (page: Page) => {
      await withBoard(page);
      await page.getByRole('button', { name: 'Plan a meeting' }).click();
      const dialog = page.getByRole('dialog', { name: 'Plan a meeting' });
      await dialog.getByRole('button', { name: 'Add an agenda item' }).click();
      await expect(dialog.getByLabel('Item 1', { exact: true })).toBeVisible();
    },
  },
  { name: 'a planned meeting', open: withMeeting },
  {
    name: 'the record a decision dialog',
    open: async (page: Page) => {
      await withMeeting(page);
      await page.getByRole('button', { name: 'Record a decision' }).click();
      await expect(page.getByRole('dialog', { name: 'Record a decision' })).toBeVisible();
    },
  },
  {
    name: 'the minutes dialog',
    open: async (page: Page) => {
      await withMeeting(page);
      await page.getByRole('button', { name: 'Write the minutes' }).click();
      await expect(page.getByRole('dialog', { name: 'Minutes' })).toBeVisible();
    },
  },
  { name: 'delegated authority with no rules', open: withRules },
  {
    name: 'the add a rule dialog',
    open: async (page: Page) => {
      await withRules(page);
      await page.getByRole('button', { name: 'Add a rule' }).click();
      await expect(page.getByRole('dialog', { name: 'Add a rule' })).toBeVisible();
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
