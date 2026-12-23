// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Deciding on a change an agent proposed, by keyboard alone (ADR 0082).

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';

import { proposalIds, stubConnect } from './connect-api.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

test('opens a change from the list, makes it by keyboard, and is taken to what happened', async ({
  page,
}) => {
  const sent = await stubConnect(page);
  await page.goto('/northfield/integrations');
  await page.getByRole('link', { name: 'Decide on them' }).press('Enter');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Changes agents have proposed' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Synthetic organisation 1' }).press('Enter');

  await expect(page.getByRole('columnheader', { name: 'As it stands' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Would become' })).toBeVisible();
  await page.getByRole('textbox', { name: /^Note/ }).focus();
  await page.keyboard.type('Checked against the report.');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Make this change' })).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.getByText('The change was made')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make this change' })).toHaveCount(0);
  await expect(page.locator(':focus')).toContainText('By Synthetic Manager');
  const decision = sent.find(({ key }) =>
    key.endsWith(`/agent-proposals/${proposalIds.waiting}/decision`),
  );
  expect(decision?.body).toEqual({ decision: 'make', note: 'Checked against the report.' });
});
