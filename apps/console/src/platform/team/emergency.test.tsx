// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BreakGlassGrant } from '@pixel-scientists/domain/platform/team';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, problem, stubApi } from '../../testing/api.ts';
import { expectTitle, openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, heading, ok } from '../settings/testing.ts';

setUpConsoleTests();

const LIST = 'GET /console/break-glass';
const QUEUE = 'GET /console/break-glass-reviews';
const UNREACHED = 'GET /console/unreached-records';

const GRANT = '8e4f5061-7283-4d94-8ea5-c6d7e8f90a1b';
const RECORD = '9f506172-8394-4ea5-9fb6-d7e8f90a1b2c';
const REQUESTER = 'a0617283-94a5-4fb6-8dc7-e8f90a1b2c3d';
const WORKER = 'b1728394-a5b6-4ac7-9ed8-f90a1b2c3d4e';

const REVIEW = `GET /console/break-glass-reviews/${GRANT}`;
const DECIDE = `POST /console/break-glass-reviews/${GRANT}`;
const HAND_ON = 'POST /console/unreached-records/hand-on';

function member(...permissions: string[]) {
  const session = consoleSession({ roles: ['reviewer'] });
  return { ...session, permissions: [...session.permissions, ...permissions] };
}

const uses = () => member('platform.break_glass.use');
const checks = () => member('platform.break_glass.review');

const grant = {
  id: GRANT,
  recordType: 'cases.case',
  recordId: RECORD,
  reasonCode: 'risk_to_life',
  grantedAt: '2027-01-20T14:20:00.000Z',
  expiresAt: '2027-01-20T15:20:00.000Z',
} as unknown as BreakGlassGrant;

const requester = { membershipId: REQUESTER, name: 'Rowan Synthetic' };

const reviewItem = {
  ...grant,
  requester,
  reasonText: 'Synthetic: a neighbour rang and could not raise them.',
  reads: [
    {
      auditEventId: 'c2839405-b6c7-4bd8-8fe9-0a1b2c3d4e5f',
      action: 'cases.case.viewed',
      occurredAt: '2027-01-20T14:21:00.000Z',
    },
  ],
  review: null,
};

describe('the emergency access page', () => {
  it('says what to do when nothing is open, and asks for no queue the member may not check', async () => {
    const sent = stubApi({ [SESSION]: ok(uses()), [LIST]: ok({ grants: [] }) });
    openConsole('/northfield/emergency-access');

    expect(await screen.findByRole('heading', { level: 2, name: 'Open for you now' })).toBeTruthy();
    expect(await screen.findByText(/No emergency access is open/)).toBeTruthy();
    await heading('Emergency access');
    await expectTitle('Emergency access – Fairfold console');
    expect(sent.map(({ key }) => key)).not.toContain(QUEUE);
  });

  it('shows why the list did not load', async () => {
    stubApi({
      [SESSION]: ok(uses()),
      [LIST]: problem(500, 'Your emergency access could not be read.'),
    });
    openConsole('/northfield/emergency-access');
    expect(await screen.findByText('Your emergency access could not be read.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('tells someone without either permission, and asks the API for nothing', async () => {
    const sent = stubApi({ [SESSION]: ok(consoleSession({ roles: ['reviewer'] })) });
    openConsole('/northfield/emergency-access');
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: 'You cannot open records in an emergency',
      }),
    ).toBeTruthy();
    expect(sent.map(({ key }) => key)).toEqual([SESSION]);
  });

  it('lists what waits for a check, each with who and why and never which record', async () => {
    stubApi({
      [SESSION]: ok(checks()),
      [QUEUE]: ok({ grants: [{ ...grant, requester }] }),
      [UNREACHED]: ok({ records: [], members: [] }),
    });
    openConsole('/northfield/emergency-access');

    const link = await screen.findByRole('link', { name: 'Rowan Synthetic' });
    expect(link.getAttribute('href')).toBe(`/northfield/emergency-access/${GRANT}`);
    expect(screen.getByText('Risk to life')).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(RECORD);
    expect(screen.queryByRole('heading', { name: 'Open for you now' })).toBeNull();
  });

  it('gives a record that nobody can open to somebody, once one is chosen', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [SESSION]: ok(checks()),
      [QUEUE]: ok({ grants: [] }),
      [UNREACHED]: ok({
        records: [{ recordType: 'cases.case', recordId: RECORD, reference: 'K7F-2QM' }],
        members: [{ membershipId: WORKER, name: 'Alex Synthetic' }],
      }),
      [HAND_ON]: { status: 204 },
    });
    openConsole('/northfield/emergency-access');

    await user.click(await screen.findByRole('button', { name: 'Give to someone for K7F-2QM' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Give K7F-2QM to someone' }));
    await user.click(dialog.getByRole('button', { name: 'Give it to them' }));
    expect(dialog.getAllByText(/Choose who should have it\./)).toHaveLength(2);
    expect(sent.some(({ key }) => key === HAND_ON)).toBe(false);

    await user.selectOptions(dialog.getByRole('combobox'), 'Alex Synthetic');
    await user.click(dialog.getByRole('button', { name: 'Give it to them' }));
    expect(await screen.findByText('K7F-2QM is now with Alex Synthetic.')).toBeTruthy();
    expect(sent.find(({ key }) => key === HAND_ON)?.body).toEqual({
      recordType: 'cases.case',
      recordId: RECORD,
      toMemberId: WORKER,
    });
  });
});

describe('checking one use of emergency access', () => {
  const PAGE = `/northfield/emergency-access/${GRANT}`;

  it('shows the reason and each reading, and records an answer only once one is chosen', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [SESSION]: ok(checks()),
      [REVIEW]: ok(reviewItem),
      [DECIDE]: {
        status: 201,
        body: { outcome: 'justified', reviewer: requester, reviewedAt: '2027-01-21T09:00:00.000Z' },
      },
    });
    openConsole(PAGE);

    expect(await screen.findByText(/a neighbour rang/)).toBeTruthy();
    expect(screen.getByText('20 January 2027, 2:21pm')).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(RECORD);

    const save = screen.getByRole('button', { name: 'Record your answer' });
    await user.click(save);
    expect(screen.getAllByText(/Choose whether it was justified\./)).toHaveLength(2);
    expect(sent.some(({ key }) => key === DECIDE)).toBe(false);

    await user.click(screen.getByRole('radio', { name: 'Yes' }));
    await user.click(save);
    await waitFor(() => {
      expect(sent.find(({ key }) => key === DECIDE)?.body).toEqual({ outcome: 'justified' });
    });
  });

  it('shows an answer already given, with nothing left to decide', async () => {
    stubApi({
      [SESSION]: ok(checks()),
      [REVIEW]: ok({
        ...reviewItem,
        reasonText: null,
        review: {
          outcome: 'not_justified',
          reviewer: { membershipId: WORKER, name: 'Alex Synthetic' },
          reviewedAt: '2027-01-21T09:00:00.000Z',
        },
      }),
    });
    openConsole(PAGE);
    expect(await screen.findByText('It was not justified')).toBeTruthy();
    expect(screen.getByText(/Checked by Alex Synthetic, 21 January 2027/)).toBeTruthy();
    expect(screen.getByText(/can no longer be read/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record your answer' })).toBeNull();
  });

  it('does not offer the check to the person who opened it', async () => {
    const session = checks();
    stubApi({
      [SESSION]: ok(session),
      [REVIEW]: ok({
        ...reviewItem,
        requester: { membershipId: session.activeMembership?.id, name: 'You' },
      }),
    });
    openConsole(PAGE);
    expect(await screen.findByText('Somebody else checks this one')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record your answer' })).toBeNull();
  });

  it('is closed to a member who may not check, and asks the API for nothing', async () => {
    const sent = stubApi({ [SESSION]: ok(uses()) });
    openConsole(PAGE);
    expect(await screen.findByText('You cannot check emergency access')).toBeTruthy();
    expect(sent.map(({ key }) => key)).toEqual([SESSION]);
  });
});

describe('the open grants table', () => {
  it('lists each with its expiry in UK time and a way to the record, and no way to renew one', async () => {
    stubApi({ [SESSION]: ok(uses()), [LIST]: ok({ grants: [grant] }) });
    openConsole('/northfield/emergency-access');

    const row = within(await screen.findByRole('row', { name: /Risk to life/ }));
    expect(row.getByRole('link', { name: 'Case' }).getAttribute('href')).toBe(
      `/northfield/cases/${RECORD}`,
    );
    expect(row.getByText('20 January 2027, 2:20pm')).toBeTruthy();
    expect(row.getByText('20 January 2027, 3:20pm UK time')).toBeTruthy();
    expect(row.queryByRole('button')).toBeNull();
    expect(document.body.textContent).not.toContain(RECORD);
  });
});
