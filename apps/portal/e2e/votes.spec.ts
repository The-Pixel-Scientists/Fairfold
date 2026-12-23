// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A community vote's public page (ADR 0068): axe checks of each state at
// desktop width, at 320 px wide, at 200% zoom (ADR 0006) and in the dark
// scheme, and what a voter does there, with the API's answers stubbed. In
// portal-production they run under the production content security policy.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { stubApi } from './auth-api.ts';
import type { Handler } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';

const VOTE = '3a5c7e9b-1d2f-4a4b-8c6d-0e1f2a3b4c5d';
const PUBLIC = `/public/tenants/northfield/votes/${VOTE}`;
const ADDRESS = `/northfield/votes/${VOTE}`;
const CODE = 'K7QM-3XRW-9TBE';
const TITLE = 'Harbour Pot: you decide';
const option = (n: number, title: string, costMinor: number | null = null) => ({
  id: `00000000-0000-4000-8000-00000000000${String(n)}`,
  title,
  summary: `What ${title.toLowerCase()} would do, and who it is for.`,
  costMinor,
  goesForward: null as boolean | null,
});
const options = [
  option(1, 'Hot breakfasts on the quay'),
  option(2, 'A library that comes to you'),
  option(3, 'Lights for the skate park'),
];

const vote = {
  funder: 'Northfield Foundation',
  title: TITLE,
  introduction: 'We have £15,000 for small projects this winter.',
  eligibility: 'I live in Northfield and I am 14 or over.',
  kind: 'several',
  maxChoices: 2 as number | null,
  budgetMinor: null as number | null,
  currency: 'GBP',
  opensAt: '2026-12-01T09:00:00.000Z',
  closesAt: '2027-01-15T17:00:00.000Z',
  timeZone: 'Europe/London',
  signUp: true,
  asksPostcode: true,
  state: 'open',
  options,
  results: null as unknown,
  outcomeNote: null as string | null,
};

const published = {
  ...vote,
  state: 'published',
  options: options.map((each, index) => ({ ...each, goesForward: index < 2 })),
  results: {
    ballots: 187,
    voters: 412,
    options: options.map(({ id }, index) => ({
      optionId: id,
      votes: 120 - index * 30,
      score: 120 - index * 30,
      place: index + 1,
      tied: false,
    })),
  },
  outcomeNote: 'Thank you to everybody who voted.',
};

const stub = (page: Page, change: object = {}, more: Record<string, Handler> = {}) =>
  stubApi(page, {
    [`GET ${PUBLIC}`]: { status: 200, body: { ...vote, ...change } },
    [`POST ${PUBLIC}/voter`]: { status: 200, body: { voter: 'ready' } },
    [`POST ${PUBLIC}/sign-up`]: { status: 200, body: { asked: true } },
    [`POST ${PUBLIC}/ballot`]: { status: 200, body: { cast: true } },
    ...more,
  });

async function openPage(page: Page, change: object = {}, hash = '') {
  await stub(page, change);
  await page.goto(`${ADDRESS}${hash}`);
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  await expect(page.getByText(/^(Loading|Checking)/)).toHaveCount(0);
}

async function openBallot(page: Page, change: object = {}) {
  await openPage(page, change, `#${CODE}`);
  await expect(page.getByRole('heading', { level: 2, name: 'Your vote' })).toBeFocused();
}

const states = [
  { name: 'an open vote', open: (page: Page) => openPage(page) },
  {
    name: 'a sign-up with a problem',
    open: async (page: Page) => {
      await openPage(page);
      await page.getByRole('button', { name: 'Email me a link' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: 'a ballot of one choice',
    open: (page: Page) => openBallot(page, { kind: 'one', maxChoices: null }),
  },
  { name: 'a ballot of several choices', open: (page: Page) => openBallot(page) },
  {
    name: 'a ranked ballot part way through',
    open: async (page: Page) => {
      await openBallot(page, { kind: 'ranked', maxChoices: 3 });
      await page
        .getByRole('button', { name: `Make it number 1 (${options[1]?.title ?? ''})` })
        .click();
      await page
        .getByRole('button', { name: `Make it number 2 (${options[0]?.title ?? ''})` })
        .click();
    },
  },
  {
    name: 'a budget ballot that is over',
    open: async (page: Page) => {
      await openBallot(page, {
        kind: 'budget',
        maxChoices: null,
        budgetMinor: 700_000,
        options: options.map((each) => ({ ...each, costMinor: 400_000 })),
      });
      for (const box of (await page.getByRole('checkbox').all()).slice(0, 2)) await box.check();
      await page.getByRole('button', { name: 'Check my vote' }).click();
      await expect(page.getByText(/over the £7,000 budget/).first()).toBeVisible();
    },
  },
  {
    name: 'a vote to check',
    open: async (page: Page) => {
      await openBallot(page);
      await page.getByRole('checkbox').first().check();
      await page.getByRole('button', { name: 'Check my vote' }).click();
      await expect(page.getByRole('heading', { name: 'Check your vote' })).toBeFocused();
    },
  },
  { name: 'a vote not open yet', open: (page: Page) => openPage(page, { state: 'upcoming' }) },
  { name: 'published results', open: (page: Page) => openPage(page, published) },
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

test.describe('a voter', () => {
  test('casts one ballot with a link, whose key leaves the address at once', async ({ page }) => {
    const sent = await stub(page, { kind: 'ranked', maxChoices: 2 });
    await page.goto(`${ADDRESS}#${CODE}`);
    await expect(page.getByRole('heading', { level: 2, name: 'Your vote' })).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`${VOTE}$`));

    await page
      .getByRole('button', { name: `Make it number 1 (${options[2]?.title ?? ''})` })
      .click();
    await expect(page.getByText('Your order, with 1 of up to 2 chosen.')).toBeFocused();
    await page
      .getByRole('button', { name: `Make it number 2 (${options[0]?.title ?? ''})` })
      .click();
    await page.getByRole('button', { name: `Move up ${options[0]?.title ?? ''}` }).click();
    await page.getByRole('button', { name: 'Check my vote' }).click();
    await page.getByRole('button', { name: 'Cast my vote' }).click();

    await expect(page.getByRole('heading', { name: 'Your vote is cast' })).toBeFocused();
    expect(sent.find(({ key }) => key === `POST ${PUBLIC}/ballot`)?.body).toEqual({
      key: CODE,
      choices: [options[0]?.id, options[2]?.id],
    });
    // The page asks nobody who is signed in: a ballot is never tied to an account.
    expect(sent.map(({ key }) => key)).not.toContain('GET /auth/session');
  });

  test('is told when a code has been used, and can try another', async ({ page }) => {
    await stub(page, {}, { [`POST ${PUBLIC}/voter`]: { status: 200, body: { voter: 'voted' } } });
    await page.goto(ADDRESS);
    await page.getByRole('textbox', { name: 'Your voting code' }).fill('k7qm 3xrw 9tbe');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText(/already been used to vote/).first()).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Your voting code' })).toBeVisible();
  });
});
