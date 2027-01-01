// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee's figures against its indicators: each indicator with its
// target, the check before sending, the figure sent, the funder's question
// answered by changing the figure, and an accepted figure left as it is.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const route = `/portal/applications/${APPLICATION_ID}/figures`;
const submitted = application({ status: 'submitted', submittedAt: '2026-10-21T12:00:00.000Z' });

const FRAMEWORK = '00000000-0000-4000-8000-000000000a01';
const INDICATOR = '00000000-0000-4000-8000-000000000b01';
const FIGURE = '00000000-0000-4000-8000-000000000c01';

const indicator = {
  frameworkId: FRAMEWORK,
  id: INDICATOR,
  name: 'People taking part',
  outcome: 'Better wellbeing',
  unit: 'people',
  unitLabel: '',
  currency: null,
  targets: [{ periodStart: '2027-04-01', periodEnd: '2028-03-31', value: 400 }],
};

const figure = (change: object = {}) => ({
  id: FIGURE,
  frameworkId: FRAMEWORK,
  indicatorId: INDICATOR,
  applicationId: APPLICATION_ID,
  programmeId: '00000000-0000-4000-8000-000000000d01',
  reportId: null,
  report: null,
  periodStart: '2027-04-01',
  periodEnd: '2027-09-30',
  value: 180,
  note: '',
  state: 'submitted',
  question: '',
  resultId: null,
  evidence: [],
  reportedAt: '2027-10-02T09:00:00.000Z',
  updatedAt: '2027-10-02T09:00:00.000Z',
  ...change,
});

const figures = (sent: object[], closed = false) => ({
  indicators: [indicator],
  figures: sent,
  closed,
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
    [`GET ${route}`]: ok(answer),
    ...extra,
  });
  openPortal(path);
  return sent;
}

describe('the figures page', () => {
  it('sends a figure for a period, after checking the boxes', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/figures`, figures([]), {
      [`POST ${route}`]: { status: 201, body: figure() },
    });

    expect(await screen.findByRole('heading', { name: 'People taking part' })).toBeTruthy();
    expect(screen.getByText(/What Eastmere Community Garden has achieved against/)).toBeTruthy();
    expect(screen.getByText(/Target 400, 1 April 2027 to 31 March 2028\./)).toBeTruthy();
    const form = screen.getByRole('form', { name: 'Report a figure for People taking part' });
    await user.click(within(form).getByRole('button', { name: /^Send/ }));
    expect(
      await screen.findByText('Enter the date the period starts.', { selector: 'a' }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === `POST ${route}`)).toBe(false);

    await user.type(within(form).getByLabelText('Period starts'), '2027-04-01');
    await user.type(within(form).getByLabelText('Period ends'), '2027-09-30');
    await user.type(within(form).getByRole('textbox', { name: /^Figure for People/ }), '180');
    await user.click(within(form).getByRole('button', { name: /^Send/ }));

    expect(await screen.findByText('Your figure is sent. The funder will check it.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${route}`)?.body).toEqual({
      frameworkId: FRAMEWORK,
      indicatorId: INDICATOR,
      periodStart: '2027-04-01',
      periodEnd: '2027-09-30',
      value: 180,
      note: '',
    });
    expect(screen.getByText('180. Sent to the funder.')).toBeTruthy();
  });

  it('says beside the start date that those dates are reported already', async () => {
    const user = userEvent.setup();
    const message = 'You have already reported a figure for some of these dates.';
    open(`${home}/figures`, figures([figure()]), {
      [`POST ${route}`]: problem(400, message, [{ field: 'body.periodStart', message }]),
    });
    const form = await screen.findByRole('form', { name: /^Report a figure for/ });
    await user.type(within(form).getByLabelText('Period starts'), '2027-04-01');
    await user.type(within(form).getByLabelText('Period ends'), '2027-09-30');
    await user.type(within(form).getByRole('textbox', { name: /^Figure for People/ }), '180');
    await user.click(within(form).getByRole('button', { name: /^Send/ }));

    const link = await screen.findByText(message, { selector: 'a' });
    expect(link.getAttribute('href')).toMatch(/-start$/);
  });

  it('shows the funder’s question, and sends the changed figure again', async () => {
    const user = userEvent.setup();
    const sent = open(
      `${home}/figures`,
      figures([figure({ state: 'queried', question: 'Does this count anyone twice?' })]),
      { [`PUT ${route}/${FIGURE}`]: ok(figure({ value: 165, state: 'submitted' })) },
    );

    expect(await screen.findByText('Does this count anyone twice?')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Change/ }));
    const box = screen.getAllByRole('textbox', { name: /^Figure for People/ })[0];
    if (box === undefined) throw new Error('No box.');
    await user.clear(box);
    await user.type(box, '165');
    await user.click(screen.getByRole('button', { name: 'Send it again' }));

    expect(
      await screen.findByText('Your figure is sent again. The funder will check it.'),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${route}/${FIGURE}`)?.body).toEqual({
      value: 165,
      note: '',
    });
  });

  it('keeps what was typed when the figure has changed elsewhere, and sends it on a second press', async () => {
    const user = userEvent.setup();
    const sentOn = figure({ state: 'queried', question: 'Does this count anyone twice?' });
    let tries = 0;
    open(`${home}/figures`, figures([sentOn]), {
      [`PUT ${route}/${FIGURE}`]: () => {
        tries += 1;
        return tries === 1
          ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } }
          : ok(figure({ value: 165, state: 'submitted' }));
      },
    });
    await user.click(await screen.findByRole('button', { name: /^Change/ }));
    const box = screen.getAllByRole('textbox', { name: /^Figure for People/ })[0];
    if (box === undefined) throw new Error('No box.');
    await user.clear(box);
    await user.type(box, '165');
    await user.click(screen.getByRole('button', { name: 'Send it again' }));
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(box).toHaveProperty('value', '165');
    await user.click(screen.getByRole('button', { name: 'Send it again' }));
    expect(
      await screen.findByText('Your figure is sent again. The funder will check it.'),
    ).toBeTruthy();
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader)),
    ).toEqual([sentOn.updatedAt, null]);
  });

  it('names the report a figure came in, and takes no other for an indicator with no target', async () => {
    const answer = figures([figure({ reportId: FIGURE, report: 'Year 1 report' })]);
    open(`${home}/figures`, { ...answer, indicators: [{ ...indicator, targets: [] }] });
    expect(await screen.findByText(/Year 1 report/)).toBeTruthy();
    expect(screen.queryByRole('form', { name: /^Report a figure for/ })).toBeNull();
  });

  it('leaves an accepted figure as it is', async () => {
    open(`${home}/figures`, figures([figure({ state: 'accepted', resultId: FIGURE })]));
    expect(await screen.findByText('180. Accepted.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Change/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Withdraw/ })).toBeNull();
    expect(screen.queryByLabelText(/^Add a file as evidence/)).toBeNull();
  });
});
