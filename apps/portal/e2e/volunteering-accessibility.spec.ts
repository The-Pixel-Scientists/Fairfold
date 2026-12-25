// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for volunteering on the portal, before and after sign-in, at
// desktop width, at 320 px wide and at 200% zoom (ADR 0006), and at desktop
// width in the dark scheme, with the API stubbed (volunteering-api.ts). In
// portal-production they run under the production Content Security Policy.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Handler } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';
import { FORM_ID, VERSION_ID, definition } from './forms-api.ts';
import { answers, roleId, stubVolunteering } from './volunteering-api.ts';

const ROLES = 'GET /public/tenants/northfield/volunteering';
const APPLICATION = `GET /portal/volunteering/roles/${roleId}/application`;
const SHIFTS = 'GET /portal/volunteering/shifts';

interface State {
  name: string;
  path: string;
  heading: string;
  signedIn?: boolean;
  more?: Record<string, Handler>;
  /** What to do once the page is there. */
  then?: (page: Page) => Promise<void>;
}

const everyShiftClashes = {
  ...answers[SHIFTS],
  shifts: (answers[SHIFTS] as { shifts: object[] }).shifts.map((shift) => ({
    ...shift,
    clash: true,
  })),
};

const applicationForm = {
  [APPLICATION]: { status: 200, body: { ...answers[APPLICATION], formId: FORM_ID } },
  [`GET /portal/forms/${FORM_ID}`]: {
    status: 200,
    body: {
      id: FORM_ID,
      state: 'open',
      title: 'Help us find you a role',
      description: '',
      closesAt: null,
      closedMessage: '',
      waitingList: false,
      responseId: null,
      formVersionId: VERSION_ID,
      definition,
    },
  },
  [`GET /portal/forms/${FORM_ID}/draft`]: {
    status: 200,
    body: { formVersionId: null, answers: {}, updatedAt: null },
  },
};

const states: State[] = [
  { name: 'the open roles', path: '/volunteer', heading: 'Volunteer', signedIn: false },
  {
    name: 'no open roles',
    path: '/volunteer',
    heading: 'Volunteer',
    signedIn: false,
    more: { [ROLES]: { status: 200, body: { ...answers[ROLES], roles: [] } } },
  },
  { name: 'a role', path: `/volunteer/${roleId}`, heading: 'Digital buddy', signedIn: false },
  {
    name: 'the application form',
    path: `/volunteering/apply/${roleId}`,
    heading: 'Help us find you a role',
    more: applicationForm,
    then: async (page) => {
      await page.getByRole('button', { name: 'Start' }).click();
      await expect(page.getByLabel('Your name')).toBeVisible();
    },
  },
  {
    name: 'applying with a message',
    path: `/volunteering/apply/${roleId}`,
    heading: 'Digital buddy',
    more: { [APPLICATION]: { status: 200, body: { ...answers[APPLICATION], formId: null } } },
  },
  { name: 'my volunteering', path: '/volunteering', heading: 'Volunteering' },
  { name: 'shifts', path: '/volunteering/shifts', heading: 'Shifts' },
  {
    name: 'the overlapping shift dialog',
    path: '/volunteering/shifts',
    heading: 'Shifts',
    more: { [SHIFTS]: { status: 200, body: everyShiftClashes } },
    then: async (page) => {
      await page
        .getByRole('button', { name: /^Take a place/ })
        .first()
        .click();
      await expect(page.getByRole('dialog', { name: 'Take both shifts?' })).toBeVisible();
    },
  },
  {
    name: 'hours with a problem',
    path: '/volunteering/hours',
    heading: 'Hours',
    then: async (page) => {
      await page.getByRole('button', { name: 'Log hours' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: 'an expense claim being made',
    path: '/volunteering/expenses',
    heading: 'Expenses',
    then: async (page) => {
      await page.getByRole('button', { name: 'Make a claim' }).click();
      await expect(page.getByLabel('What it was for')).toBeVisible();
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
    test.describe.configure({ mode: 'parallel', timeout: 90_000 });

    for (const { name, path, heading, signedIn, more, then } of states) {
      test(`@a11y volunteering: ${name} has no axe violations`, async ({ page }) => {
        await stubVolunteering(page, { signedIn, more });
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
