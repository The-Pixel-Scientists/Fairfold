// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engage screens in a real browser, with the API's answers stubbed
// (engage-api.ts): a funder that keeps the mailing a member writes and
// sends it. Every spec also fails on a Content Security Policy violation,
// so the screens are checked under the production policy in
// console-production.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';

import { listId, mailingId, stubEngage } from './engage-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

test.describe('mailings', () => {
  test('writes a draft, checks who it would reach, sends it and shows what happened', async ({
    page,
  }) => {
    const engage = await stubEngage(page);
    await page.goto('/northfield/communications');

    await expect(page.getByText('No mailings yet')).toBeVisible();
    await page.getByRole('link', { name: 'Write a mailing' }).click();

    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeFocused();
    await expect(page.getByText('Enter a name for the mailing.')).toHaveCount(2);

    await page.getByLabel('Name', { exact: true }).fill('Spring news');
    await page.getByLabel('Subject').fill('News from the fund');
    await page.getByLabel('Message').fill('The next round opens in the spring.');
    await page.getByLabel('Who it goes to').selectOption({ label: 'Newsletter readers' });
    await page
      .getByLabel('What they agreed to hear about')
      .selectOption({ label: 'Future funding opportunities' });
    await page.getByRole('button', { name: 'Save draft' }).click();

    await expect(page).toHaveURL(new RegExp(`/northfield/communications/${mailingId}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Spring news' })).toBeVisible();
    expect(engage.sent.find(({ key }) => key === 'POST /console/mailings')?.body).toMatchObject({
      audience: { kind: 'list', id: listId },
      purpose: 'future_funding',
    });
    const reasons = page.getByRole('table', { name: 'Why people would be left out' });
    await expect(reasons.getByRole('row', { name: /Have not agreed/ })).toContainText('3');

    await page.getByRole('button', { name: 'Send mailing' }).click();
    const dialog = page.getByRole('dialog', { name: 'Send this mailing?' });
    await expect(dialog).toContainText('Newsletter readers');
    await dialog.getByRole('button', { name: 'Send mailing' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('This mailing is going out')).toBeVisible();

    await page.getByRole('button', { name: 'Check progress' }).click();
    await expect(page.getByText('This mailing is going out')).toBeHidden();
    const outcomes = page.getByRole('table', { name: 'Why people were not sent it' });
    await expect(outcomes.getByRole('row', { name: /Asked not to be contacted/ })).toContainText(
      '1',
    );
    await expect(page.getByRole('button', { name: 'Send mailing' })).toHaveCount(0);
  });

  test('gives a member who only reads no controls to change anything', async ({ page }) => {
    await stubEngage(page, { permissions: ['engage.mailings.read'] });
    await page.goto('/northfield/communications');

    await expect(page.getByText('No mailings yet')).toBeVisible();
    await expect(page.getByRole('link', { name: /(new|write a) mailing/i })).toHaveCount(0);
  });
});

test.describe('stories', () => {
  test('takes a published story down when someone in it withdraws consent', async ({ page }) => {
    const { sent } = await stubEngage(page);
    await page.goto('/northfield/communications');
    await page.getByRole('link', { name: 'Stories' }).click();
    await expect(page.getByRole('row', { name: /A harbour that sings again/ })).toContainText(
      '1 of 1 agreed',
    );
    await page.getByRole('link', { name: 'A harbour that sings again' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('A harbour that sings again');
    await expect(page.getByRole('button', { name: 'Take down' })).toBeVisible();

    await page.getByRole('button', { name: "Withdraw Ffion Synthetic's consent" }).click();
    const dialog = page.getByRole('dialog', { name: "Withdraw Ffion Synthetic's consent?" });
    await expect(dialog).toContainText('comes down as soon as you save');
    await dialog.getByRole('button', { name: 'Withdraw consent' }).click();
    await expect(dialog.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    await dialog
      .getByLabel('Why consent ended')
      .selectOption({ label: 'They asked to withdraw it' });
    await dialog.getByRole('button', { name: 'Withdraw consent' }).click();
    await expect(dialog).toBeHidden();

    await expect(page.getByText('This story has been taken down')).toBeVisible();
    await expect(page.getByText('Someone in it withdrew their consent')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Take down' })).toHaveCount(0);
    const withdrawal = sent.find(({ key }) => key.endsWith('/withdraw'));
    expect(withdrawal?.body).toMatchObject({ reason: 'person_asked' });
  });
});
