// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Checking which open grants fit, before signing in: what is asked, what each
// grant answers as the visitor goes, and that nothing they type is sent.

import {
  publicRoundCheckListSchema,
  publicRoundListSchema,
} from '@pixel-scientists/grants/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { problem, signedOut, stubApi } from '../testing/api.ts';
import { ok } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const HALLS = '8a1f3c5e-2b4d-4e6a-9c7b-0d1e2f3a4b5c';
const ARTISTS = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const LIST = 'GET /public/tenants/northfield/rounds';
const CHECKS = 'GET /public/tenants/northfield/round-checks';

const aRound = (id: string, title: string, least: number, most: number) => ({
  id,
  title: 'Round 1',
  programme: { title, summary: 'Grants for synthetic test groups.' },
  opensAt: '2027-01-04T09:00:00Z',
  closesAt: '2027-01-14T17:00:00Z',
  timeZone: 'Europe/London',
  awardMinimum: { amountMinor: least * 100, currency: 'GBP' },
  awardMaximum: { amountMinor: most * 100, currency: 'GBP' },
  eligibility: [],
});
const yesNo = (stops: boolean) => [
  { label: 'Yes', stops },
  { label: 'No', stops: !stops },
];
const rounds = publicRoundListSchema.parse({
  rounds: [
    aRound(HALLS, 'Village halls', 5_000, 25_000),
    aRound(ARTISTS, 'New artists', 500, 2_000),
  ],
});
const checks = publicRoundCheckListSchema.parse({
  checks: [
    {
      roundId: HALLS,
      applicants: 'organisations',
      area: { words: 'The North East', postcodes: ['NE', 'DH1'] },
      questions: [
        {
          label: 'Do you own the hall?',
          explanation: 'You need to own the hall.',
          answers: yesNo(false),
        },
        {
          label: 'Have we funded you this year?',
          explanation: 'We fund each group once a year.',
          answers: yesNo(true),
        },
      ],
    },
    {
      roundId: ARTISTS,
      applicants: 'individuals',
      area: { words: '', postcodes: [] },
      questions: [
        {
          label: 'Have we funded you this year?',
          explanation: 'We fund each artist once a year.',
          answers: yesNo(true),
        },
      ],
    },
  ],
});

const open = () => {
  stubApi({ 'GET /auth/session': signedOut, [LIST]: ok(rounds), [CHECKS]: ok(checks) });
  openPortal('/northfield/which-grant');
  return screen.findByRole('heading', { level: 1, name: 'Check which grants fit you' });
};
/** The sentence that counts the verdicts, which is read out as it changes. */
const summary = () =>
  within(screen.getByRole('region', { name: 'How each grant fits' })).getByRole('status');
const card = (name: string) => {
  const found = screen.getByRole('heading', { level: 3, name }).closest('li');
  if (found === null) throw new Error('Not in a list.');
  return within(found);
};
const choose = (user: ReturnType<typeof userEvent.setup>, question: RegExp, answer: string) =>
  user.click(
    within(screen.getByRole('group', { name: question })).getByRole('radio', { name: answer }),
  );

describe('checking which grants fit', () => {
  it('asks each question once, says whose it is, and answers as the visitor goes', async () => {
    const user = userEvent.setup();
    await open();
    expect(
      screen.getByText(/^We don’t see your answers\. They go when you close or reload this page/),
    ).toBeTruthy();
    expect(screen.getAllByRole('group', { name: /Have we funded you this year/ })).toHaveLength(1);
    expect(screen.getByText('For Village halls')).toBeTruthy();
    expect(summary().textContent).toBe('2 need more answers.');
    expect(card('Village halls').getByText('4 more answers needed')).toBeTruthy();

    await choose(
      user,
      /Who would be applying/,
      'An organisation, such as a charity or a community group',
    );
    expect(card('New artists').getByText('Not a fit')).toBeTruthy();
    expect(
      card('New artists').getByText(
        'It is for people applying for themselves, not for organisations.',
      ),
    ).toBeTruthy();

    await user.type(screen.getByRole('textbox', { name: /postcode/ }), 'ne1 4lp');
    await choose(user, /Do you own the hall/, 'Yes');
    await choose(user, /Have we funded you this year/, 'No');
    expect(card('Village halls').getByText('Looks like a fit')).toBeTruthy();
    expect(summary().textContent).toBe('1 looks like a fit, 1 is not a fit.');

    await user.type(screen.getByRole('textbox', { name: /How much do you need/ }), '30000');
    expect(card('Village halls').getByText('The most you can ask for is £25,000.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Clear my answers' }));
    expect(summary().textContent).toBe('2 need more answers.');
    expect(screen.getByRole('textbox', { name: /How much do you need/ })).toHaveProperty(
      'value',
      '',
    );
  });

  it('gives the funder’s own words for a stop, and for a place it does not fund', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(screen.getByRole('textbox', { name: /postcode/ }), 'LS1');
    await choose(user, /Do you own the hall/, 'No');
    expect(card('Village halls').getByText('You need to own the hall.')).toBeTruthy();
    expect(
      card('Village halls').getByText('Your postcode is outside the area it funds: The North East'),
    ).toBeTruthy();
  });

  it('says what is wrong with an amount or a postcode only once the box is left', async () => {
    const user = userEvent.setup();
    await open();
    const postcode = screen.getByRole('textbox', { name: /postcode/ });
    await user.type(postcode, 'Leeds');
    const wrong = 'Enter a UK postcode, or the first half of one, like NE1.';
    expect(screen.queryByText(wrong)).toBeNull();
    await user.type(screen.getByRole('textbox', { name: /How much do you need/ }), 'lots');
    expect(screen.getByText(wrong)).toBeTruthy();
    await user.tab();
    expect(screen.getByText('Enter an amount in numbers, like 5,000.')).toBeTruthy();
  });

  it.each(['£5k', '-5', '0'])('never calls it a fit while the amount says %s', async (typed) => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('radio', { name: 'A person, applying for themselves' }));
    await choose(user, /Have we funded you this year/, 'No');
    expect(card('New artists').getByText('Looks like a fit')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: /How much do you need/ }), typed);
    expect(card('New artists').getByText('1 more answer needed')).toBeTruthy();
    expect(card('New artists').queryByRole('link', { name: /apply/i })).toBeNull();
  });

  it('asks only what the grants for that kind of applicant ask', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('radio', { name: 'A person, applying for themselves' }));
    expect(screen.queryByRole('group', { name: /Do you own the hall/ })).toBeNull();
    expect(screen.queryByRole('textbox', { name: /postcode/ })).toBeNull();
    expect(screen.getByRole('group', { name: /Have we funded you this year/ })).toBeTruthy();
  });

  it('leads from a grant that fits to applying, and keeps the answers for coming back', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('radio', { name: 'A person, applying for themselves' }));
    await choose(user, /Have we funded you this year/, 'No');
    const fits = card('New artists');
    expect(fits.getByRole('link', { name: /^Sign in to apply/ }).getAttribute('href')).toContain(
      encodeURIComponent(`/programmes/${ARTISTS}`),
    );
    expect(card('Village halls').queryByRole('link', { name: /apply/i })).toBeNull();

    await user.click(fits.getByRole('link', { name: /^Read more/ }));
    await waitFor(() => {
      expect(window.location.pathname).toContain(ARTISTS);
    });
    window.history.back();
    await screen.findByRole('heading', { level: 3, name: 'New artists' });
    expect(card('New artists').getByText('Looks like a fit')).toBeTruthy();
    expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/individuals|funded/i);
  });

  it('sends nothing the visitor types, and keeps none of it', async () => {
    const user = userEvent.setup();
    await open();
    const before = vi.mocked(fetch).mock.calls.length;
    await user.type(screen.getByRole('textbox', { name: /postcode/ }), 'NE1 4LP');
    await choose(user, /Do you own the hall/, 'Yes');
    expect(vi.mocked(fetch).mock.calls).toHaveLength(before);
    expect(window.location.href).not.toMatch(/ne1/i);
    expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/ne1/i);
  });

  it('says there is nothing to check when nothing is open', async () => {
    stubApi({
      'GET /auth/session': signedOut,
      [LIST]: problem(404, 'Not found.'),
      [CHECKS]: problem(404, 'Not found.'),
    });
    openPortal('/northfield/which-grant');
    expect(
      await screen.findByRole('heading', { name: 'There are no open grants at the moment' }),
    ).toBeTruthy();
  });
});
