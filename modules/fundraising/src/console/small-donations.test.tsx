// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Claims on small cash donations, and the receipts donors are emailed.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  fundraisingMessages,
  type FundraisingSettingsInput,
  type Letter,
  type SmallDonations,
  type SmallYear,
} from '../contracts/index.ts';
import {
  ada,
  claim,
  CLAIM,
  claimer,
  formReads,
  fundraiser,
  GIFT,
  gift,
  LETTER,
  ok,
  open,
  session,
  settings,
  staff,
  stubFetch,
  TODAY,
} from './harness.test.tsx';

const PAGE = '/fundraising/gift-aid/small-donations';
const put = `PUT /gift-aid-claims/${CLAIM}/small-donations`;

const year = (change: Partial<SmallYear> = {}): SmallYear => ({
  taxYear: 2026,
  startsOn: '2026-04-06',
  endsOn: '2027-04-05',
  claimBy: '2029-04-05',
  gifts: 40,
  eligibleMinor: 60_000,
  unbankedGifts: 0,
  unbankedMinor: 0,
  giftAidMinor: 5_000,
  limitMinor: 50_000,
  claimedMinor: 0,
  draftMinor: 0,
  canClaimMinor: 50_000,
  taxMinor: 12_500,
  ...change,
});

const small = (change: Partial<SmallDonations> = {}): SmallDonations => ({
  on: true,
  draft: { id: CLAIM, number: 7, updatedAt: '2026-12-01T09:00:00.000Z' },
  years: [
    year(),
    year({ taxYear: 2025, claimBy: '2028-04-05', canClaimMinor: 0, taxMinor: 0, eligibleMinor: 0 }),
  ],
  ...change,
});

const history = { events: [], nextCursor: null };

describe('small cash donations', () => {
  it('show the working for each tax year, and go on the claim being made up', async () => {
    const sent = stubFetch({
      'GET /small-donations': ok(small()),
      [put]: ok(claim()),
      [`GET /gift-aid-claims/${CLAIM}`]: ok(
        claim({
          smallMinor: 50_000,
          small: [{ taxYear: 2026, gifts: 34, donationsMinor: 50_000, givenBackMinor: 0 }],
        }),
      ),
      [`GET /gift-aid-claims/${CLAIM}/history`]: ok(history),
    });
    open(PAGE, claimer);
    const row = await screen.findByRole('row', { name: /2026 to 2027/ });
    expect(row.textContent).toContain('claim by 5 April 2029');
    for (const amount of ['£600', '£50', '£500', '£125 from HMRC']) {
      expect(row.textContent).toContain(amount);
    }
    // There is nothing to claim for the other year, so it cannot be chosen.
    expect(screen.queryByLabelText('Choose 2025 to 2026')).toBeNull();
    await userEvent.click(within(row).getByLabelText('Choose 2026 to 2027'));
    expect(screen.getByText('£125 from HMRC on the tax years chosen')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Put them on claim 7' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Claim 7' })).toBeTruthy();
    expect(sent.to(put)).toEqual([{ taxYears: [2026] }]);
    expect(
      screen.getByText(/^Enter £500 of small donations for the tax year 2026 to 2027/),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Choose the tax years' }).getAttribute('href')).toBe(
      PAGE,
    );
  });

  it('stay chosen when somebody else has chosen since, and go on at a second press', async () => {
    let tries = 0;
    const sent = stubFetch({
      'GET /small-donations': ok(small()),
      [put]: () => {
        tries += 1;
        return tries === 1
          ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } }
          : ok(claim());
      },
      [`GET /gift-aid-claims/${CLAIM}`]: ok(claim()),
      [`GET /gift-aid-claims/${CLAIM}/history`]: ok(history),
    });
    open(PAGE, claimer);
    const choice = await screen.findByLabelText<HTMLInputElement>('Choose 2026 to 2027');
    await userEvent.click(choice);
    await userEvent.click(screen.getByRole('button', { name: 'Put them on claim 7' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(choice.checked).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Put them on claim 7' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Claim 7' })).toBeTruthy();
    expect(sent.to(put)).toEqual([{ taxYears: [2026] }, { taxYears: [2026] }]);
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader)),
    ).toEqual(['2026-12-01T09:00:00.000Z', null]);
  });

  it('come off the claim again when no year is chosen', async () => {
    const sent = stubFetch({
      'GET /small-donations': ok(small({ years: [year({ draftMinor: 50_000 })] })),
      [put]: ok(claim()),
      [`GET /gift-aid-claims/${CLAIM}`]: ok(claim()),
      [`GET /gift-aid-claims/${CLAIM}/history`]: ok(history),
    });
    open(PAGE, claimer);
    const chosen = await screen.findByLabelText<HTMLInputElement>('Choose 2026 to 2027');
    expect(chosen.checked).toBe(true);
    await userEvent.click(chosen);
    await userEvent.click(screen.getByRole('button', { name: 'Put them on claim 7' }));
    await waitFor(() => {
      expect(sent.to(put)).toEqual([{ taxYears: [] }]);
    });
  });

  it('start a claim of their own where none is being made up, and say what is not banked', async () => {
    stubFetch({
      'GET /small-donations': ok(
        small({ draft: null, years: [year({ unbankedGifts: 2, unbankedMinor: 1_500 })] }),
      ),
    });
    open(PAGE, claimer);
    expect(await screen.findByText('2 donations not paid in yet')).toBeTruthy();
    expect(screen.getByText('£15 more to pay in')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Start a claim' }));
    expect(screen.getByRole('dialog', { name: 'Start a claim' })).toBeTruthy();
  });

  it('can be read, and not claimed on, by someone who does not make claims', async () => {
    stubFetch({ 'GET /small-donations': ok(small()) });
    open(PAGE, session());
    expect(await screen.findByText('You cannot claim on these')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /claim/i })).toBeNull();
  });

  it('point to the settings while they are switched off', async () => {
    stubFetch({ 'GET /small-donations': ok(small({ on: false, years: [], draft: null })) });
    open(PAGE, fundraiser);
    expect(
      (await screen.findByRole('link', { name: 'Switch it on in settings' })).getAttribute('href'),
    ).toBe('/fundraising/settings');
  });

  it('alone on a claim need no schedule', async () => {
    stubFetch({
      [`GET /gift-aid-claims/${CLAIM}`]: ok(
        claim({
          gifts: 0,
          donors: 0,
          donationsMinor: 0,
          adjustmentMinor: 0,
          firstGiftOn: null,
          smallMinor: 19_000,
          taxMinor: 4_750,
          small: [
            { taxYear: 2026, gifts: 9, donationsMinor: 20_000, givenBackMinor: 0 },
            { taxYear: 2025, gifts: 0, donationsMinor: 0, givenBackMinor: 1_000 },
          ],
          lines: [],
          linesTotal: 0,
        }),
      ),
      [`GET /gift-aid-claims/${CLAIM}/history`]: ok(history),
    });
    open(`/fundraising/gift-aid/claims/${CLAIM}`, claimer);
    expect(
      await screen.findByText('Enter £2.50 as claimed too much before on small donations.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download the gifts' })).toBeNull();
    expect(screen.queryByText(/for the tax year 2025 to 2026/)).toBeNull();
  });

  it('are named on the page of a gift they were claimed on', async () => {
    stubFetch({
      [`GET /gifts/${GIFT}`]: ok(
        gift({
          donor: null,
          amountMinor: 40_000,
          aid: 'small',
          taxMinor: null,
          smallClaims: [{ id: CLAIM, number: 7, amountMinor: 25_000 }],
        }),
      ),
      [`GET /gifts/${GIFT}/history`]: ok(history),
    });
    open(`/fundraising/gifts/${GIFT}`, claimer);
    const link = await screen.findByRole('link', { name: 'claim 7' });
    expect(link.parentElement?.textContent).toBe('£250 on claim 7');
  });
});

describe('the settings for small donations and receipts', () => {
  it('are saved each by itself', async () => {
    const sent = stubFetch({
      ...formReads,
      'PUT /fundraising-settings': (body) =>
        ok({ ...(body as FundraisingSettingsInput), updatedAt: '2026-12-02T09:00:00.000Z' }),
    });
    open('/fundraising/settings', fundraiser);
    await userEvent.click(await screen.findByLabelText('We claim on small donations'));
    const many = screen.getByRole('group', { name: /^Those that hold many people’s donations/ });
    await userEvent.click(within(many).getByLabelText('Cash'));
    await userEvent.click(screen.getByRole('button', { name: 'Save small donations' }));
    expect(await screen.findByText('Small donations saved.')).toBeTruthy();

    await userEvent.click(screen.getByLabelText('The receipt is the thank-you too'));
    await userEvent.click(screen.getByRole('button', { name: 'Save receipts' }));
    expect(await screen.findByText('Receipts saved.')).toBeTruthy();
    const [first, second] = sent.to('PUT /fundraising-settings') as FundraisingSettingsInput[];
    expect(first?.smallDonations).toEqual({ on: true, methods: ['cash'], collections: ['cash'] });
    expect(first?.receipts).toEqual(settings.receipts);
    expect(second?.receipts).toEqual({ templateKey: null, thanks: true });
  });

  it('offer only a letter that can be a receipt, and keep it one', async () => {
    const own = {
      key: 'our_receipt',
      name: 'Our receipt',
      subject: 'Your gift',
      body: 'We received {{gifts}}. {{organisation}}',
    };
    const other = { ...own, key: 'no_receipt', name: 'Not a receipt', body: 'Thank you!' };
    const sent = stubFetch({
      ...formReads,
      'GET /fundraising-settings': ok({
        ...settings,
        letters: [own, other],
        receipts: { templateKey: own.key, thanks: false },
      }),
    });
    open('/fundraising/settings', fundraiser);
    const letter = await screen.findByLabelText<HTMLSelectElement>(/^Letter to send/);
    expect(letter.value).toBe(own.key);
    expect([...letter.options].map(({ text }) => text)).toEqual([
      'Fairfold’s receipt',
      'Our receipt',
    ]);
    expect(screen.queryByRole('button', { name: /^Take out.*Our receipt/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Change\s*Our receipt$/ }));
    const dialog = within(screen.getByRole('dialog'));
    const body = dialog.getByLabelText('Letter');
    await userEvent.clear(body);
    await userEvent.type(body, 'Thank you!');
    await userEvent.click(dialog.getByRole('button', { name: 'Save letter' }));
    expect((await dialog.findAllByText(fundraisingMessages.receiptLetter)).length).toBe(2);
    expect(sent.to('PUT /fundraising-settings')).toEqual([]);
  });
});

describe('a receipt', () => {
  it('shows on the gift with whether it went', async () => {
    stubFetch({
      [`GET /gifts/${GIFT}`]: ok(
        gift({
          letters: [
            { id: LETTER, way: 'email', status: 'failed', receipt: true, sentOn: '2026-12-11' },
          ],
        }),
      ),
      [`GET /gifts/${GIFT}/history`]: ok(history),
    });
    open(`/fundraising/gifts/${GIFT}`, fundraiser);
    const link = await screen.findByRole('link', { name: 'Receipt by email, 11 December 2026' });
    expect(link.closest('li')?.textContent).toContain('Email failed');
  });

  it('that did not go is not offered as a donor to thank again', async () => {
    const letter: Letter = {
      id: LETTER,
      donor: ada,
      way: 'email',
      status: 'failed',
      subject: 'Your gift to Northfield Foundation',
      sentOn: TODAY,
      gifts: 1,
      receipt: true,
      by: staff,
      person: ada.name,
      createdAt: '2026-12-22T10:00:00.000Z',
      body: 'This is a receipt.',
      thankedFor: [{ id: GIFT, amountMinor: 5_000, currency: 'GBP', receivedOn: '2026-12-10' }],
    };
    stubFetch({ [`GET /supporter-letters/${LETTER}`]: ok(letter) });
    open(`/fundraising/letters/${LETTER}`, fundraiser);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Receipt to Ada Morgan' }),
    ).toBeTruthy();
    expect(screen.getByText('This did not go')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Thank them again' })).toBeNull();
  });
});
