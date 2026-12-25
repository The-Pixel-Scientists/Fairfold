// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Recruitment screens and dialogs, at desktop width, at
// 320 px wide and at 200% zoom (ADR 0006), and at desktop width in the dark
// scheme, with the API's answers stubbed (recruitment-api.ts). In
// console-production they run under the production content security policy.

import type { Page } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import { problem } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { candidateIds, stubRecruitment, vacancyIds } from './recruitment-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const dialog = (page: Page) => page.getByRole('dialog');

const tab = (name: RegExp) => async (page: Page) => {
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
  heading: string | RegExp;
  /** What to do once the page is there. */
  then?: (page: Page) => Promise<void>;
}

const shortlisting = { path: `/vacancies/${vacancyIds.shortlisting}`, heading: /officer$/ };
const offered = { path: `/candidates/${candidateIds.offered}`, heading: 'Kasia Owusu' };
const interviewing = { path: `/candidates/${candidateIds.interviewing}`, heading: 'Tegan Gill' };

const states: State[] = [
  { name: 'the overview', path: '', heading: 'Recruitment' },
  { name: 'the vacancies list', path: '/vacancies', heading: 'Vacancies' },
  { name: 'the make a vacancy form', path: '/vacancies/new', heading: 'Make a vacancy' },
  { name: 'a vacancy at shortlisting', ...shortlisting },
  { name: 'the job in full', ...shortlisting, then: tab(/^The job/) },
  { name: 'the criteria and panel', ...shortlisting, then: tab(/^Criteria/) },
  { name: 'the scores side by side', ...shortlisting, then: tab(/^Scores/) },
  { name: 'the finish shortlisting dialog', ...shortlisting, then: press(/^Finish/) },
  {
    name: 'interview questions and times',
    path: `/vacancies/${vacancyIds.interviewing}`,
    heading: 'Digital inclusion project worker',
    then: tab(/^Interviews/),
  },
  {
    name: 'the change a vacancy form',
    path: `/vacancies/${vacancyIds.asked}/edit`,
    heading: /./,
  },
  { name: 'the candidates list', path: '/candidates', heading: 'Candidates' },
  { name: 'the add a candidate form', path: '/candidates/new', heading: 'Add a candidate' },
  {
    name: 'a candidate whose name is hidden',
    path: `/candidates/${candidateIds.hidden}`,
    heading: 'Candidate 3',
  },
  { name: 'a candidate’s scores', ...offered, then: tab(/^Scores/) },
  { name: 'a candidate’s offer and checks', ...offered, then: tab(/offer/) },
  { name: 'a candidate’s references', ...offered, then: tab(/^References/) },
  { name: 'a referee the candidate named', ...interviewing, then: tab(/^References/) },
  {
    name: 'the ask for a reference dialog',
    ...interviewing,
    then: async (page) => {
      await tab(/^References/)(page);
      await press(/^Ask for a reference$/)(page);
    },
  },
  { name: 'the choices made about a candidate', ...offered, then: tab(/^Choices/) },
  { name: 'the move dialog', ...interviewing, then: press(/^Move/) },
  { name: 'the offer dialog', ...interviewing, then: press(/^Offer/) },
  { name: 'candidates to score', path: '/scoring', heading: 'Candidates to score' },
  {
    name: 'scoring without a name',
    path: `/scoring/${candidateIds.hidden}`,
    heading: 'Candidate 3',
  },
  {
    name: 'scoring with a problem',
    path: `/scoring/${candidateIds.hidden}`,
    heading: 'Candidate 3',
    then: async (page) => {
      await page.getByRole('button', { name: 'Send scores' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  { name: 'interviews', path: '/interviews', heading: 'Interviews' },
  { name: 'figures', path: '/figures', heading: 'Figures' },
  { name: 'settings', path: '/settings', heading: 'Recruitment settings' },
];

const refusal = {
  [`PUT /console/recruitment/scoring/${candidateIds.hidden}`]: problem(400, 'Check the scores.', [
    { field: 'body.scores', message: 'Give a score for every criterion.' },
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
      test(`@a11y recruitment: ${name} has no axe violations`, async ({ page }) => {
        await stubRecruitment(page, refusal);
        await page.goto(`/northfield/recruitment${path}`);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await then?.(page);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
