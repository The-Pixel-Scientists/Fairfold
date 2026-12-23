// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App in a real browser (ADR 0080), with the API's answers stubbed
// (field-api.ts): a phone set up, a visit filled in with the signal cut and
// the page closed and opened again, and sent when the signal is back; then
// the office side, where two answers clash. The development server's files
// change under it, so it keeps no page: opening without a signal is checked
// on the production build, in Chromium, whose driver can cut the signal
// under a service worker.

import type { Route } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';

import { expectNoHorizontalScroll } from './auth-axe.ts';
import { GROUP, openVisit, PHONE, sendId, setUpPhone, stubField, unlock } from './field-api.ts';

/** The passcode is stretched on purpose, and each page loads its code when first opened. */
const expect = strictExpect.configure({ timeout: 15_000 });

const onePixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('the phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('fills in a visit with no signal, keeps it through a restart, and sends it later', async ({
    page,
    context,
    browserName,
  }, { project }) => {
    test.skip(
      browserName !== 'chromium' || !project.name.includes('production'),
      'Needs the production build, and a browser whose signal the driver can cut.',
    );
    const field = await stubField(page);
    await setUpPhone(page);
    await expect(page.getByText('This phone is ready to work without a signal')).toBeVisible();
    await openVisit(page);

    // The stub answers for the server even with the signal cut, and a page opened under a
    // service worker may first be told it has one. No signal means no answer either way.
    const noAnswer = (route: Route) => route.abort('internetdisconnected');
    await context.setOffline(true);
    await page.route('**/api/**', noAnswer);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Work phone is locked' })).toBeVisible();
    await expect(page.getByText('1 record is on this phone')).toBeVisible();
    // The name of the group is behind the passcode.
    await expect(page.getByText(GROUP)).toHaveCount(0);
    await unlock(page);
    await expect(page.getByRole('heading', { level: 1, name: GROUP })).toBeVisible();

    await page.getByRole('radio', { name: 'Yes' }).check();
    await page.getByLabel('Findings').fill('A full hall and a hot lunch.');
    await expect(page.getByText('Everything here is saved on this phone.')).toBeVisible();

    await page.reload();
    await expect(page.getByText('1 record has not been sent')).toBeVisible();
    await unlock(page);
    await expect(page.getByLabel('Findings')).toHaveValue('A full hall and a hot lunch.');
    await expectNoHorizontalScroll(page);
    await page.getByRole('button', { name: 'Send when there is a signal' }).click();
    await expect(page.getByText('Waiting to send')).toBeVisible();
    expect(field.sent.filter(({ key }) => key.endsWith('/submission'))).toEqual([]);

    await page.unroute('**/api/**', noAnswer);
    await context.setOffline(false);
    // Told of the signal, the phone sends at once; not told, it tries again every 20 seconds.
    await expect(page.getByText('Nothing is waiting to be sent')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(`${GROUP}: on the record.`)).toBeVisible();
    const [sent] = field.sent.filter(({ key }) => key.endsWith('/submission'));
    // Only what was changed goes back.
    expect(sent?.body).toMatchObject({
      answers: { made: 'yes', findings: 'A full hall and a hot lunch.' },
      photos: [],
    });
    expect(Object.keys((sent?.body as { answers: object }).answers)).toHaveLength(2);
  });

  test('sends a photo with the visit, and asks before sending one half done', async ({ page }) => {
    const field = await stubField(page);
    await setUpPhone(page);
    await openVisit(page);
    await page
      .locator('input[type="file"]')
      .last()
      .setInputFiles({ name: 'hall.png', mimeType: 'image/png', buffer: onePixel });
    await expect(page.getByRole('img', { name: 'Photo 1' })).toBeVisible();
    await page.getByLabel('What it shows').fill('The hall at noon');
    await page.getByRole('textbox', { name: 'Day', exact: true }).fill('');
    await page.getByRole('textbox', { name: 'Month', exact: true }).fill('');
    await page.getByRole('textbox', { name: 'Year', exact: true }).fill('');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '1 question is not answered' });
    await expect(dialog.getByRole('button', { name: 'Go back and answer' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Send it as it is' }).click();

    await expect(page.getByText(`${GROUP}: on the record.`)).toBeVisible();
    const keys = field.sent.map(({ key }) => key);
    const uploaded = keys.findIndex((key) => key.endsWith('/files'));
    expect(uploaded).toBeGreaterThan(-1);
    expect(keys.findIndex((key) => key.endsWith('/submission'))).toBeGreaterThan(uploaded);
    const [sent] = field.sent.filter(({ key }) => key.endsWith('/submission'));
    expect(sent?.body).toMatchObject({ photos: [{ caption: 'The hall at noon' }] });
  });

  test('counts wrong passcodes, and erases everything when it is stopped', async ({ page }) => {
    const field = await stubField(page);
    await setUpPhone(page);
    await openVisit(page);
    await page.getByRole('button', { name: 'Lock' }).click();
    await unlock(page, 'not the passcode 1');
    await expect(
      page.getByRole('status').filter({ hasText: 'After 7 more wrong tries' }),
    ).toBeVisible();
    await expect(page.getByLabel('Passcode for this phone')).toBeFocused();

    field.stopped = true;
    await page.reload();
    await expect(page.getByRole('heading', { name: 'This phone was stopped' })).toBeVisible();
    await page.goto(PHONE);
    await expect(page.getByRole('heading', { name: 'Set up this phone' })).toBeVisible();
  });

  test('says when Field App is already open in another tab, and takes over when it closes', async ({
    page,
    context,
  }) => {
    await stubField(page);
    await setUpPhone(page);
    const second = await context.newPage();
    await stubField(second);
    await second.goto(PHONE);
    await expect(
      second.getByRole('heading', { name: 'Field App is open in another tab' }),
    ).toBeVisible();
    await page.close();
    await expect(second.getByRole('heading', { name: 'Work phone is locked' })).toBeVisible();
  });
});

test.describe('the office', () => {
  test('shows what waits, and puts the answer someone chooses on the record', async ({ page }) => {
    const field = await stubField(page);
    await page.goto('/northfield/field');
    await expect(page.getByText('1 send needs someone to choose')).toBeVisible();
    await page.getByRole('link', { name: 'Choose between answers' }).click();
    await page.getByRole('link', { name: GROUP }).click();

    await expect(page.getByRole('heading', { level: 1, name: GROUP })).toBeVisible();
    await page.getByRole('button', { name: 'Save to the record' }).click();
    await expect(page.getByRole('alert')).toBeFocused();
    await page.getByRole('radio', { name: 'Use what the phone sent' }).check();
    await page.getByRole('button', { name: 'Save to the record' }).click();

    await expect(page.getByText("Clashed, and the phone's answer was kept")).toBeVisible();
    expect(
      field.sent.find(({ key }) => key === `POST /console/field-sends/${sendId}/settle`)?.body,
    ).toEqual({
      choices: { findings: { seen: 'The hall was locked.', keep: 'The hall was open and busy.' } },
    });
  });

  test('keeps the settings and the list of phones from a member who does not manage them', async ({
    page,
  }) => {
    await stubField(page, { permissions: ['field.work.use'] });
    await page.goto('/northfield/field');
    await expect(page.getByRole('heading', { level: 1, name: 'Field App' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await page.goto('/northfield/field/settings');
    await expect(page.getByText('You cannot see this page')).toBeVisible();
  });
});
