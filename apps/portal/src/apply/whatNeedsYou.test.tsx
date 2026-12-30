// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReadyModuleId } from '@pixel-scientists/domain/platform';
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applicantSession, problem, stubApi } from '../testing/api.ts';
import {
  APPLICATION_ID,
  OTHER_APPLICATION_ID,
  applicationList,
  summary,
} from '../testing/apply.ts';
import { newProfile, ok, organisationList } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const AWARD_ID = '7e5f9a1b-4c6d-4f8e-8a02-3d4e5f6a7b8c';
const award = `/portal/applications/${AWARD_ID}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-22T09:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const report = (n: number, change: object) => ({
  id: `00000000-0000-4000-8000-00000000050${String(n)}`,
  title: `Quarter ${String(n)} report`,
  dueOn: `2026-1${String(n)}-28`,
  state: 'due',
  step: 'upcoming',
  submittedAt: null,
  opensOn: `2026-1${String(n)}-01`,
  covers: null,
  writable: true,
  returnNotes: [],
  ...change,
});

const awarded = summary({
  id: AWARD_ID,
  status: 'awarded',
  submittedAt: '2026-08-21T12:00:00.000Z',
  round: { ...summary().round, title: 'Summer 2026' },
  outcome: { result: 'accepted', amount: { amountMinor: 1_000_000, currency: 'GBP' } },
});

function open(handlers: Parameters<typeof stubApi>[0], modules: ReadyModuleId[] = ['grants']) {
  const sent = stubApi({
    'GET /auth/session': { status: 200, body: applicantSession({ modules }) },
    'GET /portal/profile': ok(newProfile),
    'GET /portal/organisations': organisationList(),
    ...handlers,
  });
  openPortal('/northfield/');
  return sent;
}

const section = () => screen.findByRole('region', { name: 'What needs you' });

describe('what needs the applicant', () => {
  it('lists what is late or sent back first, then what is due soonest, each with a way in', async () => {
    open({
      'GET /portal/applications': applicationList(
        summary(),
        summary({ id: OTHER_APPLICATION_ID, status: 'changes_requested' }),
        awarded,
      ),
      [`GET ${award}/agreement`]: problem(404, 'Not found.'),
      [`GET ${award}/figures`]: problem(404, 'Not found.'),
      [`GET ${award}/progress-reports`]: ok({
        reports: [
          report(1, { step: 'due_soon' }),
          report(2, {}),
          report(3, { dueOn: '2026-09-30', opensOn: '2026-09-01', step: 'overdue' }),
        ],
      }),
    });

    const links = await within(await section()).findAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      [
        'Change your application and send it again, Community Spaces Fund, Spring 2027',
        `/northfield/applications/${OTHER_APPLICATION_ID}`,
      ],
      [
        'Quarter 3 report, Community Spaces Fund, Summer 2026',
        `/northfield/applications/${AWARD_ID}/progress-reports/00000000-0000-4000-8000-000000000503`,
      ],
      [
        'Finish your application, Community Spaces Fund, Spring 2027',
        `/northfield/applications/${APPLICATION_ID}`,
      ],
      [
        'Quarter 1 report, Community Spaces Fund, Summer 2026',
        `/northfield/applications/${AWARD_ID}/progress-reports/00000000-0000-4000-8000-000000000501`,
      ],
    ]);
    expect(screen.getByText('Send it by 5pm on 2 November 2026, UK time')).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
  });

  it('puts an agreement to accept in it, in the funder’s own word', async () => {
    open({
      'GET /portal/applications': applicationList(awarded),
      [`GET ${award}/agreement`]: ok({
        currency: 'GBP',
        awardMinor: 1_000_000,
        agreement: {
          terms: 'Spend it on the project.',
          state: 'offered',
          offeredAt: '2026-10-20T09:00:00.000Z',
          acceptedAt: null,
        },
        conditions: [],
        payments: [],
        closed: false,
      }),
      [`GET ${award}/progress-reports`]: ok({ reports: [] }),
      [`GET ${award}/figures`]: problem(404, 'Not found.'),
    });

    const link = await within(await section()).findByRole('link', {
      name: /^Accept your grant agreement/,
    });
    expect(link.getAttribute('href')).toBe(`/northfield/applications/${AWARD_ID}/agreement`);
    expect(screen.getByText('Offered 20 October 2026')).toBeTruthy();
  });

  it('puts a condition that holds back a payment in it (#890)', async () => {
    open({
      'GET /portal/applications': applicationList(awarded),
      [`GET ${award}/agreement`]: ok({
        currency: 'GBP',
        awardMinor: 1_000_000,
        agreement: null,
        conditions: [
          {
            id: '00000000-0000-4000-8000-000000000e01',
            title: 'Planning permission',
            reportId: null,
            state: 'open',
            payment: { number: 1, dueOn: '2027-05-01', amountMinor: 500_000 },
          },
        ],
        payments: [{ dueOn: '2027-05-01', amountMinor: 500_000, paid: false }],
        closed: false,
      }),
      [`GET ${award}/progress-reports`]: ok({ reports: [] }),
      [`GET ${award}/figures`]: problem(404, 'Not found.'),
    });

    const link = await within(await section()).findByRole('link', { name: /^Planning permission/ });
    expect(link.getAttribute('href')).toBe(`/northfield/applications/${AWARD_ID}/agreement`);
    expect(screen.getByText('Holds back payment 1, £5,000 due 1 May 2027')).toBeTruthy();
    expect(screen.getByText('Not met yet')).toBeTruthy();
  });

  it('shows five at most, and a way to the rest', async () => {
    open({
      'GET /portal/applications': applicationList(
        ...Array.from({ length: 7 }, (_, n) =>
          summary({ id: `00000000-0000-4000-8000-00000000060${String(n)}` }),
        ),
      ),
    });
    const region = await section();
    expect(await within(region).findAllByRole('listitem')).toHaveLength(5);
    expect(
      within(region).getByRole('link', { name: 'See all 7 on your applications' }),
    ).toBeTruthy();
  });

  it('says so when nothing is waiting, and leaves out a draft whose deadline has gone', async () => {
    open({
      'GET /portal/applications': applicationList(summary({ closesAt: '2026-10-01T17:00' })),
    });
    expect(
      await screen.findByText(
        'Nothing is waiting for you. We will email you when the funder asks for something.',
      ),
    ).toBeTruthy();
  });

  it('shows someone who has not applied where to begin', async () => {
    open({ 'GET /portal/applications': applicationList() });
    const link = await screen.findByRole('link', { name: 'See what you can apply for' });
    expect(link.getAttribute('href')).toBe('/northfield/programmes');
  });

  it('still shows the page when it cannot be read', async () => {
    open({ 'GET /portal/applications': problem(500, 'Something went wrong.') });
    expect(await screen.findByText(/We could not check what is waiting for you\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Grants' })).toBeTruthy();
  });

  it('does not say that nothing is waiting when it could not check an award', async () => {
    open({
      'GET /portal/applications': applicationList(awarded),
      [`GET ${award}/agreement`]: problem(404, 'Not found.'),
      [`GET ${award}/figures`]: problem(404, 'Not found.'),
      [`GET ${award}/progress-reports`]: problem(429, 'Too many.'),
    });
    expect(await screen.findByText(/We could not check what is waiting for you\./)).toBeTruthy();
    expect(screen.queryByText(/Nothing is waiting for you/)).toBeNull();
  });

  it('says there may be more when it could check only some of it', async () => {
    open({
      'GET /portal/applications': applicationList(summary(), awarded),
      [`GET ${award}/agreement`]: problem(500, 'Down.'),
      [`GET ${award}/figures`]: problem(404, 'Not found.'),
      [`GET ${award}/progress-reports`]: ok({ reports: [] }),
    });
    const region = await section();
    expect(await within(region).findAllByRole('listitem')).toHaveLength(1);
    expect(within(region).getByText(/so there may be more\./)).toBeTruthy();
  });

  it('is not there where the funder does not take applications', async () => {
    const sent = open({}, []);
    await screen.findByRole('link', { name: 'Your details and organisations' });
    expect(screen.queryByRole('region', { name: 'What needs you' })).toBeNull();
    expect(sent.some(({ key }) => key === 'GET /portal/applications')).toBe(false);
  });
});
