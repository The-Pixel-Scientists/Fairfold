// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee asking to change their grant (#242): the kind of change, the
// date it needs, the words, and the funder's answer once there is one.

import { shippedChangeKinds } from '@pixel-scientists/grants/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const page = `/northfield/applications/${APPLICATION_ID}/changes`;
const route = `/portal/applications/${APPLICATION_ID}/variation-requests`;
const REPORT = '00000000-0000-4000-8000-000000000c02';
const awarded = application({ status: 'awarded', submittedAt: '2026-10-21T12:00:00.000Z' });

const none = {
  open: true,
  mayAsk: true,
  award: { amountMinor: 2_500_000, currency: 'GBP' },
  kinds: shippedChangeKinds,
  reports: [{ id: REPORT, title: 'First year report', dueOn: '2027-01-10' }],
  requests: [],
};

const waiting = {
  ...none,
  requests: [
    {
      id: '00000000-0000-4000-8000-000000000c01',
      kind: 'time',
      label: 'More time',
      state: 'waiting',
      report: null,
      proposedDueOn: null,
      moves: [],
      logged: false,
      change: null,
      askedIn: null,
      details: 'The roofer cannot start until spring.',
      proposedEndOn: '2027-09-30',
      proposedAwardMinor: null,
      by: null,
      requestedAt: '2026-12-20T10:00:00.000Z',
      reply: null,
      decidedAt: null,
      variationId: null,
    },
  ],
};

function open(list: object, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(awarded).handlers,
    [`GET ${route}`]: ok(list),
    ...extra,
  });
  openPortal(page);
  return sent;
}

describe('changes to a grant', () => {
  it('asks for more time with a date and the reason', async () => {
    const user = userEvent.setup();
    const sent = open(none, { [`POST ${route}`]: ok(waiting) });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Changes to your grant' }),
    ).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Send your ask' }));
    expect(
      await screen.findByText('Choose what you want to change.', { selector: 'a' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: /More time/ }));
    await user.type(screen.getByLabelText('Day'), '30');
    await user.type(screen.getByLabelText('Month'), '9');
    await user.type(screen.getByLabelText('Year'), '2027');
    await user.type(
      screen.getByLabelText('What do you want to change, and why?'),
      'The roofer cannot start until spring.',
    );
    await user.click(screen.getByRole('button', { name: 'Send your ask' }));

    expect(await screen.findByText(/Your ask is with the funder/)).toBeTruthy();
    expect(screen.getByText(/To finish by 30 September 2027/)).toBeTruthy();
    expect(sent.filter(({ key }) => key === `POST ${route}`)).toEqual([
      {
        key: `POST ${route}`,
        body: {
          kind: 'time',
          details: 'The roofer cannot start until spring.',
          reportId: null,
          proposedDueOn: null,
          proposedEndOn: '2027-09-30',
          proposedAwardMinor: null,
        },
      },
    ]);
  });

  it('asks for a later report, by the funder’s own name for it, and leaves out what it does not take', async () => {
    const user = userEvent.setup();
    const kinds = shippedChangeKinds.map((kind) => ({
      ...kind,
      label: kind.kind === 'report' ? 'Report extension' : kind.label,
      used: kind.kind !== 'amount',
    }));
    const sent = open(
      { ...none, kinds: kinds.filter(({ used }) => used) },
      { [`POST ${route}`]: ok(none) },
    );

    await user.click(await screen.findByRole('radio', { name: /Report extension/ }));
    expect(screen.queryByRole('radio', { name: /A different award/ })).toBeNull();
    await user.type(
      screen.getByLabelText('What do you want to change, and why?'),
      'Our coordinator left.',
    );
    await user.click(screen.getByRole('button', { name: 'Send your ask' }));
    expect(await screen.findByText('Choose the report.', { selector: 'a' })).toBeTruthy();
    expect(screen.getByText('Enter the new date for the report.', { selector: 'a' })).toBeTruthy();

    await user.selectOptions(
      screen.getByLabelText('Which report?'),
      'First year report, due 10 January 2027',
    );
    await user.type(screen.getByLabelText('Day'), '31');
    await user.type(screen.getByLabelText('Month'), '1');
    await user.type(screen.getByLabelText('Year'), '2027');
    await user.click(screen.getByRole('button', { name: 'Send your ask' }));
    expect(await screen.findByText(/Your ask is with the funder/)).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${route}`)?.body).toMatchObject({
      kind: 'report',
      reportId: REPORT,
      proposedDueOn: '2027-01-31',
    });
  });

  it('shows the funder’s answer, and tells a colleague who may not ask', async () => {
    open({
      ...waiting,
      mayAsk: false,
      requests: [
        {
          ...waiting.requests[0],
          state: 'declined',
          by: 'Ada Lovell',
          reply: 'We need the work done by June.',
          decidedAt: '2026-12-21T10:00:00.000Z',
        },
      ],
    });

    expect(await screen.findByText('We need the work done by June.')).toBeTruthy();
    expect(screen.getByText('Declined')).toBeTruthy();
    expect(
      screen.getByText(
        'Only the applicant, or a colleague they let submit, can ask the funder for a change.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send your ask' })).toBeNull();
  });

  it('asks before it withdraws an ask, and withdraws only when told to', async () => {
    const user = userEvent.setup();
    const withdrawn = {
      ...waiting,
      requests: [{ ...waiting.requests[0], state: 'withdrawn' }],
    };
    const sent = open(waiting, {
      [`DELETE ${route}/${String(waiting.requests[0]?.id)}`]: ok(withdrawn),
    });
    const button = await screen.findByRole('button', { name: /^Withdraw this ask/ });

    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw this ask?' });
    expect(within(dialog).getByText(/You cannot undo this, but you can ask again\./)).toBeTruthy();
    // Nothing is sent until the applicant says they are sure, and they can change their mind.
    await user.click(within(dialog).getByRole('button', { name: 'Keep my ask' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.filter(({ key }) => key.startsWith('DELETE'))).toEqual([]);
    expect(screen.getByText('Waiting for the funder')).toBeTruthy();

    await user.click(button);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw this ask' }),
    );

    expect(await screen.findByText('You have withdrawn your ask.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Withdrawn')).toBeTruthy();
  });
});
