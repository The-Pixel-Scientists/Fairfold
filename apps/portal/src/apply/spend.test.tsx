// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee's spending against its budget: a table with each line's agreed
// amount, a box for what was spent and what is left, grouped by year when
// the budget runs over more than one, a running total, the date the
// spending is up to, the check before saving, the save, the history of
// spending reports, and a closed grant shown without boxes.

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
  work: { startsOn: null, endsOn: null },
  agreedStart: null as string | null,
  history: [],
});

const report = (periodEnd: string, actualMinor: number) => ({
  periodEnd,
  reportedAt: `${periodEnd}T16:00:00.000Z`,
  replacedFrom: null as string | null,
  actualMinor,
  committedMinor: 2_000_000,
  lines: [{ category: 'Staff', year: 2027, quarter: null, committedMinor: 2_000_000, actualMinor }],
});

function open(path: string, answer: object, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(submitted).handlers,
    [`GET /portal/applications/${APPLICATION_ID}/conversations`]: ok({
      conversations: [],
      unreadCount: 0,
    }),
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

    const staff = await screen.findByRole('textbox', { name: /Spent so far on Staff, 2027/ });
    await user.type(staff, 'lots');
    await user.click(screen.getByRole('button', { name: 'Save your spending' }));
    expect(
      await screen.findByText('Enter the amount spent on Staff, 2027, such as 1250 or 1250.50.', {
        selector: 'a',
      }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === `PUT ${route}`)).toBe(false);

    await user.clear(staff);
    await user.type(staff, '12500.50');
    expect(screen.getByText('£12,500.50', { selector: 'strong' })).toBeTruthy();
    await user.clear(screen.getByRole('textbox', { name: 'Day' }));
    await user.type(screen.getByRole('textbox', { name: 'Day' }), '30');
    await user.clear(screen.getByRole('textbox', { name: 'Month' }));
    await user.type(screen.getByRole('textbox', { name: 'Month' }), '11');
    await user.clear(screen.getByRole('textbox', { name: 'Year' }));
    await user.type(screen.getByRole('textbox', { name: 'Year' }), '2026');
    await user.click(screen.getByRole('button', { name: 'Save your spending' }));

    expect(
      await screen.findByText(
        'Your spending up to 30 November 2026 is saved. The funder can see it.',
      ),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${route}`)?.body).toEqual({
      lines: [
        { id: line(1).id, actualMinor: 1_250_050 },
        { id: line(2).id, actualMinor: null },
      ],
      periodEnd: '2026-11-30',
    });
  });

  it('refuses a date in the future before sending anything', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/spend`, spend([line(1)]));
    await user.clear(await screen.findByRole('textbox', { name: 'Year' }));
    await user.type(screen.getByRole('textbox', { name: 'Year' }), '2999');
    await user.click(screen.getByRole('button', { name: 'Save your spending' }));
    expect(
      await screen.findByText(
        'Enter the date your spending is up to, such as 30 11 2026. It cannot be in the future.',
        { selector: 'a' },
      ),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === `PUT ${route}`)).toBe(false);
  });

  const enterDate = async (user: ReturnType<typeof userEvent.setup>, ...parts: string[]) => {
    for (const [index, name] of ['Day', 'Month', 'Year'].entries()) {
      const part = await screen.findByRole('textbox', { name });
      await user.clear(part);
      await user.type(part, parts[index] ?? '');
    }
  };

  it('refuses a date before the grant starts', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/spend`, { ...spend([line(1)]), agreedStart: '2026-04-07' });
    await enterDate(user, '1', '6', '2019');
    await user.click(screen.getByRole('button', { name: 'Save your spending' }));
    expect(
      await screen.findByText('Enter a date on or after 7 April 2026, when the grant starts.', {
        selector: 'a',
      }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === `PUT ${route}`)).toBe(false);
  });

  it('says that a second save for one date replaces the first', async () => {
    const user = userEvent.setup();
    open(`${home}/spend`, {
      ...spend([line(1, { actualMinor: 900_000 })]),
      history: [
        { ...report('2026-10-31', 300_000), replacedFrom: '2026-10-31T09:00:00.000Z' },
        report('2026-11-30', 900_000),
      ],
    });
    await enterDate(user, '30', '11', '2026');
    expect(
      screen.getByText(/^You have already reported £9,000 up to 30 November 2026\./),
    ).toBeTruthy();
    expect(screen.getByText('Replaced one first sent 31 October 2026')).toBeTruthy();
  });

  it('says that a report for an earlier date leaves the spending so far as it is', async () => {
    const user = userEvent.setup();
    const now = {
      ...spend([line(1, { actualMinor: 900_000 })]),
      history: [report('2026-11-30', 900_000)],
    };
    open(`${home}/spend`, now, {
      [`PUT ${route}`]: ok({ ...now, history: [report('2026-10-31', 300_000), ...now.history] }),
    });
    await enterDate(user, '31', '10', '2026');
    expect(screen.getByText(/^Your latest report is up to 30 November 2026\./)).toBeTruthy();
    const staff = screen.getByRole<HTMLInputElement>('textbox', { name: /Spent so far on Staff/ });
    await user.clear(staff);
    await user.type(staff, '3000');
    await user.click(screen.getByRole('button', { name: 'Save your spending' }));

    expect(await screen.findByText(/^Your spending up to 31 October 2026 is saved\./)).toBeTruthy();
    expect(staff.value.replace(/\D/g, '')).toMatch(/^9000/);
  });

  it('groups a budget over more than one year, with a total for each year', async () => {
    open(`${home}/spend`, spend([line(1), line(2, { year: 2028, actualMinor: 600_000 })]));
    expect(await screen.findByRole('columnheader', { name: '2027' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '2028' })).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: '2028 in all' })).toBeTruthy();
    // The line and its year are both over; the budget as a whole is not.
    expect(screen.getAllByText('£1,000 over')).toHaveLength(2);
  });

  it('names the organisation, not the programme, as the one spending', async () => {
    open(`${home}/spend`, spend([line(1)]));
    expect(
      await screen.findByText(/^What Eastmere Community Garden has spent on each line/),
    ).toBeTruthy();
  });

  it('shows the spending reports so far, latest first, with the change since the one before', async () => {
    open(`${home}/spend`, {
      ...spend([line(1, { actualMinor: 900_000 })]),
      history: [report('2026-10-31', 300_000), report('2026-11-30', 900_000)],
    });
    expect(
      await screen.findByRole('figure', { name: 'Spent so far, against the plan' }),
    ).toBeTruthy();
    const rows = screen.getAllByRole('row').map((row) => row.textContent);
    expect(rows.findIndex((text) => text.startsWith('30 November 2026'))).toBeLessThan(
      rows.findIndex((text) => text.startsWith('31 October 2026')),
    );
    expect(screen.getByText('+£6,000')).toBeTruthy();
    expect(screen.getByText('30 November 2026: Spent £9,000')).toBeTruthy();
  });

  it('shows a closed grant’s spending with nothing to change', async () => {
    open(`${home}/spend`, spend([line(1, { actualMinor: 1_900_000 })], true));
    expect(
      await screen.findByText('This grant is closed, so its spending can no longer change.'),
    ).toBeTruthy();
    expect(screen.getAllByText('£19,000').length).toBeGreaterThan(0);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save your spending' })).toBeNull();
  });
});
