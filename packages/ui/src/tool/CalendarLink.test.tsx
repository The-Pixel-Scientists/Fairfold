// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { SessionProvider } from '../index.ts';
import type { SessionData } from '../index.ts';
import { CalendarLink, useCalendarParts } from './CalendarLink.tsx';
import type { CalendarLinkProps } from './CalendarLink.tsx';

const ADDRESS = 'https://portal.example.org/api/public/calendar?key=fcd_synthetic';
const made = { madeAt: '2026-12-25T09:00:00.000Z', readAt: null };
const read = { ...made, readAt: '2026-12-25T11:20:00.000Z' };

const session = (change: Partial<SessionData> = {}): SessionData => ({
  mfa: 'not_required',
  expiresAt: '2027-12-25T09:00:00.000Z',
  user: { email: 'ada@example.org' },
  permissions: ['volunteers.own.manage', 'people.applications.own'],
  modules: ['volunteers', 'people'],
  activeMembership: null,
  memberships: [],
  timeZone: 'Europe/London',
  ...change,
});

function open(props: Partial<CalendarLinkProps> = {}, data = session()) {
  const given = {
    load: vi.fn(() => Promise.resolve({ link: null })),
    make: vi.fn(() => Promise.resolve({ address: ADDRESS, link: made })),
    stop: vi.fn(() => Promise.resolve()),
    ...props,
  };
  const Page = () => {
    const parts = useCalendarParts('portal');
    return parts.length === 0 ? <p>Nothing here</p> : <CalendarLink parts={parts} {...given} />;
  };
  render(
    <SessionProvider load={() => Promise.resolve(data)} signOut={() => Promise.resolve()}>
      <Page />
    </SessionProvider>,
  );
  return given;
}

describe('CalendarLink', () => {
  it('says what this member would get, and shows the address once it is made', async () => {
    const { make } = open();
    await screen.findByText(
      /^Your calendar can show your volunteering shifts and your job interviews, /,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Make a calendar link' }));
    await screen.findByText(ADDRESS);
    screen.getByRole('button', { name: 'Copy calendar address' });
    screen.getByText(/No calendar has read it yet/);
    expect(screen.queryByRole('button', { name: 'Make a calendar link' })).toBeNull();
    expect(make).toHaveBeenCalledOnce();
  });

  it('asks before it replaces or stops one, and says when a calendar last read it', async () => {
    const { make, stop } = open({ load: () => Promise.resolve({ link: read }) });
    await screen.findByText(/A calendar last read it on 25 December 2026, 11:20am/);
    await userEvent.click(screen.getByRole('button', { name: 'Make a new address' }));
    const asking = await screen.findByRole('dialog', { name: 'Make a new address?' });
    expect(make).not.toHaveBeenCalled();
    await userEvent.click(within(asking).getByRole('button', { name: 'Make a new address' }));
    await screen.findByText(ADDRESS);

    await userEvent.click(screen.getByRole('button', { name: 'Stop the link' }));
    const stopping = await screen.findByRole('dialog', { name: 'Stop your calendar link?' });
    await userEvent.click(within(stopping).getByRole('button', { name: 'Stop the link' }));
    await waitFor(() => {
      screen.getByText('Your calendar link has stopped.');
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(screen.queryByText(ADDRESS)).toBeNull();
    screen.getByRole('button', { name: 'Make a calendar link' });
  });

  it('offers to read again when it could not, and never a new link by mistake', async () => {
    const load = vi
      .fn<CalendarLinkProps['load']>()
      .mockRejectedValueOnce(new ProblemError(503, 'The service is busy.'))
      .mockResolvedValue({ link: read });
    open({ load });
    expect((await screen.findByRole('alert')).textContent).toContain('The service is busy.');
    expect(screen.queryByRole('button', { name: 'Make a calendar link' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('button', { name: 'Stop the link' });
  });

  it('is not offered where no tool they use has dates', async () => {
    open({}, session({ modules: ['grants'] }));
    await screen.findByText('Nothing here');
  });
});
