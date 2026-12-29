// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The progress reports a grant owes: each with its due date and standing and
// a way to the report's own page once it opens; on that page, the funder's
// questions, a draft saved as the grantee writes, one report per press of
// "Send report", and the check before sending.

import { defaultReportForm } from '@pixel-scientists/grants/contracts';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { applicantSession, problem, signedOut, stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';
import { REPORT_SAVE_DELAY_MS } from './ReportPage.tsx';

setUpPortalTests();

afterEach(() => {
  vi.useRealTimers();
});

const home = `/northfield/applications/${APPLICATION_ID}`;
const route = `/portal/applications/${APPLICATION_ID}/progress-reports`;
const submitted = application({ status: 'submitted', submittedAt: '2026-10-21T12:00:00.000Z' });

const report = (n: number, change: object = {}) => ({
  id: `00000000-0000-4000-8000-00000000080${String(n)}`,
  title: `Year ${String(n)} report`,
  dueOn: '2027-06-30',
  state: 'due',
  step: 'due_soon',
  submittedAt: null,
  opensOn: '2027-06-16',
  writable: true,
  returnNotes: [],
  covers: null,
  ...change,
});

const detail = (n: number, change: object = {}) => ({
  ...report(n),
  definition: defaultReportForm,
  answers: {},
  savedAt: null,
  ...change,
});

function open(path: string, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(submitted).handlers,
    [`GET /portal/applications/${APPLICATION_ID}/conversations`]: ok({
      conversations: [],
      unreadCount: 0,
    }),
    ...extra,
  });
  openPortal(path);
  return sent;
}

describe('the progress reports page', () => {
  it('says the organisation owes the reports, not the round', async () => {
    open(`${home}/progress-reports`, { [`GET ${route}`]: ok({ reports: [] }) });

    expect(
      await screen.findByText(/Eastmere Community Garden owes the funder for its grant from/),
    ).toBeTruthy();
  });

  it('lists each report with its standing, and the way to each that is open or sent', async () => {
    open(`${home}/progress-reports`, {
      [`GET ${route}`]: ok({
        reports: [
          report(1, {
            state: 'accepted',
            step: 'accepted',
            writable: false,
            submittedAt: '2026-11-01T09:00:00.000Z',
          }),
          report(2, { state: 'returned', step: 'overdue' }),
          report(3, { step: 'overdue' }),
          report(4, {
            step: 'upcoming',
            writable: false,
            dueOn: '2028-06-30',
            opensOn: '2028-06-16',
          }),
        ],
      }),
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Progress reports' })).toBeTruthy();
    expect(await screen.findByText('Accepted')).toBeTruthy();
    expect(screen.getByText('Sent back to you')).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
    expect(screen.getByText('Opens 16 June 2028')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See what you sent: Year 1 report' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Change and send again: Year 2 report' }),
    ).toHaveProperty('href', expect.stringContaining(`/progress-reports/${report(2).id}`));
    expect(screen.getByRole('link', { name: 'Write report: Year 3 report' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Year 4 report/ })).toBeNull();
  });
});

describe('a progress report page', () => {
  const one = report(1).id;

  it('says which months it covers, once the funder has set them', async () => {
    const covers = { from: '2027-04-01', to: '2027-09-30' };
    open(`${home}/progress-reports/${one}`, {
      [`GET ${route}/${one}`]: ok(detail(1, { covers })),
    });
    expect(
      await screen.findByText(/This report covers 1 April 2027 to 30 September 2027/),
    ).toBeTruthy();
  });

  it('saves a draft a moment after writing, and sends the report once', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/progress-reports/${one}`, {
      [`GET ${route}/${one}`]: ok(detail(1)),
      [`PUT ${route}/${one}/draft`]: ok({ savedAt: '2027-06-20T09:00:00.000Z' }),
      [`POST ${route}/${one}/submission`]: ok(
        report(1, { state: 'submitted', step: 'to_review', writable: false }),
      ),
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Year 1 report' })).toBeTruthy();
    await user.type(
      screen.getByRole('textbox', { name: /How is the work going/ }),
      'The hall roof is mended.',
    );
    await act(async () => {
      await new Promise((done) => setTimeout(done, REPORT_SAVE_DELAY_MS + 200));
    });
    expect(sent.find(({ key }) => key === `PUT ${route}/${one}/draft`)?.body).toEqual({
      answers: { f_report: 'The hall roof is mended.' },
    });
    expect(await screen.findByText(/^Saved on 20 June 2027 at/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Send report/ }));
    expect(await screen.findByText(/Year 1 report sent to the funder/)).toBeTruthy();
    const posts = sent.filter(({ key }) => key.startsWith('POST'));
    expect(posts).toEqual([
      {
        key: `POST ${route}/${one}/submission`,
        body: { answers: { f_report: 'The hall roof is mended.' } },
      },
    ]);
    // Once it is sent there is no draft left to save.
    expect(sent.filter(({ key }) => key === `PUT ${route}/${one}/draft`)).toHaveLength(1);
  });

  it('sends the grantee to sign in again when a save finds the session has ended', async () => {
    const user = userEvent.setup();
    let ended = false;
    open(`${home}/progress-reports/${one}`, {
      'GET /auth/session': () => (ended ? signedOut : { status: 200, body: applicantSession() }),
      [`GET ${route}/${one}`]: ok(detail(1)),
      [`PUT ${route}/${one}/draft`]: () => signedOut,
    });
    const box = await screen.findByRole('textbox', { name: /How is the work going/ });

    // Signed out in another window, say: the page has no way to know until it saves.
    ended = true;
    await user.type(box, 'The hall roof is mended.');

    await waitFor(
      () => {
        expect(window.location.pathname).toBe('/northfield/sign-in');
      },
      { timeout: REPORT_SAVE_DELAY_MS * 3 },
    );
    const search = new URLSearchParams(window.location.search);
    expect(search.get('next')).toBe(`/applications/${APPLICATION_ID}/progress-reports/${one}`);
    expect(search.get('notice')).toBe('timeout');
    expect(await screen.findByText(/^You were signed out because/)).toBeTruthy();
  });

  it('keeps what was typed when a save fails, and saves it when the grantee comes back', async () => {
    const user = userEvent.setup();
    let failing = true;
    const sent = open(`${home}/progress-reports/${one}`, {
      [`GET ${route}`]: ok({ reports: [report(1)] }),
      [`GET ${route}/${one}`]: ok(detail(1)),
      [`PUT ${route}/${one}/draft`]: () =>
        failing
          ? problem(500, 'No.')
          : { status: 200, body: { savedAt: '2027-06-20T09:00:00.000Z' } },
    });
    await user.type(
      await screen.findByRole('textbox', { name: /How is the work going/ }),
      'The hall roof is mended.',
    );
    expect(
      await screen.findByText(/^Not saved/, {}, { timeout: REPORT_SAVE_DELAY_MS * 3 }),
    ).toBeTruthy();

    await user.click(screen.getByRole('link', { name: 'Back to your progress reports' }));
    await user.click(await screen.findByRole('button', { name: 'Leave and lose changes' }));
    failing = false;
    await user.click(await screen.findByRole('link', { name: /Year 1 report/ }));

    const box = await screen.findByRole('textbox', { name: /How is the work going/ });
    expect((box as HTMLTextAreaElement).value).toBe('The hall roof is mended.');
    expect(
      screen.getByText('We kept what you typed last time. We are saving it now.'),
    ).toBeTruthy();
    expect(await screen.findByText(/^Saved on 20 June 2027 at/)).toBeTruthy();
    expect(sent.filter(({ key }) => key === `PUT ${route}/${one}/draft`).at(-1)?.body).toEqual({
      answers: { f_report: 'The hall roof is mended.' },
    });
  });

  it('asks for each required answer before sending', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/progress-reports/${one}`, {
      [`GET ${route}/${one}`]: ok(detail(1)),
    });
    await user.click(await screen.findByRole('button', { name: /Send report/ }));

    expect(await screen.findByRole('alert', { name: 'There is a problem' })).toBeTruthy();
    expect(screen.getAllByText('Enter an answer to this question.').length).toBeGreaterThan(0);
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
  });

  it('shows what the funder asked to change beside the section it is about', async () => {
    open(`${home}/progress-reports/${one}`, {
      [`GET ${route}/${one}`]: ok(
        detail(1, {
          state: 'returned',
          step: 'overdue',
          answers: { f_report: 'The roof is done.' },
          returnNotes: [
            { sectionId: 's_report', section: 'Your progress report', note: 'Say what it cost.' },
          ],
        }),
      ),
    });
    expect(await screen.findByText('Say what it cost.')).toBeTruthy();
    expect(screen.getByText('What the funder asked you to change here')).toBeTruthy();
    expect(screen.getByText(/in the notes beside each section below/)).toBeTruthy();
  });

  it('says when a report not yet open opens, and shows what was sent once it is', async () => {
    open(`${home}/progress-reports/${one}`, {
      [`GET ${route}/${one}`]: ok(
        detail(1, { step: 'upcoming', writable: false, opensOn: '2027-06-16' }),
      ),
    });
    expect(await screen.findByText(/This report opens on 16 June 2027/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Send report/ })).toBeNull();
  });

  it('shows the answers of a sent report, and nothing to change', async () => {
    open(`${home}/progress-reports/${one}`, {
      [`GET ${route}/${one}`]: ok(
        detail(1, {
          state: 'submitted',
          step: 'to_review',
          writable: false,
          submittedAt: '2027-06-20T09:00:00.000Z',
          answers: { f_report: 'The hall roof is mended.' },
        }),
      ),
    });
    expect(await screen.findByText('The hall roof is mended.')).toBeTruthy();
    expect(screen.getByText('Sent, waiting for the funder')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
