// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for Case Management (ADR 0081) and for emergency access, at
// desktop width, at 320 px wide and at 200% zoom (ADR 0006), and at desktop
// width in the dark scheme, with the API's answers stubbed (cases-api.ts).

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import {
  assessmentId,
  CASE_PAGE,
  CLIENT,
  formId,
  grantId,
  responseId,
  SERVICE,
  stubCases,
} from './cases-api.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

const at = (path: string, heading: string) => async (page: Page) => {
  await stubCases(page);
  await page.goto(`/northfield${path}`);
  await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
};

const theCase = at(CASE_PAGE.replace('/northfield', ''), CLIENT);

const tab = (name: RegExp) => async (page: Page) => {
  await theCase(page);
  await page.getByRole('tab', { name }).click();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
};

/** A dialog of the case, sent empty so that its problems show. */
const dialog = (name: RegExp, button: string, submit: string) => async (page: Page) => {
  await tab(name)(page);
  await page.getByRole('button', { name: button, exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: submit, exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeFocused();
};

const states: { name: string; open: (page: Page) => Promise<unknown> }[] = [
  { name: 'the first page', open: at('/cases', 'Case Management') },
  { name: 'the list of cases', open: at('/cases/all', 'All cases') },
  { name: 'referrals from forms', open: at('/cases/referrals', 'Referrals from forms') },
  {
    name: 'a referral taken in from a form',
    open: at(`/cases/new?response=${responseId}`, 'New referral'),
  },
  {
    name: 'a new referral, with its problems',
    open: async (page) => {
      await at('/cases/new', 'New referral')(page);
      await page.getByRole('button', { name: 'Add the referral' }).click();
      await expect(page.getByRole('main').getByRole('alert').first()).toBeFocused();
    },
  },
  { name: 'a case', open: theCase },
  { name: 'its notes', open: tab(/^Notes/) },
  { name: 'its plan', open: tab(/^Plan/) },
  { name: 'its appointments', open: tab(/^Appointments/) },
  { name: 'its concerns', open: tab(/^Concerns/) },
  { name: 'its assessments', open: tab(/^Assessments/) },
  { name: 'its documents', open: tab(/^Documents/) },
  { name: 'who can open it', open: tab(/^Who can open it/) },
  {
    name: 'changing the person’s details',
    open: async (page) => {
      await theCase(page);
      await page.getByRole('button', { name: 'Change their details' }).click();
      await expect(page.getByRole('dialog').getByLabel('First name')).toBeVisible();
    },
  },
  { name: 'a note with its problems', open: dialog(/^Notes/, 'Add a note', 'Save note') },
  { name: 'a goal with its problems', open: dialog(/^Plan/, 'Add a goal', 'Add goal') },
  { name: 'a concern with its problems', open: dialog(/^Concerns/, 'Raise a concern', 'Raise it') },
  {
    name: 'closing with its problems',
    open: dialog(/^Summary/, 'Close the case', 'Close the case'),
  },
  {
    name: 'a copy to read',
    open: at(`${CASE_PAGE.replace('/northfield', '')}/copy`, 'Everything held on case K7F-2QM'),
  },
  {
    name: 'an assessment',
    open: at(`${CASE_PAGE.replace('/northfield', '')}/assessments/${assessmentId}`, 'Wellbeing'),
  },
  { name: 'the figures', open: at('/cases/figures', 'Case figures') },
  {
    name: 'a count recorded as a result, with its problems',
    open: async (page) => {
      await at(`/cases/figures?serviceId=${SERVICE.id}`, 'Case figures')(page);
      await page.getByRole('button', { name: 'Record a result' }).click();
      const record = page.getByRole('dialog');
      await record.getByLabel('What to count').selectOption('Reached: Feels safe');
      await expect(record.getByText('The result to record is 12.')).toBeVisible();
      await record.getByRole('button', { name: 'Record result' }).click();
      await expect(record.getByRole('alert')).toBeFocused();
    },
  },
  { name: 'the services', open: at('/cases/settings/services', 'Services') },
  {
    name: 'a service that emails reminders',
    open: async (page) => {
      await at('/cases/settings/services', 'Services')(page);
      await page.getByRole('button', { name: `Change ${SERVICE.name}` }).click();
      await expect(page.getByRole('dialog').getByText('What they are sent')).toBeVisible();
    },
  },
  { name: 'the assessments', open: at('/cases/settings/assessments', 'Assessments') },
  {
    name: 'the questions of an assessment',
    open: at(`/cases/settings/assessments/${formId}`, 'Wellbeing'),
  },
  { name: 'the lists', open: at('/cases/settings', 'Lists') },
  { name: 'finding a restricted case', open: at('/cases/look-up', 'Find a restricted case') },
  { name: 'emergency access', open: at('/emergency-access', 'Emergency access') },
  {
    name: 'checking a use of it',
    open: at(`/emergency-access/${grantId}`, 'Check emergency access'),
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
