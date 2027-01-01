// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Ratings and scorecards on the screen (ADRs 0126 and 0127): the scorecard's
// figures open the register with the same filters, a grant says why it has
// its rating and takes one set by hand, and the thresholds are the
// organisation's own.

import { ratingRuleMessages, shippedRules } from '@pixel-scientists/grants/contracts';
import type { Scorecard } from '@pixel-scientists/grants/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { SESSION } from '../programme/fixtures.ts';
import { ids, manager, ok, uuid } from './fixtures.ts';

setUpConsoleTests();

const rules = { ...shippedRules, updatedAt: null };

const row = (
  id: string | null,
  title: string,
  change: Partial<Scorecard['all']> = {},
): Scorecard['all'] => ({
  id,
  title,
  live: 10,
  awardedMinor: 10_000_000,
  paidMinor: 5_000_000,
  rating: 'red',
  counts: { red: 2, amber: 1, green: 6, none: 1 },
  measures: [
    {
      measure: 'on_track',
      rating: 'amber',
      value: 67,
      words: '6 of 9 grants',
      before: { value: 80, when: '3 months ago' },
    },
    {
      measure: 'reports_on_time',
      rating: 'red',
      value: 50,
      words: '3 of 6 reports',
      before: null,
    },
    {
      measure: 'payments_on_time',
      rating: 'green',
      value: 100,
      words: '4 of 4 payments',
      before: null,
    },
    {
      measure: 'spending',
      rating: null,
      value: null,
      words: 'None reported yet',
      before: null,
    },
  ],
  checks: [
    { check: 'reports', checked: 6, amber: 1, red: 2 },
    { check: 'payments', checked: 4, amber: 0, red: 0 },
    { check: 'risks', checked: 0, amber: 0, red: 0 },
  ],
  ...change,
});

const fund = row(ids.programme, 'Community Fund');
const prize = row(uuid(900), 'Another Prize', {
  live: 1,
  rating: null,
  counts: { red: 0, amber: 0, green: 0, none: 1 },
  checks: fund.checks.map((one) => ({ ...one, checked: 0, amber: 0, red: 0 })),
});

const scorecard: Scorecard = {
  today: '2026-12-29',
  currency: 'GBP',
  missingRates: [],
  all: row(null, 'Every programme', { live: 11 }),
  programmes: [prize, fund],
  months: [
    { day: '2026-11-30', red: 1, amber: 1, green: 7, none: 1 },
    { day: '2026-12-29', red: 2, amber: 1, green: 6, none: 2 },
  ],
};

const register = {
  currency: 'GBP',
  missingRates: [],
  totals: {
    grants: 1,
    live: 1,
    awardedMinor: 1_000_000,
    paidMinor: 0,
    remainingMinor: 1_000_000,
    dueSoonMinor: 0,
    reportsLate: 1,
  },
  grants: [
    {
      id: uuid(501),
      organisation: { id: uuid(601), name: 'Riverside Lunch Club' },
      programme: { id: ids.programme, title: 'Community Fund' },
      round: { id: ids.round, title: 'Autumn 2026' },
      status: 'live',
      currency: 'GBP',
      awardMinor: 1_000_000,
      paidMinor: 0,
      remainingMinor: 1_000_000,
      nextPayment: null,
      nextReport: null,
      reportsLate: 1,
      officer: null,
      decidedAt: '2026-01-20T10:00:00.000Z',
      rating: { rating: 'red', reasons: ['1 report is 45 days late'], byHand: false },
      custom: {},
    },
  ],
  page: 1,
  pages: 1,
  programmes: [{ id: ids.programme, title: 'Community Fund' }],
  fields: [],
};

const RULES = 'GET /console/rating-rules';

const reads = {
  ...manager(),
  'GET /console/scorecard': ok(scorecard),
  [RULES]: ok(rules),
  'GET /console/grants?status=live&sort=rating': ok(register),
};

const hrefOf = (link: HTMLElement) => link.getAttribute('href');

describe('the scorecard', () => {
  it('puts every programme side by side, reddest first, and opens the grants behind a figure', async () => {
    stubApi(reads);
    openConsole('/northfield/scorecard');

    const headline = await screen.findByRole('group', { name: 'Live grants by rating' });
    expect(headline.textContent).toContain('Up from 1 at the end of November');
    expect(hrefOf(within(headline).getByRole('link', { name: '2 grants rated red' }))).toBe(
      '/northfield/grants?status=live&rating=red',
    );

    const table = screen.getByRole('table', { name: /^Each programme/ });
    const [, first, second, last] = within(table).getAllByRole('row');
    expect(first?.textContent).toContain('Community Fund');
    expect(second?.textContent).toContain('Another Prize');
    expect(last?.textContent).toContain('Every programme');
    const cells = within(first as HTMLElement);
    expect(first?.textContent).toContain('3 months ago: 80%');
    expect(hrefOf(cells.getByRole('link', { name: '50%, Reports on time, Community Fund' }))).toBe(
      `/northfield/grants?measure=reports_on_time&programme=${ids.programme}`,
    );
    expect(cells.getByRole('link', { name: '2 red, Community Fund' })).toBeTruthy();
    // Nothing was late behind 100%, so there is no list to open.
    expect(cells.queryByRole('link', { name: /^100%/ })).toBeNull();

    const map = screen.getByRole('table', { name: /^Live grants that each check finds/ });
    const cell = within(map).getByRole('link', { name: '3 of 6, Reports, Community Fund' });
    expect(hrefOf(cell)).toBe(
      `/northfield/grants?status=live&check=reports&programme=${ids.programme}`,
    );
    expect(within(map).getAllByText('Nothing to check').length).toBeGreaterThan(0);

    const reddest = await screen.findByRole('table', { name: 'The reddest live grants' });
    expect(reddest.textContent).toContain('1 report is 45 days late');
  });

  it('shows an analyst the figures, and leads only to how grants are doing', async () => {
    // Nothing else is stubbed, so asking for the register or the thresholds would fail.
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['analyst'] })),
      'GET /console/scorecard': ok(scorecard),
    });
    openConsole('/northfield/scorecard');

    const headline = await screen.findByRole('group', { name: 'Live grants by rating' });
    expect(hrefOf(within(headline).getByRole('link', { name: '2 grants rated red' }))).toBe(
      '/northfield/grant-progress?rating=red',
    );
    const table = screen.getByRole('table', { name: /^Each programme/ });
    expect(hrefOf(within(table).getByRole('link', { name: '67%, On track, Community Fund' }))).toBe(
      `/northfield/grant-progress?sort=rating&programme=${ids.programme}`,
    );
    expect(within(table).queryByRole('link', { name: /^50%/ })).toBeNull();
    expect(table.textContent).toContain('Community Fund');
    expect(within(table).queryByRole('link', { name: 'Community Fund' })).toBeNull();

    const map = screen.getByRole('table', { name: /^Live grants that each check finds/ });
    expect(within(map).queryAllByRole('link')).toEqual([]);
    expect(map.textContent).toContain('3 of 6');
    expect(screen.queryByRole('heading', { name: 'Look at these first' })).toBeNull();

    const outside = within(screen.getByRole('main'))
      .getAllByRole('link')
      .map(hrefOf)
      .filter((href) => !href?.startsWith('/northfield/grant-progress'));
    expect(outside).toEqual([]);
  });

  it('is closed to a reviewer', async () => {
    stubApi({ [SESSION]: ok(consoleSession({ roles: ['reviewer'] })) });
    openConsole('/northfield/scorecard');
    expect(await screen.findByText('You cannot view this page')).toBeTruthy();
  });

  it('says what to expect before a grant is live', async () => {
    const none = {
      live: 0,
      rating: null,
      counts: { red: 0, amber: 0, green: 0, none: 0 },
      measures: [],
      checks: [],
    };
    stubApi({
      ...reads,
      'GET /console/scorecard': ok({
        ...scorecard,
        all: row(null, 'Every programme', none),
        programmes: [],
      }),
    });
    openConsole('/northfield/scorecard');
    expect(await screen.findByRole('heading', { name: 'No grants are live' })).toBeTruthy();
  });

  it('shows one programme’s figures beside its thresholds', async () => {
    stubApi({
      ...reads,
      [`GET /console/scorecard?programme=${ids.programme}`]: ok({
        ...scorecard,
        all: { ...fund, id: null, title: 'Every programme' },
        programmes: [fund],
      }),
      [`GET /console/grants?status=live&sort=rating&programme=${ids.programme}`]: ok(register),
    });
    openConsole(`/northfield/programmes/${ids.programme}/scorecard`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Community Fund: scorecard' }),
    ).toBeTruthy();
    const running = screen.getByRole('region', { name: 'How it is running' });
    expect(running.textContent).toContain('Amber below 85%, red below 70%');
    expect(
      hrefOf(
        within(screen.getByRole('region', { name: 'Where grants are off track' })).getByRole(
          'link',
          { name: 'Reports' },
        ),
      ),
    ).toBe(`/northfield/grants?status=live&check=reports&programme=${ids.programme}`);
  });

  it('has a tab and a way up only for the pages the reader may open (#1193)', async () => {
    const as = async (permissions: string[]) => {
      cleanup();
      stubApi({
        ...reads,
        [SESSION]: ok({ ...consoleSession(), permissions }),
        [`GET /console/scorecard?programme=${ids.programme}`]: ok({
          ...scorecard,
          all: { ...fund, id: null, title: 'Every programme' },
          programmes: [fund],
        }),
        [`GET /console/grants?status=live&sort=rating&programme=${ids.programme}`]: ok(register),
      });
      openConsole(`/northfield/programmes/${ids.programme}/scorecard`);
      // Once it has loaded, the way up names the programme.
      await screen.findByRole('heading', { level: 1, name: `${fund.title}: scorecard` });
      const links = (name: string) =>
        screen
          .queryAllByRole('navigation', { name })
          .flatMap((nav) => within(nav).queryAllByRole('link'))
          .map((link) => link.textContent);
      return [links('Programme sections'), links('Breadcrumb')];
    };
    const [read, manage, progress] = [
      'grants.applications.read',
      'grants.programmes.manage',
      'grants.progress.read',
    ];
    expect(await as([read, progress])).toEqual([['Dashboard', 'Scorecard'], []]);
    expect(await as([read, manage, progress])).toEqual([
      ['Overview', 'Dashboard', 'Scorecard'],
      ['Programmes', fund.title],
    ]);
  });

  it('says it is not theirs to somebody who may not see how grants are doing, not to try again (#1193)', async () => {
    stubApi({
      ...reads,
      [SESSION]: ok({ ...consoleSession(), permissions: ['grants.applications.read'] }),
    });
    openConsole(`/northfield/programmes/${ids.programme}/scorecard`);
    expect(await screen.findByText('You cannot view this page')).toBeTruthy();
  });
});

describe('the register opened from a figure', () => {
  it('says which grants these are, and gives the way back to them all', async () => {
    stubApi({ ...reads, 'GET /console/grants?status=live&check=reports': ok(register) });
    openConsole('/northfield/grants?status=live&check=reports');
    expect(await screen.findByText('Grants red or amber on reports')).toBeTruthy();
    expect(hrefOf(screen.getByRole('link', { name: 'Show every grant' }))).toBe(
      '/northfield/grants?status=live',
    );
    const table = screen.getByRole('table', { name: 'Grants' });
    expect(within(table).getByText('1 report is 45 days late')).toBeTruthy();
  });
});

describe('the thresholds', () => {
  it('are saved as typed, and refused with the problem beside its box', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...reads,
      'PUT /console/rating-rules': (body) =>
        ok({ ...(body as object), updatedAt: '2026-12-29T18:00:00.000Z' }),
    });
    openConsole('/northfield/rating-rules');

    const red = await screen.findByLabelText(/Red from.*Reports/);
    await user.clear(red);
    await user.type(red, '1');
    await user.click(screen.getByRole('button', { name: 'Save the thresholds' }));
    expect(screen.getAllByText(ratingRuleMessages.redAfterAmber).length).toBeGreaterThan(0);
    await user.clear(red);
    await user.type(red, '14');
    await user.click(screen.getByRole('checkbox', { name: 'Risks' }));
    await user.click(screen.getByRole('button', { name: 'Save the thresholds' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === 'PUT /console/rating-rules')?.body).toEqual({
        checks: {
          ...shippedRules.checks,
          reports: { on: true, amber: 1, red: 14 },
          risks: { ...shippedRules.checks.risks, on: false },
        },
        measures: shippedRules.measures,
      });
    });
  });
});
