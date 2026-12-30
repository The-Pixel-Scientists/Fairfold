// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The countries an applicant gives where the round asks for them: their
// place in the task list and on the check page, the page that takes them,
// and the read-only page once submitted.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import {
  APPLICATION_ID,
  application,
  applicationServer,
  attachment,
  completeAnswers,
} from '../testing/apply.ts';
import type { Changes } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const route = `/portal/applications/${APPLICATION_ID}/countries`;

const eligible: Changes = { answers: completeAnswers, eligibility: { status: 'eligible' } };

const countries = (change: object = {}) => ({
  request: 'required',
  canChange: true,
  work: [],
  benefit: [],
  ...change,
});

function open(path: string, start: Changes, extra: Record<string, Reply | (() => Reply)> = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(application(start), [attachment()]).handlers,
    ...extra,
  });
  openPortal(path);
  return sent;
}

describe('the countries in the task list', () => {
  it('are not there for a round that asks for none', async () => {
    open(home, eligible);
    const list = await screen.findByRole('list', { name: 'Application sections' });
    expect(within(list).queryByText('Countries')).toBeNull();
  });

  it('link to the countries page, and wait for both lists where they are required', async () => {
    open(home, { ...eligible, countries: { request: 'required', work: 1, benefit: 0 } });
    const list = await screen.findByRole('list', { name: 'Application sections' });
    const item = within(list).getAllByRole('listitem').at(-1);
    expect(item?.textContent).toBe(
      'CountriesSay where the work happens and which countries benefit.Not started',
    );
    expect(item?.querySelector('a')?.getAttribute('href')).toBe(`${home}/countries`);
  });
});

describe('the countries page', () => {
  it('adds a country to each list, saves both, and goes back to the application', async () => {
    const user = userEvent.setup();
    const sent = open(
      `${home}/countries`,
      { ...eligible, countries: { request: 'required', work: 0, benefit: 0 } },
      {
        [`GET ${route}`]: ok(countries()),
        [`PUT ${route}`]: ok(countries({ work: ['KE'], benefit: ['UG'] })),
      },
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'Countries' })).toBeTruthy();
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Add a country to where the work happens' }),
      'KE',
    );
    await user.click(screen.getByRole('button', { name: /^Add ?to where the work happens$/ }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Add a country to who benefits' }),
      'UG',
    );
    await user.click(screen.getByRole('button', { name: /^Add ?to who benefits$/ }));
    expect(screen.getByRole('button', { name: /^Remove ?Kenya$/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save countries' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Your application' })).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${route}`)?.body).toEqual({
      work: ['KE'],
      benefit: ['UG'],
    });
  });

  it('keeps focus in the list when a country is removed from it', async () => {
    const user = userEvent.setup();
    open(
      `${home}/countries`,
      { ...eligible, countries: { request: 'required', work: 2, benefit: 0 } },
      { [`GET ${route}`]: ok(countries({ work: ['KE', 'UG'] })) },
    );

    await user.click(await screen.findByRole('button', { name: /^Remove ?Kenya$/ }));

    expect(screen.queryByRole('button', { name: /^Remove ?Kenya$/ })).toBeNull();
    expect(screen.getByText('Kenya removed')).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Add a country to where the work happens' }),
    );
  });

  it('saves a country that was chosen but not yet added', async () => {
    const user = userEvent.setup();
    const sent = open(
      `${home}/countries`,
      { ...eligible, countries: { request: 'required', work: 0, benefit: 0 } },
      {
        [`GET ${route}`]: ok(countries({ work: ['KE'] })),
        [`PUT ${route}`]: ok(countries({ work: ['KE'], benefit: ['UG'] })),
      },
    );

    // The person picks a country and goes straight to "Save countries".
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Add a country to who benefits' }),
      'UG',
    );
    await user.click(screen.getByRole('button', { name: 'Save countries' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Your application' })).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${route}`)?.body).toEqual({
      work: ['KE'],
      benefit: ['UG'],
    });
  });

  it('reads the countries back, with nothing to change, once the application is sent', async () => {
    open(
      `${home}/countries`,
      { status: 'submitted', submittedAt: '2026-10-21T12:00:00.000Z' },
      { [`GET ${route}`]: ok(countries({ canChange: false, work: ['KE'], benefit: ['KE'] })) },
    );

    expect(await screen.findByRole('heading', { level: 2, name: 'Who benefits' })).toBeTruthy();
    expect(screen.getAllByText('Kenya')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Save countries' })).toBeNull();
    expect(screen.getByText(/Your application has been sent/)).toBeTruthy();
  });

  it('says why a draft cannot change them once its round stops asking', async () => {
    open(`${home}/countries`, eligible, {
      [`GET ${route}`]: ok(
        countries({ request: 'none', canChange: false, work: ['KE'], benefit: [] }),
      ),
    });

    expect(await screen.findByText(/This round no longer asks for countries/)).toBeTruthy();
    expect(screen.queryByText(/has been sent/)).toBeNull();
  });
});

describe('the countries on the check page', () => {
  it('hold up sending where they are required and a list is empty', async () => {
    open(`${home}/check`, { ...eligible, countries: { request: 'required', work: 1, benefit: 0 } });

    const fix = await screen.findByRole('link', {
      name: 'Countries: Add at least one country where the work happens and one that benefits before you submit.',
    });
    expect(fix.getAttribute('href')).toBe(`${home}/countries`);
    expect(screen.queryByRole('button', { name: 'Submit application' })).toBeNull();
  });

  it('say that none were added and that they can be left out, where the round lets them be', async () => {
    open(`${home}/check`, { ...eligible, countries: { request: 'optional', work: 0, benefit: 0 } });

    expect(
      await screen.findByText('You have not added any countries. You can leave this out.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Submit application' })).toBeTruthy();
  });

  it('say how many each list has, and let the application go', async () => {
    open(`${home}/check`, { ...eligible, countries: { request: 'required', work: 2, benefit: 1 } });

    expect(
      await screen.findByText('Where the work happens: 2 countries. Who benefits: 1 country.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Submit application' })).toBeTruthy();
  });
});
