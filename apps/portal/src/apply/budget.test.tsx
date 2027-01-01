// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The project budget an applicant gives where the round asks for one: its
// place in the task list and on the check page, the page that takes it, what
// it refuses before anything is sent, and the read-only page once submitted.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { changedSince, openedAts, stubApi } from '../testing/api.ts';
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
const route = `/portal/applications/${APPLICATION_ID}/budget`;

const eligible: Changes = { answers: completeAnswers, eligibility: { status: 'eligible' } };

const budget = (change: object = {}) => ({
  request: 'required',
  canChange: true,
  currency: 'GBP',
  lines: [],
  totalMinor: 0,
  ...change,
});

const staff = { category: 'Staff', year: 2027, quarter: null, plannedMinor: 1_200_000 };

function open(path: string, start: Changes, extra: Record<string, Reply | (() => Reply)> = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(application(start), [attachment()]).handlers,
    ...extra,
  });
  openPortal(path);
  return sent;
}

describe('the project budget in the task list', () => {
  it('is not there for a round that asks for none', async () => {
    open(home, eligible);
    const list = await screen.findByRole('list', { name: 'Application sections' });
    expect(within(list).queryByText('Project budget')).toBeNull();
  });

  it('waits until the applicant can apply', async () => {
    open(home, { budget: { request: 'required', lines: 0 } });
    const waiting = await screen.findByRole('list', { name: 'Application sections' });
    expect(within(waiting).getAllByRole('listitem').at(-1)?.textContent).toBe(
      'Project budgetCheck you can apply first.Cannot start yet',
    );
  });

  it('links to the budget page and says a budget that may be left out is done', async () => {
    open(home, { ...eligible, budget: { request: 'optional', lines: 0 } });
    const list = await screen.findByRole('list', { name: 'Application sections' });
    const item = within(list).getAllByRole('listitem').at(-1);
    expect(item?.textContent).toBe(
      'Project budgetYou can leave this out, or add what you plan to spend.Completed',
    );
    expect(item?.querySelector('a')?.getAttribute('href')).toBe(`${home}/budget`);
  });
});

describe('the project budget page', () => {
  it('saves the lines typed, in pence, and goes back to the application', async () => {
    const user = userEvent.setup();
    const sent = open(
      `${home}/budget`,
      { ...eligible, budget: { request: 'required', lines: 0 } },
      {
        [`GET ${route}`]: ok(budget()),
        [`PUT ${route}`]: ok(budget({ lines: [staff], totalMinor: 1_200_000 })),
      },
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'Project budget' })).toBeTruthy();
    expect(
      await screen.findByText(/You need at least one line before you can send your application\./),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add a line' }));
    await user.type(screen.getByRole('textbox', { name: /^What the money is for/ }), 'Staff');
    const year = screen.getByRole('textbox', { name: /^Year/ });
    await user.clear(year);
    await user.type(year, '2027');
    await user.type(screen.getByRole('textbox', { name: /^Amount/ }), '12000');
    expect(screen.getByText('£12,000')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save budget' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Your application' })).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${route}`)?.body).toEqual({ lines: [staff] });
  });

  it('keeps what was typed when the budget has changed elsewhere, and saves it when asked again', async () => {
    const user = userEvent.setup();
    const updatedAt = '2026-10-20T09:00:00.000Z';
    let saves = 0;
    const sent = open(
      `${home}/budget`,
      { ...eligible, budget: { request: 'required', lines: 1 } },
      {
        [`GET ${route}`]: ok(budget({ lines: [staff], totalMinor: 1_200_000, updatedAt })),
        [`PUT ${route}`]: () => ((saves += 1) === 1 ? changedSince : ok(budget())),
      },
    );
    const what = await screen.findByRole('textbox', { name: /^What the money is for/ });
    await user.clear(what);
    await user.type(what, 'Youth workers');
    await user.click(screen.getByRole('button', { name: 'Save budget' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This has been changed since you opened it');
    expect((what as HTMLInputElement).value).toBe('Youth workers');

    await user.click(screen.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Your application' })).toBeTruthy();
    expect(openedAts(`PUT ${route}`)).toEqual([updatedAt, null]);
    expect(sent.filter(({ key }) => key === `PUT ${route}`).at(-1)?.body).toEqual({
      lines: [{ ...staff, category: 'Youth workers' }],
    });
  });

  it('says what is wrong with a line beside its box, and sends nothing', async () => {
    const user = userEvent.setup();
    const sent = open(
      `${home}/budget`,
      { ...eligible, budget: { request: 'optional', lines: 0 } },
      { [`GET ${route}`]: ok(budget({ request: 'optional' })) },
    );

    await user.click(await screen.findByRole('button', { name: 'Add a line' }));
    await user.click(screen.getByRole('button', { name: 'Save budget' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Enter a category, such as Staff or Equipment.');
    expect(alert.textContent).toContain('Enter an amount, such as 2500 or 2500.50.');
    expect(alert.querySelector('a')?.getAttribute('href')).toBe('#line-0-category');
    expect(sent.some(({ key }) => key.startsWith('PUT'))).toBe(false);
  });

  it('reads the budget back, with nothing to change, once the application is sent', async () => {
    open(
      `${home}/budget`,
      { status: 'submitted', submittedAt: '2026-10-21T12:00:00.000Z' },
      {
        [`GET ${route}`]: ok(budget({ canChange: false, lines: [staff], totalMinor: 1_200_000 })),
      },
    );

    const table = await screen.findByRole('table', { name: 'Your project budget' });
    expect(within(table).getByRole('rowheader', { name: 'Staff' })).toBeTruthy();
    expect(within(table).getAllByText('£12,000')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Save budget' })).toBeNull();
  });
});

describe('the project budget on the check page', () => {
  it('holds up sending where it is required and empty, with a link to add it', async () => {
    open(`${home}/check`, { ...eligible, budget: { request: 'required', lines: 0 } });

    const fix = await screen.findByRole('link', {
      name: 'Project budget: Add your project budget before you submit.',
    });
    expect(fix.getAttribute('href')).toBe(`${home}/budget`);
    expect(screen.queryByRole('button', { name: 'Submit application' })).toBeNull();
  });

  it('says that none was added and that it can be left out, where the round lets it be', async () => {
    open(`${home}/check`, { ...eligible, budget: { request: 'optional', lines: 0 } });

    expect(
      await screen.findByText('You have not added a budget. You can leave this out.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Submit application' })).toBeTruthy();
  });

  it('says how many lines it has, and lets the application go, once it has one', async () => {
    open(`${home}/check`, { ...eligible, budget: { request: 'required', lines: 2 } });

    expect(await screen.findByText('Your budget has 2 lines.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Submit application' })).toBeTruthy();
  });
});
