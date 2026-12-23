// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, session, stubFetch } from '../harness.test.tsx';

const PATH = '/assure/shared-bank-details';
const LIST = 'GET /console/shared-bank-details';

const pair = (n: number, name: string, dismissal: object | null = null) => ({
  flag: {
    id: id(n),
    partyId: id(1),
    otherPartyId: id(n + 100),
    applicationId: null,
    otherApplicationId: null,
    signal: 'shared_bank_details',
    otherParty: { kind: 'organisation', name },
    raisedAt: '2026-12-01T10:00:00.000Z',
    dismissal,
  },
  party: { id: id(1), kind: 'organisation', name: 'Quillfeather Trust' },
  otherParty: { id: id(n + 100), kind: 'organisation', name },
  since: '2026-11-20T10:00:00.000Z',
});

const dismissal = {
  reason: 'shared_account',
  dismissedAt: '2026-12-02T09:30:00.000Z',
  dismissedBy: id(40),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shared bank details', () => {
  it('names both payees, counts what waits, and links to records only for someone who reads them', async () => {
    const list = {
      status: 200,
      body: {
        pairs: [pair(10, 'Wexcombe Allotments'), pair(11, 'Marlhope Band', dismissal)],
        truncated: false,
      },
    };
    stubFetch({ [LIST]: list });
    open(PATH, session(['assure.duplicates.review']));
    expect(await screen.findByText('Wexcombe Allotments')).toBeTruthy();
    expect(screen.getByText(/They share the account on purpose/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Wexcombe Allotments' })).toBeNull();
    const waiting = screen.getByText('To look into').closest('div');
    expect(waiting?.textContent).toContain('1');
    cleanup();

    open(PATH, session(['assure.duplicates.review', 'crm.records.read']));
    const link = await screen.findByRole('link', { name: 'Wexcombe Allotments' });
    expect(link.getAttribute('href')).toMatch(new RegExp(`/crm/organisations/${id(110)}$`));
  });

  it('dismisses a pair with one of the reasons that fit it', async () => {
    const user = userEvent.setup();
    const waiting = pair(10, 'Wexcombe Allotments');
    const sent = stubFetch({
      [LIST]: { status: 200, body: { pairs: [waiting], truncated: false } },
      [`POST /console/duplicate-flags/${id(10)}/dismissal`]: {
        status: 200,
        body: { ...waiting.flag, dismissal },
      },
    });
    open(PATH, session(['assure.duplicates.review']));
    await user.click(
      await screen.findByRole('button', {
        name: 'Dismiss Quillfeather Trust and Wexcombe Allotments',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('They are different people')).toBeNull();
    await user.click(within(dialog).getByLabelText(/They share the account on purpose/));
    await user.click(within(dialog).getByRole('button', { name: 'Dismiss flag' }));
    expect(await screen.findByText('Pair dismissed.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({
      reason: 'shared_account',
    });
  });

  it('says so when nobody shares an account', async () => {
    stubFetch({ [LIST]: { status: 200, body: { pairs: [], truncated: false } } });
    open(PATH, session(['assure.duplicates.review']));
    expect(await screen.findByText('No payees share bank details')).toBeTruthy();
  });

  it('is closed to someone who may not review duplicates', async () => {
    stubFetch({});
    open(PATH, session(['assure.screening.read']));
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByText('Same account as')).toBeNull();
  });
});
