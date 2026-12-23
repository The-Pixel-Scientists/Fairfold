// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the connect screens and dialogs, at desktop width, at
// 320 px wide and at 200% zoom (ADR 0006), and at desktop width in the dark
// scheme, with the API's answers stubbed (connect-api.ts). In
// console-production they run under the production content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { consentQuery, member, proposalIds, stubConnect, webhookId } from './connect-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

async function integrations(page: Page) {
  await stubConnect(page);
  await page.goto('/northfield/integrations');
  await expect(page.getByRole('table', { name: /^Agent connections/ })).toBeVisible();
  await expect(page.getByRole('table', { name: /^Your agent connections/ })).toBeVisible();
}

const states = [
  { name: 'integrations with agent access, for someone who looks after it', open: integrations },
  {
    name: 'the dialog to make an API client, with its problems',
    open: async (page: Page) => {
      await integrations(page);
      await page.getByRole('button', { name: 'New API client' }).click();
      const dialog = page.getByRole('dialog', { name: 'New API client' });
      await dialog.getByRole('checkbox', { name: /^Make and change events/ }).check();
      await dialog.getByRole('button', { name: 'Make client' }).click();
      await expect(dialog.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: 'the dialog to approve a client again',
    open: async (page: Page) => {
      await integrations(page);
      await page
        .getByRole('button', { name: 'Approve again what Synthetic events system may change' })
        .click();
      await expect(
        page.getByRole('dialog', { name: 'Approve what Synthetic events system may change?' }),
      ).toBeVisible();
    },
  },
  {
    name: 'the dialog to register an agent, with its problems',
    open: async (page: Page) => {
      await integrations(page);
      await page.getByRole('button', { name: 'Register an agent' }).click();
      const dialog = page.getByRole('dialog', { name: 'Register an agent' });
      await expect(dialog).toBeVisible();
      // No answer is set up for the write, so the dialog shows what a refusal looks like.
      await dialog.getByRole('button', { name: 'Register agent' }).click();
      await expect(dialog.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: 'a draft from an agent, waiting to be used',
    open: async (page: Page) => {
      await integrations(page);
      await expect(page.getByRole('table', { name: /^Drafts from your agents/ })).toBeVisible();
      await page.getByRole('button', { name: 'Read Summary of a synthetic application' }).click();
      const dialog = page.getByRole('dialog', { name: 'Summary of a synthetic application' });
      await expect(dialog.getByRole('button', { name: 'Mark as used' })).toBeVisible();
    },
  },
  {
    name: "a member's own agent connections",
    open: async (page: Page) => {
      await stubConnect(page, { permissions: member });
      await page.goto('/northfield/integrations');
      await expect(page.getByRole('table', { name: /^Your agent connections/ })).toBeVisible();
    },
  },
  {
    name: 'the page where a member approves an agent, with personal data chosen',
    open: async (page: Page) => {
      await stubConnect(page, { permissions: member });
      await page.goto(`/northfield/integrations/authorise?${consentQuery}`);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Connect Synthetic assistant?' }),
      ).toBeVisible();
      await expect(page.getByText('This lets the agent see personal data')).toBeVisible();
    },
  },
  {
    name: 'the page for an agent whose request is not complete',
    open: async (page: Page) => {
      await stubConnect(page, { permissions: member });
      await page.goto('/northfield/integrations/authorise?client_id=nothing');
      await expect(page.getByText('This request is not complete')).toBeVisible();
    },
  },
  {
    name: 'the changes agents have proposed, with their figures',
    open: async (page: Page) => {
      await stubConnect(page);
      await page.goto('/northfield/integrations/proposals');
      await expect(
        page.getByRole('table', { name: /^Changes waiting for a decision/ }),
      ).toBeVisible();
      await page.getByText('Show the numbers').click();
      await expect(
        page.getByRole('table', { name: /^Proposed changes, by the month/ }),
      ).toBeVisible();
    },
  },
  {
    name: 'a proposed change to decide on',
    open: async (page: Page) => {
      await stubConnect(page);
      await page.goto(`/northfield/integrations/proposals/${proposalIds.waiting}`);
      await expect(page.getByRole('button', { name: 'Make this change' })).toBeVisible();
    },
  },
  {
    name: 'withdrawing a proposed change',
    open: async (page: Page) => {
      await stubConnect(page);
      await page.goto(`/northfield/integrations/proposals/${proposalIds.waiting}`);
      await page.getByRole('button', { name: 'Withdraw it' }).click();
      await expect(page.getByRole('dialog', { name: 'Withdraw this change?' })).toBeVisible();
    },
  },
  {
    name: 'a proposed change whose record has moved on',
    open: async (page: Page) => {
      await stubConnect(page);
      await page.goto(`/northfield/integrations/proposals/${proposalIds.moved}`);
      await expect(page.getByText('The record has changed since this was proposed')).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'As it stands now' })).toBeVisible();
    },
  },
  {
    name: 'a proposed change that was made',
    open: async (page: Page) => {
      await stubConnect(page);
      await page.goto(`/northfield/integrations/proposals/${proposalIds.made}`);
      await expect(page.getByText('The change was made')).toBeVisible();
    },
  },
  {
    name: 'the settings for proposed changes, with a problem',
    open: async (page: Page) => {
      await stubConnect(page);
      await page.goto('/northfield/integrations/proposal-settings');
      await page.getByRole('textbox', { name: 'Days a change waits for a decision' }).fill('400');
      await page.getByRole('button', { name: 'Save settings' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: "a webhook's delivery log",
    open: async (page: Page) => {
      await stubConnect(page);
      await page.goto(`/northfield/integrations/webhooks/${webhookId}/deliveries`);
      await expect(page.getByRole('table', { name: /^Deliveries/ })).toBeVisible();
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
