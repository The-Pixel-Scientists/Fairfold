// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Router } from '../../router/index.ts';
import { SessionProvider } from '../../session/index.ts';
import type { SessionData } from '../../session/index.ts';
import { useListView } from './useListView.tsx';

const kiwi = {
  id: '00000000-0000-4000-8000-000000000900',
  tenant: { slug: 'kiwi', name: 'Kiwi Trust' },
};
const session = (permissions: string[]): SessionData => ({
  mfa: 'complete',
  expiresAt: '2099-01-01T00:00:00.000Z',
  user: { email: 'ada@example.org' },
  permissions,
  activeMembership: kiwi,
  memberships: [kiwi],
  timeZone: 'Pacific/Auckland',
});

interface Fund {
  name: string;
  freeMinor: number;
}

const funds: readonly Fund[] = [
  { name: 'General', freeMinor: 100_000 },
  { name: 'Winter appeal', freeMinor: -50_050 },
];

function Funds() {
  const view = useListView<Fund>({
    list: 'budgets',
    noun: { one: 'fund', other: 'funds' },
    rows: funds,
    pageSize: 1,
    csv: [
      { header: 'Fund', value: (fund) => fund.name },
      { header: 'Free', value: (fund) => (fund.freeMinor / 100).toFixed(2) },
    ],
  });
  return (
    <>
      {view.toolbar}
      <ul>
        {view.rows.map((fund) => (
          <li key={fund.name}>{fund.name}</li>
        ))}
      </ul>
    </>
  );
}

/** What the browser was asked to save: each file's name and text. */
function saving() {
  const saved: { name: string; text: string }[] = [];
  let latest: Blob | undefined;
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: (blob: Blob) => {
        latest = blob;
        return 'blob:list';
      },
      revokeObjectURL: () => undefined,
    }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(
    this: HTMLAnchorElement,
  ) {
    const name = this.download;
    void latest?.text().then((text) => saved.push({ name, text }));
  });
  return saved;
}

function show(permissions: string[]) {
  window.history.replaceState(null, '', '/funds');
  render(
    <SessionProvider
      load={() => Promise.resolve(session(permissions))}
      signOut={() => Promise.resolve()}
    >
      <Router routes={[{ path: '/funds', title: 'Funds', component: Funds }]} />
    </SessionProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('the CSV of a list', () => {
  it('holds every row and not only the page shown, with a negative amount as a number', async () => {
    const saved = saving();
    const recorded: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        recorded.push(typeof init.body === 'string' ? JSON.parse(init.body) : undefined);
        return Promise.resolve(Response.json({ id: '00000000-0000-4000-8000-000000000001' }));
      }),
    );
    show(['platform.lists.download']);
    await screen.findByText('1 to 1 of 2 funds');

    await userEvent.click(screen.getByRole('button', { name: 'Download CSV of 2 rows' }));
    await vi.waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(recorded).toEqual([{ list: 'budgets', rows: 2, filters: [], searched: false }]);
    expect(saved[0]?.text).toBe('Fund,Free\r\nGeneral,1000.00\r\nWinter appeal,-500.50\r\n');
  });

  it('is named with the day where the organisation is, not the day in UTC', async () => {
    // Half past eleven at night in UTC is already the next day in Auckland.
    vi.useFakeTimers({ now: new Date('2026-06-01T23:30:00Z'), toFake: ['Date'] });
    const saved = saving();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ id: '00000000-0000-4000-8000-000000000001' }))),
    );
    show(['platform.lists.download']);

    await userEvent.click(await screen.findByRole('button', { name: 'Download CSV of 2 rows' }));
    await vi.waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(saved[0]?.name).toBe('funds-2026-06-02.csv');
  });

  it('is not offered to a member who may not download lists', async () => {
    show([]);
    await screen.findByText('1 to 1 of 2 funds');
    expect(screen.queryByRole('button', { name: /Download CSV/ })).toBeNull();
  });
});
