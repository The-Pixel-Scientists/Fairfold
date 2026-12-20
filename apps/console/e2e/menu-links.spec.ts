// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every link in the menu leads to a page, for each shipped console role with
// every tool switched on (#246). The session is stubbed (auth-api.ts) with the
// role's own permissions, and every other read answers 404, so a page may say
// it could not load. What it must never say is "Page not found": that is a
// link the router or the page's own permission check does not let through,
// as an administrator's CRM link once did.

import { moduleIds, modules, roles } from '@pixel-scientists/domain/platform';
import type { Role } from '@pixel-scientists/domain/platform';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { consoleSession, stubApi } from './auth-api.ts';

const switchable = moduleIds.filter((id) => modules[id].switchable);
const consoleRoles = (Object.keys(roles) as Role[]).filter((role) => roles[role].app === 'console');

/** Extra roles that add one permission to another role and open no page of their own (ADR 0032). */
const addOns: readonly Role[] = ['data_protection_lead'];

for (const role of consoleRoles.filter((role) => !addOns.includes(role))) {
  test(`every menu link for ${roles[role].label} opens a page`, async ({ page }) => {
    test.slow();
    await stubApi(page, {
      'GET /auth/session': {
        status: 200,
        body: {
          ...consoleSession({ permissions: [...roles[role].permissions] }),
          modules: switchable,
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
      await menu.locator(`a[href="${href}"]`).first().click();
      // A tool's landing page may go on to the one page the role can use, as CRM does
      // for an administrator who only manages email logging, so a page under the link counts.
      await expect(page).toHaveURL(
        ({ pathname }) => pathname === href || pathname.startsWith(`${href}/`),
      );
      // Collected rather than failed at once, so a failure names every link at fault.
      // The previous page's heading can still be there for a moment, so the
      // text is read with a timeout of its own rather than awaited for ever.
      const title = await page
        .getByRole('heading', { level: 1 })
        .first()
        .textContent({ timeout: 10_000 })
        .catch(() => null);
      if (title === null) untitled.push(href);
      else if (title.trim() === 'Page not found') missing.push(href);
    }
    expect(missing, `menu links for ${role} that lead nowhere`).toEqual([]);
    expect(untitled, `menu links for ${role} whose page shows no heading`).toEqual([]);
  });
}

for (const role of addOns) {
  test(`${roles[role].label} on its own opens Home, with no menu`, async ({ page }) => {
    await stubApi(page, {
      'GET /auth/session': {
        status: 200,
        body: {
          ...consoleSession({ permissions: [...roles[role].permissions] }),
          modules: switchable,
        },
      },
    });
    await page.goto('/northfield/');
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  });
}
