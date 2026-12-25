// SPDX-License-Identifier: AGPL-3.0-or-later

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AddToCalendar } from './AddToCalendar.tsx';
import type { AddToCalendarProps } from './AddToCalendar.tsx';
import { Router } from './router/index.ts';

const shift = {
  id: 'shift-1',
  title: 'Digital buddy',
  when: { startsAt: '2027-01-05T14:00:00.000Z', endsAt: '2027-01-05T16:00:00.000Z' },
  to: '/volunteering/shifts',
};

function open(props: Partial<AddToCalendarProps> = {}) {
  window.history.replaceState(null, '', '/northfield/volunteering/shifts');
  const Page = () => <AddToCalendar entries={[shift]} {...props} />;
  render(
    <Router
      basePath="/northfield"
      routes={[{ path: '/volunteering/shifts', title: 'Shifts', component: Page }]}
    />,
  );
}

/** Keeps the file the page would have saved. */
function keepSaved() {
  const saved: Blob[] = [];
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: (file: Blob) => {
        saved.push(file);
        return 'blob:calendar';
      },
      revokeObjectURL: vi.fn(),
    }),
  );
  return saved;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AddToCalendar', () => {
  it('saves a calendar file that links back to the page, and says what to do with it', async () => {
    const saved = keepSaved();
    open({ about: 'the shift on 5 January' });
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Add to your calendar: the shift on 5 January',
      }),
    );
    expect(saved).toHaveLength(1);
    expect(saved[0]?.type).toBe('text/calendar;charset=utf-8');
    const text = await saved[0]?.text();
    expect(text).toContain('SUMMARY:Digital buddy');
    expect(text).toContain('DTSTART:20270105T140000Z');
    expect(text).toContain(
      `URL:${window.location.origin}/northfield/volunteering/shifts`.slice(0, 75),
    );
    expect(screen.getByText('Saved. Open the file to add it.').getAttribute('role')).toBe('status');
  });

  it('shows nothing when there is nothing to add', () => {
    open({ entries: [] });
    expect(screen.queryByRole('button', { name: /calendar/u })).toBeNull();
  });
});
