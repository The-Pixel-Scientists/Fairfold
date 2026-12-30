// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for Bid Manager's screens and dialogs, at desktop width, at
// 320 px wide and at 200% zoom (ADR 0006), and at desktop width in the dark
// scheme, with the API's answers stubbed (finder-api.ts).

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { ids, stubFinder } from './finder-api.ts';
import type { FinderOptions } from './finder-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const BID = `/bids/${ids.bid}`;
const TITLE = 'Drop-ins in the villages';

async function go(page: Page, path: string, shows: string | RegExp, options?: FinderOptions) {
  await stubFinder(page, options);
  await page.goto(`/northfield/bid-manager${path}`);
  await expect(page.getByRole('heading', { name: shows, exact: true }).first()).toBeVisible();
}

async function list(page: Page, path: string, shows: string) {
  await go(page, path, shows);
  await expect(page.getByRole('table').first()).toBeVisible();
}

async function tab(page: Page, name: string | RegExp, shows: string) {
  await go(page, BID, TITLE);
  await page.getByRole('tab', { name }).click();
  await expect(page.getByRole('heading', { name: shows, exact: true })).toBeVisible();
}

/** Presses a button on the page that is open, for the dialog it opens. */
async function press(page: Page, button: string | RegExp, title: string | RegExp) {
  await page.getByRole('button', { name: button }).first().click();
  const opened = page.getByRole('dialog', { name: title });
  await expect(opened).toBeVisible();
  return opened;
}

const states: readonly { name: string; open: (page: Page) => Promise<unknown> }[] = [
  { name: 'the overview', open: (page) => go(page, '', 'What needs doing') },
  {
    name: 'the overview before anything is set up',
    open: (page) => go(page, '', 'Set up Bid Manager', { empty: true }),
  },
  { name: 'the bids', open: (page) => list(page, '/bids', 'Bids') },
  { name: 'the board', open: (page) => go(page, '/board', 'Writing') },
  {
    name: 'a new bid with its problems',
    open: async (page) => {
      await go(page, '/bids/new', 'What it asks for');
      await page.getByLabel(/^How much/).fill('lots');
      await page.getByRole('button', { name: 'Start bid' }).click();
      await expect(page.getByRole('alert').first()).toBeVisible();
    },
  },
  { name: 'the change a bid page', open: (page) => go(page, `${BID}/edit`, 'What it asks for') },
  { name: 'a bid', open: (page) => go(page, BID, TITLE) },
  {
    name: 'a bid that was won',
    open: (page) => go(page, `/bids/${ids.won}`, 'Reports to the funder'),
  },
  { name: 'the questions', open: (page) => tab(page, /^Questions/, 'Questions and answers') },
  { name: 'the budget', open: (page) => tab(page, 'Budget', 'Budget') },
  {
    name: 'the budget being changed',
    open: async (page) => {
      await tab(page, 'Budget', 'Budget');
      await page.getByRole('button', { name: 'Change the budget' }).click();
      await expect(page.getByLabel('What for').first()).toBeVisible();
    },
  },
  { name: 'the files and notes', open: (page) => tab(page, 'Files and notes', 'Notes') },
  {
    name: 'the add questions dialog with its problem',
    open: async (page) => {
      await tab(page, /^Questions/, 'Questions and answers');
      const opened = await press(page, 'Add questions', 'Add questions');
      await opened.getByRole('button', { name: 'Add questions' }).click();
      await expect(opened.getByRole('alert').first()).toBeVisible();
    },
  },
  {
    name: 'the answer a question dialog with kept answers found',
    open: async (page) => {
      await tab(page, /^Questions/, 'Questions and answers');
      const opened = await press(page, /^Answer/, 'Answer a question');
      await opened.getByRole('button', { name: 'Search' }).click();
      await expect(opened.getByRole('button', { name: /^Use/ }).first()).toBeVisible();
    },
  },
  {
    name: 'the move a bid dialog on a win',
    open: async (page) => {
      await go(page, BID, TITLE);
      const opened = await press(page, 'Move to another stage', `Move ${TITLE}`);
      await opened.getByLabel('Stage').selectOption('Won');
      await expect(opened.getByLabel('How much was awarded')).toBeVisible();
    },
  },
  {
    name: 'the turn a bid back dialog',
    open: async (page) => {
      await go(page, BID, TITLE, { waiting: true });
      await press(page, 'Turn back', 'Turn this bid back?');
    },
  },
  { name: 'the funders', open: (page) => list(page, '/funders', 'Funders') },
  { name: 'a funder', open: (page) => go(page, `/funders/${ids.funder}`, 'People there') },
  {
    name: 'the add a contact dialog for somebody new',
    open: async (page) => {
      await go(page, `/funders/${ids.funder}`, 'People there');
      const opened = await press(page, 'Add a contact', 'Add a contact');
      await opened.getByLabel('They are not on record yet').check();
      await expect(opened.getByLabel('First name')).toBeVisible();
    },
  },
  {
    name: 'the change a funder dialog',
    open: async (page) => {
      await go(page, `/funders/${ids.funder}`, 'People there');
      await press(page, 'Change the funder', 'Change Merrowdale Trust');
    },
  },
  { name: 'find funders', open: (page) => list(page, '/find-funders', 'Find funders') },
  { name: 'the funds', open: (page) => list(page, '/funds', 'Funds') },
  { name: 'a fund', open: (page) => go(page, `/funds/${ids.fund}`, 'Does it fit?') },
  {
    name: 'the change a fund dialog',
    open: async (page) => {
      await go(page, `/funds/${ids.fund}`, 'Does it fit?');
      await press(page, 'Change the fund', 'Change People First programme');
    },
  },
  {
    name: 'the fit check with its problems',
    open: async (page) => {
      await go(page, `/funds/${ids.fund}`, 'Does it fit?');
      const opened = await press(page, 'Check again', /^Does .* fit\?$/);
      await opened.getByRole('button', { name: 'Save check' }).click();
      await expect(opened.getByRole('alert').first()).toBeVisible();
    },
  },
  { name: 'the kept answers', open: (page) => list(page, '/answers', 'Kept answers') },
  { name: 'a kept answer', open: (page) => go(page, `/answers/${ids.answer}`, 'Earlier versions') },
  {
    name: 'the keep an answer dialog',
    open: async (page) => {
      await list(page, '/answers', 'Kept answers');
      await press(page, 'Keep an answer', 'Keep an answer');
    },
  },
  { name: 'the figures', open: (page) => go(page, '/figures', 'Money won each year') },
  { name: 'the settings', open: (page) => go(page, '/settings', 'What you look for') },
  ...['Stages', 'Fit questions'].map((name) => ({
    name: `the settings for ${name.toLowerCase()}`,
    open: async (page: Page) => {
      await go(page, '/settings', 'What you look for');
      await page.getByRole('tab', { name }).click();
      await press(page, /^Add a (stage|question)$/, /^Add a/);
    },
  })),
  {
    name: 'the settings for lists',
    open: async (page) => {
      await go(page, '/settings', 'What you look for');
      await page.getByRole('tab', { name: 'Lists' }).click();
      await expect(page.getByRole('heading', { name: 'Budget headings' })).toBeVisible();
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
