// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every link in the menu leads to a page, for each shipped console role with
// every tool switched on (#246). The session is stubbed (auth-api.ts) with the
// role's own permissions, and every other read answers 404, so a page may say
// it could not load. What it must never say is "Page not found": that is a
// link the router or the page's own permission check does not let through,
// as an administrator's CRM link once did.

import { readyModuleIds, roles } from '@pixel-scientists/domain/platform';
import type { Role } from '@pixel-scientists/domain/platform';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { consoleSession, stubApi } from './auth-api.ts';

const consoleRoles = (Object.keys(roles) as Role[]).filter((role) => roles[role].app === 'console');

for (const role of consoleRoles) {
  test(`every menu link for ${roles[role].label} opens a page`, async ({ page }) => {
    test.slow();
    await stubApi(page, {
      'GET /auth/session': {
        status: 200,
        body: {
          ...consoleSession({ permissions: [...roles[role].permissions] }),
          modules: readyModuleIds,
        },
      },
    });
    await page.goto('/northfield/');
    const menu = page.getByRole('navigation', { name: 'Main' });
    await expect(menu.getByRole('link').first()).toBeVisible();
    const hrefs = await menu
      .getByRole('link')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
    expect(hrefs.length).toBeGreaterThan(0);

    const missing: string[] = [];
    const untitled: string[] = [];
    for (const href of hrefs) {
      // The previous page's heading stays until the next page is ready. Reading it
      // then would hide a page that was not found, or blame the link after it.
      const heading = page.getByRole('heading', { level: 1 }).first();
      const previous = new URL(page.url()).pathname === href ? null : await heading.elementHandle();
      await menu.locator(`a[href="${href}"]`).first().click();
      // A tool's landing page may go on to the one page the role can use, as CRM does
      // for an administrator who only manages email logging, so a page under the link counts.
      await expect(page).toHaveURL(
        ({ pathname }) => pathname === href || pathname.startsWith(`${href}/`),
      );
      // Collected rather than failed at once, so a failure names every link at fault.
      if (previous !== null) await previous.waitForElementState('hidden');
      // Read with a timeout of its own rather than awaited for ever.
      const title = await heading.textContent({ timeout: 10_000 }).catch(() => null);
      if (title === null) untitled.push(href);
      else if (title.trim() === 'Page not found') missing.push(href);
    }
    expect(missing, `menu links for ${role} that lead nowhere`).toEqual([]);
    expect(untitled, `menu links for ${role} whose page shows no heading`).toEqual([]);
  });
}

// The data protection lead answers requests about personal data and handles
// breaches, and opens no other tool (ADR 0032), so its menu is that one tool.
test('the data protection lead on its own has Data Protection alone in the menu', async ({
  page,
}) => {
  await stubApi(page, {
    'GET /auth/session': {
      status: 200,
      body: {
        ...consoleSession({ permissions: [...roles.data_protection_lead.permissions] }),
        modules: readyModuleIds,
      },
    },
  });
  await page.goto('/northfield/');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('link', { name: 'Data Protection' })).toBeVisible();
  const names = await menu.getByRole('link').allTextContents();
  expect(names.map((name) => name.trim()).filter((name) => name !== 'Home')).toEqual([
    'Data Protection',
  ]);
});
