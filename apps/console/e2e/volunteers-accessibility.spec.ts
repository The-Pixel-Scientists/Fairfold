// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Volunteers screens and dialogs, at desktop width, at
// 320 px wide and at 200% zoom (ADR 0006), and at desktop width in the dark
// scheme, with the API's answers stubbed (volunteers-api.ts). In
// console-production they run under the production content security policy.

import type { Page } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import { problem } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import {
  claimId,
  comingShiftId,
  pastShiftId,
  roleId,
  stubVolunteers,
  volunteerId,
} from './volunteers-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const dialog = (page: Page) => page.getByRole('dialog');

/** Chooses a CSV file made of these lines, and waits until its columns are read. */
const choose = async (page: Page, lines: readonly string[]) => {
  await page.getByLabel('CSV file').setInputFiles({
    name: 'synthetic.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(lines.join('\n')),
  });
  await expect(page.getByText('Which column holds what?')).toBeVisible();
};

interface State {
  name: string;
  path: string;
  heading: string | RegExp;
  /** What to do once the page is there. */
  then?: (page: Page) => Promise<void>;
}

const states: State[] = [
  { name: 'the overview', path: '', heading: 'Volunteers' },
  { name: 'the people list', path: '/people', heading: 'People' },
  { name: 'the add a volunteer form', path: '/people/new', heading: 'Add a volunteer' },
  {
    name: 'a file of volunteers, checked',
    path: '/people/import',
    heading: 'Bring in volunteers',
    then: async (page) => {
      await choose(page, [
        'Name,Email,Role,Since',
        'Ada Morgan,ada@example.org,Digital buddy,01/05/2019',
        'Noor Haddad,noor@example.org,Digital buddy,01/05/2020',
        'Ivy Chen,ivy@example.org,Digital buddy,01/02/20',
      ]);
      await page.getByRole('button', { name: 'Check the file' }).click();
      await expect(page.getByText('2 volunteers to add')).toBeVisible();
    },
  },
  { name: 'a volunteer', path: `/people/${volunteerId}`, heading: 'Jordan Heslop' },
  {
    name: 'the move on dialog',
    path: `/people/${volunteerId}`,
    heading: 'Jordan Heslop',
    then: async (page) => {
      await page
        .getByRole('button', { name: /^Move on/ })
        .first()
        .click();
      await expect(dialog(page)).toBeVisible();
    },
  },
  { name: 'applications', path: '/applications', heading: 'Applications' },
  { name: 'references and checks', path: '/checks', heading: 'References and checks' },
  { name: 'the roles list', path: '/roles', heading: 'Roles' },
  { name: 'a role', path: `/roles/${roleId}`, heading: 'Digital buddy' },
  { name: 'the edit role form', path: `/roles/${roleId}/edit`, heading: /Digital buddy|Edit/ },
  { name: 'the rota', path: '/shifts', heading: 'Shifts' },
  { name: 'a shift to come', path: `/shifts/${comingShiftId}`, heading: /./ },
  { name: 'a shift with attendance to record', path: `/shifts/${pastShiftId}`, heading: /./ },
  { name: 'hours', path: '/hours', heading: 'Hours' },
  {
    name: 'the confirm hours dialog',
    path: '/hours',
    heading: 'Hours',
    then: async (page) => {
      await page.getByRole('checkbox', { name: 'Select all on this page' }).check();
      await page.getByRole('button', { name: 'Confirm hours' }).click();
      await expect(dialog(page)).toBeVisible();
    },
  },
  { name: 'expense claims', path: '/expenses', heading: 'Expenses' },
  { name: 'an expense claim', path: `/expenses/${claimId}`, heading: /expenses$/ },
  { name: 'figures', path: '/figures', heading: 'Figures' },
  { name: 'settings', path: '/settings', heading: 'Volunteering settings' },
  {
    name: 'settings with an entry open and its problem',
    path: '/settings',
    heading: 'Volunteering settings',
    then: async (page) => {
      await page.getByRole('button', { name: 'Save settings' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: 'the question before a time to keep records is saved',
    path: '/settings',
    heading: 'Volunteering settings',
    then: async (page) => {
      await page.getByLabel(/^Years to keep/).fill('6');
      await page.getByRole('button', { name: 'Save settings' }).click();
      await expect(dialog(page)).toBeVisible();
    },
  },
];

const stubbed = {
  'GET /console/volunteering/settings/keeping': { status: 200, body: { people: 14, unsettled: 1 } },
  'POST /console/volunteering/volunteer-imports/check': {
    status: 200,
    body: {
      mayAddPeople: true,
      rows: [
        {
          person: { id: volunteerId, name: 'Ada Morgan' },
          by: 'email',
          left: false,
          roles: [],
        },
        { person: null, by: 'none', left: false, roles: [] },
      ],
    },
  },
  'PUT /console/volunteering/settings': problem(400, 'Check the settings.', [
    { field: 'body.requirements.1.validMonths', message: 'Enter a whole number of months.' },
  ]),
};

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const { name, path, heading, then } of states) {
      test(`@a11y volunteers: ${name} has no axe violations`, async ({ page }) => {
        await stubVolunteers(page, stubbed);
        await page.goto(`/northfield/volunteers${path}`);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await then?.(page);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
