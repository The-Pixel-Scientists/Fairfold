// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page a referee's link opens, for a job (ADR 0095) and for a grant
// (ADR 0117): axe checks of each state at
// desktop width, at 320 px wide, at 200% zoom (ADR 0006) and in the dark
// scheme, with the API's answers stubbed. In portal-production they run
// under the production content security policy.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { problem, stubApi } from './auth-api.ts';
import type { Handler } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';

const PAGE = 'POST /public/references/page';
const page = {
  organisation: 'Northfield Foundation',
  referee: 'Bronwen Achebe',
  candidate: 'Tegan Gill',
  job: 'Digital inclusion project worker',
  linkEndsAt: '2027-01-12T10:00:00.000Z',
  timeZone: 'Europe/London',
  questions: ['How do you know them, and for how long?', 'Would you work with them again?'],
};

async function open(browser: Page, more: Record<string, Handler> = {}) {
  const sent = await stubApi(browser, {
    [PAGE]: { status: 200, body: page },
    'POST /public/references/answers': { status: 200, body: { given: true } },
    'POST /public/references/refusal': { status: 200, body: { declined: true } },
    ...more,
  });
  await browser.goto('/northfield/reference#token=fcf_a-made-up-key');
  await expect(browser.getByText(/^Loading/)).toHaveCount(0);
  return sent;
}

const heading = (browser: Page, name: string) => browser.getByRole('heading', { level: 1, name });
const press = (browser: Page, name: string) => browser.getByRole('button', { name }).click();

const states = [
  {
    name: 'the questions',
    open: async (browser: Page) => {
      await open(browser);
      await expect(heading(browser, 'Give a reference for Tegan Gill')).toBeVisible();
    },
  },
  {
    name: 'an empty reference',
    open: async (browser: Page) => {
      await open(browser);
      await press(browser, 'Send my reference');
      await expect(browser.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: 'saying no',
    open: async (browser: Page) => {
      await open(browser);
      await press(browser, 'I cannot give a reference');
      await expect(browser.getByRole('button', { name: 'Tell them I cannot' })).toBeVisible();
    },
  },
  {
    name: 'a reference that was sent',
    open: async (browser: Page) => {
      await open(browser);
      await browser.getByLabel(/^How do you know them/).fill('I was their manager.');
      await press(browser, 'Send my reference');
      await expect(heading(browser, 'Thank you for your reference')).toBeFocused();
    },
  },
  {
    name: 'a link that has stopped working',
    open: async (browser: Page) => {
      await open(browser, { [PAGE]: problem(404, 'Not found.') });
      await expect(heading(browser, 'This link does not work any more')).toBeVisible();
    },
  },
  {
    name: 'a link that stopped working while they wrote',
    open: async (browser: Page) => {
      await open(browser, { 'POST /public/references/answers': problem(404, 'Not found.') });
      const box = browser.getByLabel(/^How do you know them/);
      await box.fill('I was their manager.');
      await press(browser, 'Send my reference');
      await expect(browser.getByText('Your link has stopped working')).toBeVisible();
      await expect(box).toHaveValue('I was their manager.');
      await expect(browser.getByRole('button', { name: 'Send my reference' })).toHaveCount(0);
    },
  },
];

const GRANT = 'POST /public/applicant-references';

async function openGrant(browser: Page) {
  const { candidate, job, ...shared } = page;
  await stubApi(browser, {
    [`${GRANT}/page`]: {
      status: 200,
      body: {
        ...shared,
        applicant: candidate,
        programme: job,
        named: true,
        project: 'A weekly lunch club in the village hall.',
      },
    },
    [`${GRANT}/answers`]: { status: 200, body: { given: true } },
  });
  await browser.goto('/northfield/applicant-reference#token=fcg_a-made-up-key');
  await expect(heading(browser, 'Give a reference for Tegan Gill')).toBeVisible();
}

states.push({ name: 'the questions about a grant applicant', open: openGrant });

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const state of states) {
      test(`@a11y a referee’s page: ${state.name} has no axe violations`, async ({ page }) => {
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}

test('a referee’s key leaves the address at once, and nobody is asked who is signed in', async ({
  page: browser,
}) => {
  const sent = await open(browser);
  await expect(browser).toHaveURL(/\/northfield\/reference$/);
  // The development server runs each effect twice, so the read may be sent twice there.
  expect(new Set(sent.map(({ key }) => key))).toEqual(new Set([PAGE]));
});
