// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, stubFetch } from '../harness.test.tsx';
import { parseCountries } from './RiskSettingsPage.tsx';

const APPLICATION = id(3);
const ORGANISATION = id(1);
const stamp = '2026-12-01T10:00:00.000Z';

afterEach(() => {
  vi.unstubAllGlobals();
});

const rules = {
  countryFlagAt: 60,
  countryAction: 'Add the enhanced controls checklist',
  countrySource: 'Synthetic index 2026',
  countries: [{ countryCode: 'NG', score: 72 }],
  sizePercent: 50,
  sizeAction: 'Legal entity review',
  reportsShown: true,
  checkValidMonths: 12,
  checkWarningDays: 30,
  updatedAt: stamp,
};

describe('parsing a pasted country list', () => {
  it('reads names or codes, and turns round an index where higher is safer', () => {
    expect(parseCountries('Nigeria, 25\nGB,80\n\n', true)).toEqual({
      countries: [
        { countryCode: 'NG', score: 75 },
        { countryCode: 'GB', score: 20 },
      ],
    });
  });

  it('names the first line that is wrong', () => {
    expect(parseCountries('GB, 10\nAtlantis, 4', false)).toEqual({
      problem: 'Line 2: name a country, or give its two-letter code.',
    });
    expect(parseCountries('GB, 101', false)).toEqual({
      problem: 'Line 1: give a whole number score from 0 to 100 after a comma.',
    });
    expect(parseCountries('GB, 1\nUnited Kingdom, 2', false)).toEqual({
      problem: 'Line 2: United Kingdom is listed twice.',
    });
  });
});

describe('risk on an application', () => {
  it('shows the rating, the suggestion and each signal with what to ask for next', async () => {
    const user = userEvent.setup();
    const sent = stubFetch({
      'GET /console/applications/00000000-0000-4000-8000-000000000003/risk': {
        status: 200,
        body: {
          applicationId: APPLICATION,
          organisationId: ORGANISATION,
          organisationName: 'Riverside Lunch Club',
          roundName: 'Community Fund',
          rating: null,
          suggested: 'high',
          signals: [
            {
              kind: 'reports',
              raised: false,
              overdue: [],
            },
            {
              kind: 'country',
              raised: true,
              threshold: 60,
              action: 'Add the enhanced controls checklist',
              countries: [
                { countryCode: 'NG', score: 72 },
                { countryCode: 'GB', score: null },
              ],
            },
            {
              kind: 'size',
              raised: true,
              threshold: 50,
              action: 'Legal entity review',
              asked: { minor: 6_000_000, currency: 'GBP' },
              income: {
                incomeMinor: 10_000_000,
                currency: 'GBP',
                yearEnd: '2026-03-31',
                source: 'annual_accounts',
                recordedAt: stamp,
              },
              percent: 60,
            },
          ],
        },
      },
      'GET /console/applications/00000000-0000-4000-8000-000000000003/duplicate-flags': {
        status: 200,
        body: { flags: [] },
      },
      'GET /console/applications/00000000-0000-4000-8000-000000000003/checklists': {
        status: 200,
        body: { checklists: [] },
      },
      'POST /console/organisations/00000000-0000-4000-8000-000000000001/ratings': {
        status: 201,
        body: {
          organisationId: ORGANISATION,
          organisationName: 'Riverside Lunch Club',
          signals: [],
          applications: [],
          incomes: [],
          rating: { id: id(9), rating: 'high', signals: ['country', 'size'], ratedAt: stamp },
          history: [],
          suggested: 'high',
        },
      },
    });
    open(`/assure/applications/${APPLICATION}`);

    // Whose application this is (#314), with a way back to the checks.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Due diligence: Riverside Lunch Club' }),
    ).toBeTruthy();
    expect(screen.getByText(/The application to Community Fund/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Checks' })).toBeTruthy();

    const panel = (await screen.findByRole('heading', { name: 'Risk' })).closest('section');
    if (panel === null) throw new Error('No risk panel.');
    const risk = within(panel);
    expect(risk.getByText('Not rated yet.')).toBeTruthy();
    expect(risk.getByText(/Nigeria \(72\), United Kingdom \(not scored\)/)).toBeTruthy();
    expect(risk.getByText(/: 60% of income\. Flagged over 50%\./)).toBeTruthy();
    expect(risk.getByText('Legal entity review')).toBeTruthy();
    expect(risk.getAllByText('Flagged')).toHaveLength(2);

    await user.click(risk.getByRole('button', { name: 'Rate the organisation' }));
    await user.click(risk.getByRole('button', { name: 'High risk' }));
    expect(await risk.findByText('Rating saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key.endsWith('/ratings'))?.body).toEqual({ rating: 'high' });
  });
});

describe("an organisation's due diligence", () => {
  it('names the organisation and shows its risk, checks and visits', async () => {
    const sent = stubFetch({
      'GET /console/organisations/00000000-0000-4000-8000-000000000001/risk': {
        status: 200,
        body: {
          organisationId: ORGANISATION,
          organisationName: 'Riverside Lunch Club',
          signals: [],
          applications: [],
          incomes: [],
          rating: null,
          history: [],
          suggested: 'low',
        },
      },
      'GET /console/checks': {
        status: 200,
        body: {
          checks: [
            {
              applicationId: APPLICATION,
              organisationId: ORGANISATION,
              organisationName: 'Riverside Lunch Club',
              checklistId: id(4),
              checklistName: 'Before we pay a grant',
              status: 'expiring',
              savedAt: stamp,
              completedAt: stamp,
              concerns: { no: 6, ranOut: 1 },
              expiresOn: '2027-01-05',
              rating: null,
            },
          ],
          counts: { in_progress: 0, complete: 0, expiring: 1, expired: 0 },
          truncated: false,
        },
      },
      'GET /console/visits': {
        status: 200,
        body: {
          visits: [
            {
              id: id(7),
              organisationId: ORGANISATION,
              organisationName: 'Riverside Lunch Club',
              applicationId: null,
              visitedOn: '2026-11-18',
              planned: false,
              type: 'in_person',
              openFollowUps: 2,
            },
          ],
          nextCursor: null,
        },
      },
    });
    open(`/assure/organisations/${ORGANISATION}`);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Riverside Lunch Club' }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole('navigation', { name: 'Breadcrumb' }))
        .getByRole('link', { name: 'Due diligence' })
        .getAttribute('href'),
    ).toBe('/assure');
    expect(await screen.findByText('Not rated yet.')).toBeTruthy();

    const checks = screen.getByRole('heading', { name: 'Checks' }).closest('section');
    if (checks === null) throw new Error('No checks panel.');
    expect(
      within(checks).getByText('1 check has run out or soon will. Renew it first.'),
    ).toBeTruthy();
    expect(within(checks).getByRole('link', { name: 'Before we pay a grant' })).toBeTruthy();
    expect(within(checks).getByText('5 January 2027')).toBeTruthy();
    expect(within(checks).getByText('Runs out soon, 6 answered No, 1 date passed')).toBeTruthy();

    const visits = screen.getByRole('heading', { name: 'Visits' }).closest('section');
    if (visits === null) throw new Error('No visits panel.');
    expect(within(visits).getByRole('link', { name: '18 November 2026' })).toBeTruthy();
    expect(within(visits).getByText('2 open follow-ups')).toBeTruthy();
    expect(within(visits).getByRole('link', { name: 'Record a visit' })).toBeTruthy();

    // The page reads the risk once and hands it to the panel.
    expect(sent.filter(({ key }) => key.endsWith('/risk'))).toHaveLength(1);
  });
});

describe('the check queue', () => {
  it('counts checks by where they stand and names the next to renew', async () => {
    stubFetch({
      'GET /console/checks': {
        status: 200,
        body: {
          checks: [
            {
              applicationId: APPLICATION,
              organisationId: ORGANISATION,
              organisationName: 'Riverside Lunch Club',
              checklistId: id(4),
              checklistName: 'Bank details',
              status: 'expired',
              savedAt: stamp,
              completedAt: '2025-01-10T10:00:00.000Z',
              concerns: { no: 0, ranOut: 0 },
              expiresOn: '2026-01-10',
              rating: 'medium',
            },
          ],
          counts: { in_progress: 2, complete: 5, expiring: 0, expired: 1 },
          truncated: false,
        },
      },
    });
    open('/assure/checks');

    expect(await screen.findByText('Renew these first.')).toBeTruthy();
    expect(screen.getByText(/Next: renew the Bank details check for/)).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getByText('Run out, renew it')).toBeTruthy();
    expect(within(table).getByText('Medium risk')).toBeTruthy();
  });
});

describe('a check queue too long to list whole', () => {
  const check = (n: number, status: string) => ({
    applicationId: id(700 + n),
    organisationId: ORGANISATION,
    organisationName: `Organisation ${String(n)}`,
    checklistId: id(4),
    checklistName: 'Bank details',
    status,
    savedAt: stamp,
    completedAt: status === 'in_progress' ? null : '2025-01-10T10:00:00.000Z',
    concerns: { no: 0, ranOut: 0 },
    expiresOn: status === 'in_progress' ? null : '2026-01-10',
    rating: null,
  });
  const counts = { in_progress: 2, complete: 0, expiring: 0, expired: 600 };

  /** Answers each address, query and all, and returns the addresses asked for. */
  function stubQueues(queues: Record<string, object>): string[] {
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const address = url.replace(/^\/api/, '');
        asked.push(address);
        const body = queues[address];
        return body === undefined
          ? Promise.reject(new Error(`Unexpected request: ${address}`))
          : Promise.resolve(
              new Response(JSON.stringify(body), {
                status: 200,
                headers: { 'content-type': 'application/json' },
              }),
            );
      }),
    );
    return asked;
  }

  it('asks the server for the stage chosen, so checks past the first few hundred can be reached', async () => {
    const asked = stubQueues({
      // The first of the queue hold only checks that have run out.
      '/console/checks': { checks: [check(1, 'expired')], counts, truncated: true },
      '/console/checks?status=in_progress': {
        checks: [check(2, 'in_progress')],
        counts,
        truncated: false,
      },
    });
    open('/assure/checks?status=in_progress');

    const table = await screen.findByRole('table');
    expect(await within(table).findByRole('link', { name: 'Organisation 2' })).toBeTruthy();
    expect(screen.queryByText(/^Showing the first/)).toBeNull();
    // The figures and the next to renew still come from the whole queue.
    expect(screen.getByText(/Next: renew the Bank details check for/)).toBeTruthy();
    expect(asked).toEqual(['/console/checks', '/console/checks?status=in_progress']);
  });

  it('narrows a whole queue in the browser, with no second request', async () => {
    const asked = stubQueues({
      '/console/checks': {
        checks: [check(1, 'expired'), check(2, 'in_progress')],
        counts: { ...counts, expired: 1 },
        truncated: false,
      },
    });
    open('/assure/checks?status=in_progress');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('link', { name: 'Organisation 2' })).toBeTruthy();
    expect(within(table).queryByRole('link', { name: 'Organisation 1' })).toBeNull();
    expect(asked).toEqual(['/console/checks']);
  });

  it('says how to reach the rest while no stage is chosen', async () => {
    stubFetch({
      'GET /console/checks': {
        status: 200,
        body: { checks: [check(1, 'expired')], counts, truncated: true },
      },
    });
    open('/assure/checks');
    expect(
      await screen.findByText(
        'Showing the first 1 checks. Choose one under “Where it stands” to see the rest of those.',
      ),
    ).toBeTruthy();
  });
});

describe('the risk rules', () => {
  it('saves the rules with a pasted list turned round', async () => {
    const user = userEvent.setup();
    const sent = stubFetch({
      'GET /console/risk-settings': { status: 200, body: rules },
      'PUT /console/risk-settings': (body) => ({
        status: 200,
        body: { ...rules, ...(body as object) },
      }),
    });
    open('/assure/risk');

    const list = await screen.findByRole('textbox', { name: /Countries and scores/ });
    await user.clear(list);
    await user.type(list, 'Nigeria, 25');
    await user.click(screen.getByRole('checkbox', { name: /turn them round/ }));
    await user.click(screen.getByRole('button', { name: 'Save the rules' }));

    expect(await screen.findByText('Rules saved')).toBeTruthy();
    expect(sent.find(({ key }) => key === 'PUT /console/risk-settings')?.body).toMatchObject({
      countryFlagAt: 60,
      countries: [{ countryCode: 'NG', score: 75 }],
    });
  });
});
