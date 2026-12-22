// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for jobs on the portal, before and after sign-in, at desktop
// width, at 320 px wide and at 200% zoom (ADR 0006), and at desktop width in
// the dark scheme, with the API stubbed (jobs-api.ts). In portal-production
// they run under the production Content Security Policy.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Handler } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';
import { answers, applicationIds, jobId, stubJobs } from './jobs-api.ts';

const JOBS = 'GET /public/tenants/northfield/jobs';
const APPLICATION = `GET /portal/recruitment/applications/${applicationIds.interviewing}`;

interface State {
  name: string;
  path: string;
  heading: string;
  signedIn?: boolean;
  more?: Record<string, Handler>;
  /** What to do once the page is there. */
  then?: (page: Page) => Promise<void>;
}

const withOffer = {
  [APPLICATION]: {
    status: 200,
    body: {
      ...answers[APPLICATION],
      kind: 'offer',
      standing: 'We would like to offer you the job.',
      slots: [],
      toDo: ['offer', 'documents'],
      documentsOpen: true,
      documentsWanted: [
        { id: '00000000-0000-4000-8000-000000000901', name: 'CV', required: true, sent: false },
      ],
      offer: {
        id: '00000000-0000-4000-8000-000000000902',
        status: 'made',
        salaryMinor: 2_450_000,
        currency: 'GBP',
        salaryPer: 'year',
        startsOn: '2027-01-26',
        replyBy: '2026-12-29',
        terms: 'Subject to two references and seeing your right to work.',
        madeAt: '2026-12-19T12:00:00.000Z',
        answeredAt: null,
      },
    },
  },
};

const states: State[] = [
  { name: 'the jobs open now', path: '/jobs', heading: 'Jobs', signedIn: false },
  {
    name: 'no jobs open',
    path: '/jobs',
    heading: 'Jobs',
    signedIn: false,
    more: { [JOBS]: { status: 200, body: { ...answers[JOBS], jobs: [] } } },
  },
  { name: 'a job', path: `/jobs/${jobId}`, heading: 'Finance assistant', signedIn: false },
  {
    name: 'applying with a message and a problem',
    path: `/job-applications/apply/${jobId}`,
    heading: 'Apply: Finance assistant',
    then: async (page) => {
      await page.getByRole('button', { name: 'Send application' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  { name: 'my applications', path: '/job-applications', heading: 'Job applications' },
  {
    name: 'an application being shortlisted',
    path: `/job-applications/${applicationIds.shortlisting}`,
    heading: 'Community grants officer',
  },
  {
    name: 'interview times to choose from',
    path: `/job-applications/${applicationIds.interviewing}`,
    heading: 'Digital inclusion project worker',
  },
  {
    name: 'an offer and files to add',
    path: `/job-applications/${applicationIds.interviewing}`,
    heading: 'Digital inclusion project worker',
    more: withOffer,
  },
  {
    name: 'the accept an offer dialog',
    path: `/job-applications/${applicationIds.interviewing}`,
    heading: 'Digital inclusion project worker',
    more: withOffer,
    then: async (page) => {
      await page.getByRole('button', { name: 'Accept the offer' }).click();
      await expect(page.getByRole('dialog', { name: 'Accept this offer?' })).toBeVisible();
    },
  },
  {
    name: 'the equality monitoring questions',
    path: `/job-applications/${applicationIds.shortlisting}/equality`,
    heading: 'Equality monitoring',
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
      test(`@a11y jobs: ${name} has no axe violations`, async ({ page }) => {
        await stubJobs(page, { signedIn, more });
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
