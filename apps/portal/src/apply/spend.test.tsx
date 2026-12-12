// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee's spending against its budget: each line with its plan, a box
// for what was spent, the check before saving, the save, and a closed grant
// shown without boxes.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const route = `/portal/applications/${APPLICATION_ID}/spend`;
const submitted = application({ status: 'submitted', submittedAt: '2026-10-21T12:00:00.000Z' });

const line = (n: number, change: object = {}) => ({
  id: `00000000-0000-4000-8000-00000000090${String(n)}`,
  category: n === 1 ? 'Staff' : 'Equipment',
  year: 2027,
  quarter: null,
  plannedMinor: n === 1 ? 2_000_000 : 500_000,
  contractedMinor: null,
  actualMinor: null,
  ...change,
});

const spend = (lines: object[], closed = false) => ({
  currency: 'GBP',
  lines,
  totals: {
    plannedMinor: 2_500_000,
    contractedMinor: 2_500_000,
    actualMinor: 0,
    underspendMinor: 0,
  },
  closed,
});

function open(path: string, answer: object, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(submitted).handlers,
    [`GET /portal/applications/${APPLICATION_ID}/messages`]: ok({ messages: [], unreadCount: 0 }),
    [`GET /portal/applications/${APPLICATION_ID}/progress-reports`]: ok({ reports: [] }),
    [`GET /portal/applications/${APPLICATION_ID}/agreement`]: ok({
      currency: 'GBP',
      awardMinor: 2_500_000,
      agreement: null,
      conditions: [],
      payments: [],
      closed: false,
    }),
    [`GET ${route}`]: ok(answer),
    ...extra,
  });
  openPortal(path);
  return sent;
}

describe('the spending page', () => {
  it('saves what was spent on each line, in pence, after checking each box', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/spend`, spend([line(1), line(2)]), {
      [`PUT ${route}`]: ok(spend([line(1, { actualMinor: 1_250_050 }), line(2)])),
    });

    const staff = await screen.findByRole('textbox', { name: /Spent so far on Staff/ });
    await user.type(staff, 'lots');
    await user.click(screen.getByRole('button', { name: 'Save your spending' }));
    expect(
      await screen.findByText('Enter the amount spent on Staff, such as 1250 or 1250.50.', {
        selector: 'a',
      }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === `PUT ${route}`)).toBe(false);

    await user.clear(staff);
    await user.type(staff, '12500.50');
    await user.click(screen.getByRole('button', { name: 'Save your spending' }));

    expect(await screen.findByText('Your spending is saved. The funder can see it.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${route}`)?.body).toEqual({
      lines: [
        { id: line(1).id, actualMinor: 1_250_050 },
        { id: line(2).id, actualMinor: null },
      ],
    });
  });

  it('shows a closed grant’s spending with nothing to change', async () => {
    open(`${home}/spend`, spend([line(1, { actualMinor: 1_900_000 })], true));
    expect(await screen.findByText('Spent £19,000.')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save your spending' })).toBeNull();
  });

  it('is linked from the application once there is a budget to report against', async () => {
    open(home, spend([line(1)]));
    expect(await screen.findByRole('link', { name: 'Your spending' })).toBeTruthy();
  });
});
