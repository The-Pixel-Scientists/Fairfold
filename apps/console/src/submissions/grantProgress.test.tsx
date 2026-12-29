// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { ids, manager, ok, uuid } from './fixtures.ts';

setUpConsoleTests();

const checks = {
  reports_late: 0,
  payments_late: 0,
  conditions_late: 0,
  risks_high: 0,
  past_end: 0,
  reports_to_read: 0,
};

const report = (answer: object | null = null) => ({
  title: 'Year 1 report',
  sentAt: '2027-01-02T09:00:00.000Z',
  asked: true,
  answer,
});

const row = (n: number, change: object = {}) => ({
  id: uuid(500 + n),
  organisation: { id: uuid(600 + n), name: `Grantee ${String(n)}` },
  programme: { id: ids.programme, title: 'Community Fund' },
  round: { id: ids.round, title: 'Autumn 2026' },
  officer: null,
  currency: 'GBP',
  awardMinor: 1_000_000,
  paidMinor: 400_000,
  startsOn: null,
  endsOn: '2027-09-30',
  checks,
  lateReport: null,
  sentBack: null,
  rating: { rating: 'green', reasons: [], byHand: false },
  latestReport: null,
  ...change,
});

const QUESTION = 'Is the work on track?';
const PROGRESS = 'GET /console/grant-progress';

const progress = (answer: object | null = null) => ({
  today: '2027-02-01',
  questions: [QUESTION],
  grants: [
    row(1, {
      checks: { ...checks, reports_late: 2, risks_high: 1 },
      lateReport: { title: 'Mid-year', dueOn: '2027-01-24', sentBackAt: null, reminders: 1 },
      rating: { rating: 'red', reasons: ['2 reports are late, by 30 days'], byHand: false },
      latestReport: report(answer),
    }),
    row(2, { latestReport: report() }),
    row(3),
  ],
});

const rows = () =>
  within(screen.getByRole('table', { name: 'Live grants' }))
    .getAllByRole('row')
    .slice(1);

describe('how grants are doing', () => {
  it('counts what needs attention, lists every live grant and narrows to one check', async () => {
    const user = userEvent.setup();
    stubApi({ ...manager(), [PROGRESS]: ok(progress()) });
    openConsole('/northfield/grant-progress');

    await screen.findByRole('table', { name: 'Live grants' });
    expect(screen.getByRole('group', { name: 'Live grants at a glance' }).textContent).toBe(
      'Live grants3Need attention133% of live grantsSomething late1A report or a paymentNothing outstanding2Up to date today',
    );
    expect(rows()).toHaveLength(3);
    expect(rows()[0]?.textContent).toContain(
      '2 reports late“Mid-year”, 8 days late. 1 reminder sent.High risk open',
    );
    expect(rows()[0]?.textContent).toContain('Red2 reports are late, by 30 days');
    expect(rows()[0]?.textContent).toContain('40%of £10,000');
    expect(rows()[1]?.textContent).toContain('Nothing2 January 2027Year 1 report');

    // A check nothing has is not a link.
    expect(screen.queryByRole('link', { name: 'Late payments' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Late reports' }));
    await waitFor(() => {
      expect(rows()).toHaveLength(1);
    });
    expect(window.location.search).toBe('?check=reports_late');
  });

  it('shows one answer beside every grant, and counts the answers', async () => {
    const user = userEvent.setup();
    stubApi({
      ...manager(),
      [PROGRESS]: ok(progress()),
      [`${PROGRESS}?question=${encodeURIComponent(QUESTION)}`]: ok(
        progress({ kind: 'chosen', words: ['No, behind'] }),
      ),
    });
    openConsole('/northfield/grant-progress');

    await user.selectOptions(await screen.findByLabelText('Show the answer to'), QUESTION);
    await screen.findByRole('button', { name: /^Latest answer/ });
    expect(rows()[0]?.textContent).toContain('No, behind2 January 2027');
    expect(rows()[1]?.textContent).toContain('Not answered');
    expect(rows()[2]?.textContent).toContain('No report yet');
    expect(
      screen.getByRole('region', { name: 'What grantees last reported' }).textContent,
    ).toContain('1 of 3 grants have answered this.');
  });

  it('says so when no grant is live', async () => {
    stubApi({
      ...manager(),
      [PROGRESS]: ok({ today: '2027-02-01', questions: [], grants: [] }),
    });
    openConsole('/northfield/grant-progress');
    expect(await screen.findByRole('heading', { name: 'No grants are live' })).toBeTruthy();
  });
});
