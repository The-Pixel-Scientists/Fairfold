// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for membership on the portal, before and after sign-in, at
// desktop width, at 320 px wide and at 200% zoom (ADR 0006), and at desktop
// width in the dark scheme, with the API stubbed (membership-api.ts). In
// portal-production they run under the production Content Security Policy.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Handler } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';
import { answers, gradeId, membershipId, stubMembership } from './membership-api.ts';

interface State {
  name: string;
  path: string;
  heading: string;
  signedIn?: boolean;
  more?: Record<string, Handler>;
  /** What to do once the page is there. */
  then?: (page: Page) => Promise<void>;
}

const OWN = 'GET /portal/membership';
const mine = { path: '/my-membership', heading: 'Your membership' };
const development = { path: '/my-membership/development', heading: 'Professional development' };

const press = (button: string | RegExp, dialog: string) => async (page: Page) => {
  await page.getByRole('button', { name: button }).first().click();
  await expect(page.getByRole('dialog', { name: dialog })).toBeVisible();
};

const states: State[] = [
  { name: 'the grades', path: '/membership', heading: 'Membership', signedIn: false },
  {
    name: 'the public directory',
    path: '/membership/directory',
    heading: 'Find a member',
    signedIn: false,
  },
  { name: 'my membership', ...mine },
  {
    name: 'the end this membership dialog',
    ...mine,
    then: press(/^Leave/, 'End this membership?'),
  },
  {
    name: 'my membership before joining',
    ...mine,
    more: { [OWN]: { status: 200, body: { ...answers[OWN], memberships: [], reviews: [] } } },
  },
  {
    name: 'asking to change grade',
    path: `/my-membership/join/${gradeId}`,
    heading: 'Change grade: Friend',
  },
  { name: 'events', path: '/my-membership/events', heading: "Members' events" },
  {
    name: 'the book a place dialog',
    path: '/my-membership/events',
    heading: "Members' events",
    then: press(/^Book a place/, 'Book a place at Members’ evening: who funds what?'),
  },
  { name: 'my development', ...development },
  {
    name: 'logging something with a problem',
    ...development,
    then: async (page) => {
      await page.getByRole('button', { name: 'Log something you did' }).click();
      await page.getByRole('button', { name: 'Log it' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: 'adding evidence',
    ...development,
    then: async (page) => {
      await page
        .getByRole('button', { name: /^Add evidence/ })
        .first()
        .click();
      await expect(page.getByText('Such as a certificate or your notes.')).toBeVisible();
    },
  },
  {
    name: 'changing the plan',
    ...development,
    then: async (page) => {
      await page.getByRole('button', { name: 'Change your plan' }).click();
      await expect(page.getByLabel('What do you want to get better at this year?')).toBeVisible();
    },
  },
  { name: 'the directory', path: '/my-membership/directory', heading: 'Find a member' },
  {
    name: 'what the directory says',
    path: `/my-membership/directory/${membershipId}`,
    heading: 'What the directory says',
  },
];

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });
    test.describe.configure({ mode: 'parallel', timeout: 90_000 });

    for (const { name, path, heading, signedIn, more, then } of states) {
      test(`@a11y membership: ${name} has no axe violations`, async ({ page }) => {
        await stubMembership(page, { signedIn, more });
        await page.goto(`/northfield${path}`);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await then?.(page);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
