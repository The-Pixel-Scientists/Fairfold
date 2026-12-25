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

/** Something that group is asked to decide between its meetings. */
async function withProposal(page: Page) {
  await withBoard(page);
  await page.getByRole('button', { name: 'Ask the group to decide' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask the group to decide' });
  await dialog.getByLabel('What they are asked to decide').fill('Renew the lease on the hall');
  await dialog.getByLabel('What they need to know').fill('Three more years at the same rent.');
  await dialog.getByLabel('Answer by').fill('2026-12-10');
  await dialog.getByRole('button', { name: 'Ask the group' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Renew the lease on the hall' }),
  ).toBeVisible();
}

/** The add a member dialog with a person chosen from the search. */
async function choosingMember(page: Page) {
  await withBoard(page);
  await page.getByRole('button', { name: 'Add a member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a member' });
  await dialog.getByRole('combobox', { name: /Person/ }).fill('Somerville');
  await page.getByRole('option', { name: /Mary Somerville/ }).click();
  await expect(dialog.getByText('Mary Somerville')).toBeVisible();
  return dialog;
}

/** That group with one member seated. */
async function withMember(page: Page) {
  const dialog = await choosingMember(page);
  await dialog.getByLabel(/From/).fill('2026-01-01');
  await dialog.getByRole('button', { name: 'Add member' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('table', { name: 'Members of this group' })).toBeVisible();
}

async function withInterests(page: Page) {
  await stubGovernance(page);
  await page.goto('/northfield/governance/interests');
  await expect(page.getByText('No interests declared yet')).toBeVisible();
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
  {
    name: 'the ask a group to decide dialog with its problems',
    open: async (page: Page) => {
      await withBoard(page);
      await page.getByRole('button', { name: 'Ask the group to decide' }).click();
      const dialog = page.getByRole('dialog', { name: 'Ask the group to decide' });
      await dialog.getByRole('button', { name: 'Ask the group' }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
    },
  },
  { name: 'something a group is asked to decide', open: withProposal },
  {
    name: 'the record the outcome dialog',
    open: async (page: Page) => {
      await withProposal(page);
      await page.getByRole('button', { name: 'Record the outcome' }).click();
      await expect(page.getByRole('dialog', { name: 'Record the outcome' })).toBeVisible();
    },
  },
  { name: 'the add a member dialog with a person chosen', open: choosingMember },
  { name: 'a group with a member', open: withMember },
  {
    name: 'the record a decision dialog with each member to vote',
    open: async (page: Page) => {
      await withMember(page);
      await page.getByRole('button', { name: 'Record a decision' }).click();
      const dialog = page.getByRole('dialog', { name: 'Record a decision' });
      await dialog.getByLabel('Mary Somerville').selectOption('for');
      await expect(dialog.getByText('How each member voted')).toBeVisible();
    },
  },
  { name: 'the register of interests with nothing declared', open: withInterests },
  {
    name: 'the record an interest dialog with its problems',
    open: async (page: Page) => {
      await withInterests(page);
      await page.getByRole('button', { name: 'Record an interest' }).click();
      const dialog = page.getByRole('dialog', { name: 'Record an interest' });
      await dialog.getByRole('button', { name: 'Record interest' }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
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
