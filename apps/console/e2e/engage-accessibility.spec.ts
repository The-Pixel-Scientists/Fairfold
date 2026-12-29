// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the engage screens and dialogs, at desktop width, at 320 px
// wide and at 200% zoom (ADR 0006), and at desktop width in the dark scheme,
// with the API's answers stubbed (engage-api.ts). In console-production they
// run under the production content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { draftStoryId, mailingId, storyId, stubEngage } from './engage-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

/** A draft that is ready to send, written through the screens as a member would. */
async function withDraft(page: Page) {
  await stubEngage(page);
  await page.goto('/northfield/communications/new');
  await page.getByLabel('Name', { exact: true }).fill('Spring news');
  await page.getByLabel('Subject').fill('News from the fund');
  await page.getByLabel('Message').fill('The next round opens in the spring.');
  await page.getByLabel('Who it goes to').selectOption({ label: 'Newsletter readers' });
  await page
    .getByLabel('What they agreed to hear about')
    .selectOption({ label: 'Future funding opportunities' });
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Spring news' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Why people would be left out' })).toBeVisible();
}

async function withSent(page: Page) {
  await withDraft(page);
  await page.getByRole('button', { name: 'Send mailing' }).click();
  await page
    .getByRole('dialog', { name: 'Send this mailing?' })
    .getByRole('button', { name: 'Send mailing' })
    .click();
  await expect(page.getByText('This mailing is going out')).toBeVisible();
}

/** Linked to Mailchimp, with its audience and purpose still to choose. */
async function withService(page: Page) {
  await stubEngage(page);
  await page.goto('/northfield/communications/mailing-service');
  await page.getByLabel('API key').fill(['0123456789abcdef'.repeat(2), 'us21'].join('-'));
  await page.getByRole('button', { name: 'Link Mailchimp' }).click();
  await expect(page.getByLabel('Audience in Mailchimp')).toBeVisible();
}

/** With who to send being chosen. */
async function withShareDialog(page: Page) {
  await withService(page);
  await page.getByLabel('Audience in Mailchimp').selectOption({ index: 1 });
  await page.getByLabel('What people must have agreed to hear about').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Save and carry on' }).click();
  await page.getByRole('button', { name: 'Send a list or segment' }).click();
  await page.getByLabel('Who to send').selectOption({ label: 'Newsletter readers' });
  await expect(page.getByText('9 people would go')).toBeVisible();
}

const states = [
  {
    name: 'the form to link a mailing service',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto('/northfield/communications/mailing-service');
      await expect(page.getByLabel('API key')).toBeVisible();
    },
  },
  {
    name: 'the mailing service audience form with its problems',
    open: async (page: Page) => {
      await withService(page);
      await page.getByRole('button', { name: 'Save and carry on' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  { name: 'the dialog to send a list to the mailing service', open: withShareDialog },
  {
    name: 'a mailing service that people were sent to',
    open: async (page: Page) => {
      await withShareDialog(page);
      await page.getByRole('button', { name: 'Start sending' }).click();
      await expect(page.getByText('Email bounced', { exact: true }).last()).toBeVisible();
    },
  },
  {
    name: 'the stories list',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto('/northfield/communications/stories');
      await expect(page.getByRole('link', { name: 'A harbour that sings again' })).toBeVisible();
    },
  },
  {
    name: 'a published story with the withdraw consent dialog',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto(`/northfield/communications/stories/${storyId}`);
      await page.getByRole('button', { name: "Withdraw Ffion Synthetic's consent" }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'a published story and its picture',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto(`/northfield/communications/stories/${storyId}`);
      await expect(page.getByText('The first evening.')).toBeVisible();
    },
  },
  {
    name: 'the add a picture dialog with its problems',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto(`/northfield/communications/stories/${draftStoryId}`);
      await page.getByRole('button', { name: 'Add a picture' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add a picture' });
      await dialog.getByLabel('Yes').check();
      await dialog.getByRole('button', { name: 'Add picture' }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
    },
  },
  {
    name: 'the public page settings',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto('/northfield/communications/public-page');
      await expect(page.getByRole('table', { name: 'Awards on the page' })).toBeVisible();
    },
  },
  {
    name: 'keeping an award off the public page',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto('/northfield/communications/public-page');
      await page.getByRole('button', { name: /^Keep off the page/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'the empty mailings list',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto('/northfield/communications');
      await expect(page.getByText('No mailings yet')).toBeVisible();
    },
  },
  {
    name: 'the new mailing form with its problems',
    open: async (page: Page) => {
      await stubEngage(page);
      await page.goto('/northfield/communications/new');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  { name: 'a draft with who it would reach', open: withDraft },
  {
    name: 'the send dialog',
    open: async (page: Page) => {
      await withDraft(page);
      await page.getByRole('button', { name: 'Send mailing' }).click();
      await expect(page.getByRole('dialog', { name: 'Send this mailing?' })).toBeVisible();
    },
  },
  { name: 'a mailing that is going out', open: withSent },
  {
    name: 'a mailing that was sent, with why people were left out',
    open: async (page: Page) => {
      await withSent(page);
      await page.getByRole('button', { name: 'Check progress' }).click();
      await expect(page.getByRole('table', { name: 'Why people were not sent it' })).toBeVisible();
    },
  },
  {
    name: 'the list with a mailing in it',
    open: async (page: Page) => {
      await withDraft(page);
      await page.goto('/northfield/communications');
      await expect(page.getByRole('table', { name: 'Mailings' })).toBeVisible();
    },
  },
  {
    name: 'the edit mailing form',
    open: async (page: Page) => {
      await withDraft(page);
      await page.goto(`/northfield/communications/${mailingId}/edit`);
      await expect(page.getByRole('heading', { level: 1, name: 'Edit mailing' })).toBeVisible();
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
