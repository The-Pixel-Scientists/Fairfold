// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Membership screens and dialogs, at desktop width, at
// 320 px wide and at 200% zoom (ADR 0006), and at desktop width in the dark
// scheme, with the API's answers stubbed (membership-api.ts). In
// console-production they run under the production content security policy.

import type { Page } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import { problem } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import {
  applicationIds,
  chargeId,
  eventIds,
  memberIds,
  reviewId,
  stubMembership,
} from './membership-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const dialog = (page: Page) => page.getByRole('dialog');

const tab = (name: string) => async (page: Page) => {
  await page.getByRole('tab', { name }).click();
  await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText(/^Loading/)).toHaveCount(0);
};

const press = (name: string | RegExp) => async (page: Page) => {
  await page.getByRole('button', { name }).first().click();
  await expect(dialog(page)).toBeVisible();
};

interface State {
  name: string;
  path: string;
  heading: string;
  /** What to do once the page is there. */
  then?: (page: Page) => Promise<void>;
}

const person = { path: `/members/${memberIds.person}`, heading: 'Jordan Heslop' };
const charge = { path: `/money/${chargeId}`, heading: 'Friend subscription' };
const coming = { path: `/events/${eventIds.coming}`, heading: 'Winter skills day' };
const past = { path: `/events/${eventIds.past}`, heading: 'Writing about what changed' };
const review = { path: `/reviews/${reviewId}`, heading: 'Development records, 2025' };

const states: State[] = [
  { name: 'the overview', path: '', heading: 'Membership' },
  { name: 'the members list', path: '/members', heading: 'Members' },
  {
    name: 'members chosen from the list',
    path: '/members',
    heading: 'Members',
    then: async (page) => {
      await page.getByRole('row').getByRole('checkbox').first().check();
      await press('Ask for another payment')(page);
    },
  },
  { name: 'the add a member form', path: '/members/new', heading: 'Add a member' },
  { name: 'a member', ...person },
  { name: 'a member’s money', ...person, then: tab('Money') },
  { name: 'a member’s events', ...person, then: tab('Events') },
  { name: 'a member’s development', ...person, then: tab('Development') },
  { name: 'the change grade dialog', ...person, then: press('Change grade') },
  { name: 'the leaving dialog', ...person, then: press('Record leaving') },
  {
    name: 'an organisation',
    path: `/members/${memberIds.organisation}`,
    heading: 'Brantmoor Digital Den',
  },
  { name: 'the applications list', path: '/applications', heading: 'Applications' },
  {
    name: 'an application to join',
    path: `/applications/${applicationIds.joining}`,
    heading: 'Beatrix Coulthard',
  },
  {
    name: 'an application to change grade, being accepted',
    path: `/applications/${applicationIds.changing}`,
    heading: 'Amara Davies',
    then: press('Accept'),
  },
  { name: 'the money list', path: '/money', heading: 'Money' },
  { name: 'an amount asked for', ...charge },
  {
    name: 'the record a payment dialog with a problem',
    ...charge,
    then: async (page) => {
      await press('Record a payment')(page);
      await dialog(page).getByRole('button', { name: 'Record it' }).click();
      await expect(dialog(page).getByText('Enter an amount they still owe.').first()).toBeVisible();
    },
  },
  { name: 'the events list', path: '/events', heading: 'Events for members' },
  { name: 'an event to come', ...coming },
  { name: 'the give a place dialog', ...coming, then: press('Give a member a place') },
  { name: 'an event that is over', ...past },
  { name: 'the plan an event form', path: '/events/new', heading: 'Plan an event' },
  {
    name: 'the change an event form',
    path: `${coming.path}/edit`,
    heading: 'Change Winter skills day',
  },
  { name: 'the development list', path: '/development', heading: 'Professional development' },
  {
    name: 'a member’s year of development',
    path: `/members/${memberIds.developing}/development`,
    heading: 'Aisha Doyle: professional development',
  },
  { name: 'the reviews list', path: '/reviews', heading: 'Reviews of professional development' },
  { name: 'a review', ...review },
  { name: 'the decide dialog', ...review, then: press(/^Decide/) },
  { name: 'the start a review form', path: '/reviews/new', heading: 'Start a review' },
  { name: 'figures', path: '/figures', heading: 'Figures' },
  { name: 'settings', path: '/settings', heading: 'Membership settings' },
  {
    name: 'settings with a grade open',
    path: '/settings',
    heading: 'Membership settings',
    then: async (page) => {
      await page.getByRole('button', { name: 'Change Practitioner' }).click();
      await expect(page.getByLabel('Price of a term')).toBeVisible();
    },
  },
];

const stubbed = {
  [`POST /console/membership/charges/${chargeId}/payments`]: problem(400, 'Check the amount.', [
    { field: 'body.amountMinor', message: 'Enter an amount they still owe.' },
  ]),
  'POST /console/membership/reviews/pool': { status: 200, body: { members: 37 } },
};

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const { name, path, heading, then } of states) {
      test(`@a11y membership: ${name} has no axe violations`, async ({ page }) => {
        await stubMembership(page, stubbed);
        await page.goto(`/northfield/membership${path}`);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await then?.(page);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
