// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a funder funds, read by somebody who has not signed in (ADR 0071).

import {
  fundingSchema,
  publicStoryPageSchema,
  publicStoryReadSchema,
} from '@pixel-scientists/engage/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, signedOut, stubApi } from '../testing/api.ts';
import { ok } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';
import { opening } from './parts.tsx';
import { amountWords, yearWords } from './words.ts';

setUpPortalTests();

const PROGRAMME = '8a1f3c5e-2b4d-4e6a-9c7b-0d1e2f3a4b5c';
const STORY = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const PICTURE = '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a';
const FUNDING = 'GET /public/tenants/northfield/funding?page=1';
const STORIES = 'GET /public/tenants/northfield/stories?page=1';
const ONE = `GET /public/tenants/northfield/stories/${STORY}`;

const page = {
  funder: 'Northfield Foundation',
  heading: 'Where our money goes',
  introduction: 'We back people close to home.',
  showsStories: true,
  showsAwards: true,
  showsAmounts: true,
  yearStartMonth: 4,
  found: 41,
  recipients: 38,
  amounts: [{ currency: 'GBP', amountMinor: 25_000_000 }],
  programmes: [{ id: PROGRAMME, title: 'Culture Fund', awards: 41 }],
  years: [{ year: 2026, awards: 41 }],
  awards: [
    {
      recipient: 'Harbour Choir',
      programme: 'Culture Fund',
      round: 'Autumn 2026',
      awardedOn: '2026-10-01',
      amountMinor: 500_000,
      currency: 'GBP',
    },
    {
      recipient: null,
      programme: 'Culture Fund',
      round: 'Autumn 2026',
      awardedOn: '2026-09-28',
      amountMinor: null,
      currency: null,
    },
  ],
};
const story = {
  id: STORY,
  title: 'A harbour that sings again',
  body: 'The choir came back.\n\nNow it has a waiting list.',
  publishedAt: '2026-11-05T10:00:00.000Z',
  pictures: [
    {
      id: PICTURE,
      altText: 'A choir on a harbour wall',
      caption: 'The first evening.',
      credit: 'Ffion Synthetic',
    },
  ],
};

const funding = (change: object | null = {}) =>
  ok(fundingSchema.parse({ page: change === null ? null : { ...page, ...change } }));
const stories = (...list: (typeof story)[]) =>
  ok(publicStoryPageSchema.parse({ heading: page.heading, found: list.length, stories: list }));
const heading = (name: string, level = 1) => screen.findByRole('heading', { level, name });

describe('the way in', () => {
  it('is on the front page, by the funder’s own heading, once the page is published', async () => {
    stubApi({ 'GET /auth/session': signedOut, [FUNDING]: funding() });
    openPortal('/northfield');
    const link = await screen.findByRole('link', { name: 'Where our money goes' });
    expect(link.getAttribute('href')).toBe('/northfield/what-we-fund');
  });

  it('is not there while nothing is published', async () => {
    stubApi({ 'GET /auth/session': signedOut, [FUNDING]: funding(null) });
    openPortal('/northfield');
    expect(await screen.findByRole('link', { name: 'See open grants' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Where our money goes' })).toBeNull();
  });
});

describe('what the funder funds', () => {
  it('lists awards and stories, and never names a person', async () => {
    stubApi({
      'GET /auth/session': signedOut,
      [FUNDING]: funding(),
      [STORIES]: stories(story),
    });
    openPortal('/northfield/what-we-fund');

    expect(await heading('Where our money goes')).toBeTruthy();
    expect(screen.getByText('41 awards to 38 organisations, £250,000 in all.')).toBeTruthy();
    const [first, second] = within(screen.getByRole('list', { name: 'Awards' })).getAllByRole(
      'listitem',
    );
    expect(first?.textContent).toContain('Harbour Choir');
    expect(first?.textContent).toContain('£5,000');
    expect(second?.textContent).toContain('An individual');
    expect(second?.textContent).not.toContain('£');
    expect(await heading('A harbour that sings again', 3)).toBeTruthy();
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Older' }).getAttribute('href')).toBe(
      '/northfield/what-we-fund?page=2',
    );
  });

  it('is narrowed by programme and year, and can be cleared', async () => {
    const user = userEvent.setup();
    const NARROW = `GET /public/tenants/northfield/funding?programme=${PROGRAMME}&year=2026&page=1`;
    stubApi({
      'GET /auth/session': signedOut,
      [FUNDING]: funding(),
      [STORIES]: stories(story),
      [NARROW]: funding({ found: 0, recipients: 0, amounts: [], awards: [] }),
    });
    openPortal('/northfield/what-we-fund');

    await user.selectOptions(await screen.findByLabelText('Programme'), 'Culture Fund (41)');
    await user.selectOptions(screen.getByLabelText('Year'), 'April 2026 to March 2027 (41)');
    await user.click(screen.getByRole('button', { name: 'Show awards' }));

    expect(await screen.findByText('No awards match. Try fewer filters.')).toBeTruthy();
    // Somebody looking for an award is not made to scroll past the stories.
    expect(screen.queryByRole('heading', { name: 'Stories' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Clear' }));
    expect(await heading('Stories', 2)).toBeTruthy();
  });

  it('is not found until it is published', async () => {
    stubApi({ 'GET /auth/session': signedOut, [FUNDING]: funding(null) });
    openPortal('/northfield/what-we-fund');
    expect(await screen.findByRole('heading', { level: 1, name: /not found/i })).toBeTruthy();
  });

  it('still lists the awards when the stories cannot be read', async () => {
    stubApi({
      'GET /auth/session': signedOut,
      [FUNDING]: funding(),
      [STORIES]: problem(503, 'Try again in a minute.'),
    });
    openPortal('/northfield/what-we-fund');
    expect(await screen.findByText('Harbour Choir')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Stories' })).toBeNull();
  });
});

describe('a story', () => {
  it('is read whole, with what each picture shows and who took it', async () => {
    stubApi({
      'GET /auth/session': signedOut,
      [ONE]: ok(publicStoryReadSchema.parse({ heading: page.heading, story })),
    });
    openPortal(`/northfield/what-we-fund/stories/${STORY}`);

    expect(await heading('A harbour that sings again')).toBeTruthy();
    expect(screen.getByText(/Now it has a waiting list\./)).toBeTruthy();
    const shown = screen.getByRole('img', { name: 'A choir on a harbour wall' });
    expect(shown.getAttribute('src')).toBe(
      `/api/public/tenants/northfield/stories/${STORY}/pictures/${PICTURE}`,
    );
    expect(screen.getByText('The first evening. Picture: Ffion Synthetic')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Where our money goes' })).toBeTruthy();
  });

  it('says a story that is not there may have been taken down, and leads to the others', async () => {
    stubApi({
      'GET /auth/session': signedOut,
      [ONE]: problem(404, 'We could not find what you asked for.'),
    });
    openPortal(`/northfield/what-we-fund/stories/${STORY}`);
    expect(await heading('Story')).toBeTruthy();
    expect(
      screen.getByText('This story is not on this site now. It may have been taken down.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the stories' }).getAttribute('href')).toBe(
      '/northfield/what-we-fund/stories',
    );
    expect(screen.queryByRole('heading', { name: /not found/i })).toBeNull();
  });

  it('starts on a list with whole words', () => {
    expect(opening('Short and sweet.')).toBe('Short and sweet.');
    expect(opening('One two three four', 10)).toBe('One two…');
  });
});

describe('the words on the page', () => {
  it('name a year the way the funder counts it', () => {
    expect(yearWords(2026, 1)).toBe('2026');
    expect(yearWords(2026, 4)).toBe('April 2026 to March 2027');
  });

  it('leave out an amount in a currency Fairfold does not know', () => {
    expect(amountWords(500_000, 'GBP')).toBe('£5,000');
    expect(amountWords(500_000, 'XXX')).toBeNull();
    expect(amountWords(null, 'GBP')).toBeNull();
  });
});
