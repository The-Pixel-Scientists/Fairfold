// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Organisation Profile screens and dialogs, at desktop
// width, at 320 px wide and at 200% zoom (ADR 0006), and at desktop width
// in the dark scheme, with the API's answers stubbed (passport-api.ts).

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { ids, stubPassport } from './passport-api.ts';
import type { PassportOptions } from './passport-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const AT = '/northfield/organisation-profile';

async function go(page: Page, path: string, shows: string, options?: PassportOptions) {
  await stubPassport(page, options);
  await page.goto(`${AT}${path}`);
  await expect(page.getByRole('heading', { name: shows, exact: true }).first()).toBeVisible();
}

/** Opens a page, then the dialog one of its buttons opens. */
async function dialog(page: Page, path: string, shows: string, button: string, title: string) {
  await go(page, path, shows);
  await page.getByRole('button', { name: button, exact: true }).first().click();
  const opened = page.getByRole('dialog', { name: title });
  await expect(opened).toBeVisible();
  return opened;
}

const states: readonly { name: string; open: (page: Page) => Promise<unknown> }[] = [
  {
    name: 'the overview before a profile is started',
    open: (page) => go(page, '', 'Organisation Profile', { empty: true }),
  },
  { name: 'the overview', open: (page) => go(page, '', 'What needs doing') },
  { name: 'the profile', open: (page) => go(page, '/profile', 'Our profile') },
  {
    name: 'the add a person dialog with its problems',
    open: async (page) => {
      const opened = await dialog(page, '/profile', 'Our profile', 'Add a person', 'Add a person');
      await opened.getByRole('button', { name: 'Save person' }).click();
      await expect(opened.getByRole('alert').first()).toBeVisible();
    },
  },
  {
    name: 'the add a financial year dialog',
    open: (page) => dialog(page, '/profile', 'Our profile', 'Add a year', 'Add a financial year'),
  },
  {
    name: 'the add a bank account dialog',
    open: (page) => dialog(page, '/profile', 'Our profile', 'Add an account', 'Add a bank account'),
  },
  {
    name: 'editing the details',
    open: (page) => go(page, '/profile/edit', 'How to reach you'),
  },
  {
    name: 'the documents',
    open: async (page) => {
      await go(page, '/documents', 'Documents');
      await expect(page.getByRole('table', { name: 'Documents' })).toBeVisible();
    },
  },
  {
    name: 'the add a document dialog with its problems',
    open: async (page) => {
      const opened = await dialog(
        page,
        '/documents',
        'Documents',
        'Add a document',
        'Add a document',
      );
      await opened.getByRole('button', { name: 'Save document' }).click();
      await expect(opened.getByRole('alert').first()).toBeVisible();
    },
  },
  {
    name: 'a document that has run out',
    open: (page) => go(page, `/documents/${ids.policy}`, 'Who has it'),
  },
  {
    name: 'the shares',
    open: async (page) => {
      await go(page, '/shares', 'Shares');
      await expect(page.getByRole('table', { name: 'Shares, newest first' })).toBeVisible();
    },
  },
  {
    name: 'a share waiting for a decision',
    open: (page) => go(page, `/shares/${ids.share}`, 'What Eastmere Trust will get'),
  },
  {
    name: 'the approve a share dialog',
    open: (page) =>
      dialog(
        page,
        `/shares/${ids.share}`,
        'Decide',
        'Approve and share',
        'Share this with Eastmere Trust?',
      ),
  },
  {
    name: 'a share that went',
    open: (page) => go(page, `/shares/${ids.shared}`, 'What Eastmere Trust got'),
  },
  {
    name: 'the funders',
    open: async (page) => {
      await go(page, '/funders', 'Funders');
      await expect(page.getByRole('table', { name: 'Funders' })).toBeVisible();
    },
  },
  {
    name: 'the kinds of document',
    open: async (page) => {
      await go(page, '/document-kinds', 'Kinds of document');
      await expect(page.getByRole('table', { name: 'Kinds of document' })).toBeVisible();
    },
  },
  {
    name: 'the requests',
    open: async (page) => {
      await go(page, '/requests', 'Profiles we asked for');
      await expect(page.getByRole('table', { name: 'Requests, newest first' })).toBeVisible();
    },
  },
  {
    name: 'a new request with a question set chosen',
    open: async (page) => {
      await go(page, '/requests/new', 'What to ask for');
      await page.getByLabel(/Start from a question set/).selectOption('Small grants checks');
      await expect(page.getByText('Which ones do you need?')).toBeVisible();
    },
  },
  {
    name: 'a request with its code showing',
    open: async (page) => {
      await go(page, `/requests/${ids.request}`, 'Code for the organisation');
      await page.getByRole('button', { name: 'Make a code' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Make a code' }).click();
      await expect(page.getByText('01234-56789-ABCDE-FGHJK')).toBeVisible();
      await expect(page.getByRole('dialog')).toBeHidden();
    },
  },
  {
    name: 'a profile received',
    open: (page) => go(page, `/received/${ids.received}`, 'About this copy'),
  },
  {
    name: 'the question sets',
    open: async (page) => {
      await go(page, '/question-sets', 'Question sets');
      await expect(page.getByRole('table', { name: 'Question sets' })).toBeVisible();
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
