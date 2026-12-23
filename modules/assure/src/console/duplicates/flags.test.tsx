// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, session, stubFetch } from '../harness.test.tsx';

const APPLICATION = id(3);
const FLAGS = `GET /console/applications/${APPLICATION}/duplicate-flags`;
const CHECKLISTS = `GET /console/applications/${APPLICATION}/checklists`;

const flag = (n: number, signal: string) => ({
  id: id(n),
  partyId: id(1),
  otherPartyId: id(n + 100),
  applicationId: APPLICATION,
  otherApplicationId: null,
  signal,
  otherParty: null as { kind: 'organisation' | 'person'; name: string } | null,
  raisedAt: '2026-12-01T10:00:00.000Z',
  dismissal: null,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('duplicate flags panel', () => {
  it('says flags are advisory and names each signal in words, with no merge or block', async () => {
    stubFetch({
      [FLAGS]: {
        status: 200,
        body: { flags: [flag(10, 'similar_name'), flag(11, 'shared_contact_point')] },
      },
      [CHECKLISTS]: { status: 200, body: { checklists: [] } },
    });
    open(`/assure/applications/${APPLICATION}`);

    expect(await screen.findByText('Has a similar name to another record')).toBeTruthy();
    expect(screen.getByText('Shares a contact email or phone with another record')).toBeTruthy();
    expect(screen.getByText(/Nothing has been blocked or held/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /merge|verify|link/i })).toBeNull();
  });

  it('names who shares an account, and sends them to that list instead', async () => {
    const shared = {
      ...flag(12, 'shared_bank_details'),
      otherParty: { kind: 'organisation' as const, name: 'Wexcombe Allotments' },
    };
    stubFetch({
      [FLAGS]: { status: 200, body: { flags: [shared] } },
      [CHECKLISTS]: { status: 200, body: { checklists: [] } },
    });
    open(
      `/assure/applications/${APPLICATION}`,
      session(['assure.duplicates.review', 'crm.duplicates.review']),
    );
    expect(
      await screen.findByText('Has the same bank details as Wexcombe Allotments'),
    ).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Review in duplicates' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'See shared bank details' }).getAttribute('href'),
    ).toMatch(/\/assure\/shared-bank-details$/);
  });

  it('links to the CRM duplicates list only for someone who reviews them there', async () => {
    const flags = { status: 200, body: { flags: [flag(10, 'similar_name')] } };
    stubFetch({ [FLAGS]: flags, [CHECKLISTS]: { status: 200, body: { checklists: [] } } });
    open(
      `/assure/applications/${APPLICATION}`,
      session(['assure.duplicates.review', 'crm.duplicates.review']),
    );
    expect(
      (await screen.findByRole('link', { name: 'Review in duplicates' })).getAttribute('href'),
    ).toMatch(/\/crm\/duplicates$/);
  });

  it('names who can check a flag, with no link, for someone outside CRM', async () => {
    const flags = { status: 200, body: { flags: [flag(10, 'similar_name')] } };
    stubFetch({ [FLAGS]: flags, [CHECKLISTS]: { status: 200, body: { checklists: [] } } });
    open(`/assure/applications/${APPLICATION}`, session(['assure.duplicates.review']));
    expect(
      await screen.findByText('Someone who reviews duplicates in CRM can check it'),
    ).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Review in duplicates' })).toBeNull();
  });

  it('shows an empty state in words when nothing is flagged', async () => {
    stubFetch({
      [FLAGS]: { status: 200, body: { flags: [] } },
      [CHECKLISTS]: { status: 200, body: { checklists: [] } },
    });
    open(`/assure/applications/${APPLICATION}`);
    expect(
      await screen.findByText('No possible duplicates found for this application.'),
    ).toBeTruthy();
  });

  it('asks for neither flags nor checklists without the permissions, and shows not found with assure off', async () => {
    const sent = stubFetch({});
    open(`/assure/applications/${APPLICATION}`, session(['assure.visits.manage']));
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByText('Possible duplicates')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('makes no request while assure is off', async () => {
    const sent = stubFetch({});
    open(`/assure/applications/${APPLICATION}`, session(undefined, []));
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it('dismisses a flag with a reason, and shows it as dismissed without a way to dismiss it again', async () => {
    const user = userEvent.setup();
    const dismissed = {
      ...flag(10, 'similar_name'),
      dismissal: {
        reason: 'different_organisation',
        dismissedAt: '2026-12-02T09:30:00.000Z',
        dismissedBy: id(40),
      },
    };
    const sent = stubFetch({
      [FLAGS]: { status: 200, body: { flags: [flag(10, 'similar_name')] } },
      [CHECKLISTS]: { status: 200, body: { checklists: [] } },
      [`POST /console/duplicate-flags/${id(10)}/dismissal`]: { status: 200, body: dismissed },
    });
    open(`/assure/applications/${APPLICATION}`, session(['assure.duplicates.review']));

    await user.click(
      await screen.findByRole('button', {
        name: 'Dismiss flag: Has a similar name to another record',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Dismiss flag' }));
    expect(
      await within(dialog).findByRole('link', { name: 'Choose why this flag is not a problem.' }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);

    await user.click(within(dialog).getByLabelText('They are different organisations'));
    await user.click(within(dialog).getByRole('button', { name: 'Dismiss flag' }));

    expect(await screen.findByText('Flag dismissed.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({
      reason: 'different_organisation',
    });
    expect(screen.getByText('Dismissed')).toBeTruthy();
    expect(screen.getByText(/^They are different organisations, /)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Dismiss flag/ })).toBeNull();
  });
});
