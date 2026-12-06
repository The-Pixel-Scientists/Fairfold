// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The progress reports a grant owes: each with its due date and standing, a
// form for each one not yet sent or sent back, one report per press of "Send
// report", the check before sending, and the link from the application,
// shown only once the funder has asked for a report.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const route = `/portal/applications/${APPLICATION_ID}/progress-reports`;
const submitted = application({ status: 'submitted', submittedAt: '2026-10-21T12:00:00.000Z' });

const report = (n: number, change: object = {}) => ({
  id: `00000000-0000-4000-8000-00000000080${String(n)}`,
  title: `Year ${String(n)} report`,
  dueOn: '2027-06-30',
  state: 'due',
  step: 'upcoming',
  submittedAt: null,
  ...change,
});

function open(path: string, reports: object[], extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(submitted).handlers,
    [`GET /portal/applications/${APPLICATION_ID}/messages`]: ok({ messages: [], unreadCount: 0 }),
    [`GET ${route}`]: ok({ reports }),
    ...extra,
  });
  openPortal(path);
  return sent;
}

describe('the progress reports page', () => {
  it('lists each report with its due date and standing, and offers a form for those to send', async () => {
    open(`${home}/progress-reports`, [
      report(1, { state: 'accepted', step: 'accepted', submittedAt: '2026-11-01T09:00:00.000Z' }),
      report(2, { state: 'returned', step: 'overdue' }),
      report(3, { step: 'overdue' }),
    ]);

    expect(await screen.findByRole('heading', { level: 1, name: 'Progress reports' })).toBeTruthy();
    expect(await screen.findByText('Accepted')).toBeTruthy();
    expect(screen.getByText('Sent back to you')).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Write your Year 1 report' })).toBeNull();
    expect(screen.getByRole('textbox', { name: /Write your Year 2 report/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'messages' })).toBeTruthy();
  });

  it('sends a report once, and shows it as waiting for the funder', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/progress-reports`, [report(1)], {
      [`POST ${route}/${report(1).id}/submission`]: ok(
        report(1, {
          state: 'submitted',
          step: 'to_review',
          submittedAt: '2027-06-01T09:00:00.000Z',
        }),
      ),
    });
    await user.type(
      await screen.findByRole('textbox', { name: /Write your Year 1 report/ }),
      'The hall roof is mended.',
    );
    await user.click(screen.getByRole('button', { name: /Send report/ }));

    expect(await screen.findByText('Year 1 report sent to the funder.')).toBeTruthy();
    expect(screen.getByText('Sent, waiting for the funder')).toBeTruthy();
    const posts = sent.filter(({ key }) => key.startsWith('POST'));
    expect(posts).toEqual([
      {
        key: `POST ${route}/${report(1).id}/submission`,
        body: { body: 'The hall roof is mended.' },
      },
    ]);
  });

  it('asks for the report before sending an empty one', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/progress-reports`, [report(1)]);
    await user.click(await screen.findByRole('button', { name: /Send report/ }));

    expect(await screen.findByRole('alert', { name: 'There is a problem' })).toBeTruthy();
    expect(screen.getAllByText('Write your report.').length).toBeGreaterThan(0);
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
  });
});

describe('the link from the application', () => {
  it('shows how many reports are waiting to be sent', async () => {
    open(home, [report(1), report(2, { state: 'accepted', step: 'accepted' })]);
    expect(await screen.findByRole('link', { name: 'Progress reports, 1 to send' })).toBeTruthy();
  });

  it('is not there while the funder has asked for no reports', async () => {
    open(home, []);
    await screen.findByRole('link', { name: /^Messages/ });
    expect(screen.queryByRole('link', { name: /^Progress reports/ })).toBeNull();
  });
});
