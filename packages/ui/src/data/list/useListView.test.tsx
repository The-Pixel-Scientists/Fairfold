// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Router } from '../../router/index.ts';
import { SessionProvider } from '../../session/index.ts';
import type { SessionData } from '../../session/index.ts';
import { foldText, useListView } from './useListView.tsx';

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
  type: string;
}

const funds: readonly Fund[] = [
  { name: 'General', freeMinor: 100_000, type: 'unrestricted' },
  { name: 'Winter appeal', freeMinor: -50_050, type: 'Restricted: children’s work' },
];

/** Set by a test to make a row's cell fail, as a row the page did not expect would. */
let broken = false;

/** Set by a test for a page that shows this list beside another. */
let among: { title: string; scope: string } | undefined;

/** Set by a test for a page that names the file itself. */
let fileName: string | undefined;

function Funds() {
  const view = useListView<Fund>({
    list: 'budgets',
    noun: { one: 'fund', other: 'funds' },
    rows: funds,
    pageSize: 1,
    ...(among === undefined ? {} : { among }),
    ...(fileName === undefined ? {} : { fileName }),
    filters: [
      {
        key: 'type',
        label: 'Type',
        all: 'Every type',
        options: funds.map((fund) => ({ value: fund.type, label: fund.type })),
        matches: (fund, value) => fund.type === value,
      },
    ],
    csv: [
      {
        header: 'Fund',
        value: (fund) => {
          if (broken) throw new Error('This row cannot be read.');
          return fund.name;
        },
      },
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
  broken = false;
  among = undefined;
  fileName = undefined;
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

  it('downloads a list narrowed by a filter in the organisation’s own words, recording only that it was chosen', async () => {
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

    await userEvent.selectOptions(screen.getByLabelText('Type'), 'Restricted: children’s work');
    await userEvent.click(await screen.findByRole('button', { name: 'Download CSV of 1 row' }));
    await vi.waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(recorded).toEqual([
      { list: 'budgets', rows: 1, filters: ['type=one'], searched: false },
    ]);
    expect(saved[0]?.text).toBe('Fund,Free\r\nWinter appeal,-500.50\r\n');

    await userEvent.selectOptions(screen.getByLabelText('Type'), 'unrestricted');
    await userEvent.click(await screen.findByRole('button', { name: 'Download CSV of 1 row' }));
    await vi.waitFor(() => {
      expect(saved).toHaveLength(2);
    });
    expect(recorded[1]).toEqual({
      list: 'budgets',
      rows: 1,
      filters: ['type=unrestricted'],
      searched: false,
    });
  });

  it('says so and records nothing when the file cannot be made, and can be tried again', async () => {
    const saved = saving();
    const record = vi.fn(() =>
      Promise.resolve(Response.json({ id: '00000000-0000-4000-8000-000000000001' })),
    );
    vi.stubGlobal('fetch', record);
    show(['platform.lists.download']);
    const button = await screen.findByRole('button', { name: 'Download CSV of 2 rows' });

    broken = true;
    await userEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The download did not work, so no file was made. Try again.',
    );
    expect(record).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-disabled')).toBeNull();

    broken = false;
    await userEvent.click(button);
    await vi.waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(record).toHaveBeenCalledOnce();
  });

  it('names the file after the list on a page that shows more than one', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T02:00:00Z'), toFake: ['Date'] });
    among = { title: 'Closed funds', scope: 'closed' };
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
    expect(saved[0]?.name).toBe('funds-closed-2026-12-01.csv');
  });

  it('finds a name whichever apostrophe, hyphen or accent was typed', () => {
    expect(foldText('Women’s Café – North')).toBe(foldText("women's cafe - north"));
  });

  it('keeps slashes, colons and accents out of a file name made from the organisation’s own words', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T02:00:00Z'), toFake: ['Date'] });
    fileName = 'people Café 24/7: Zoë’s “AGM” 2027-01-07';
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
    expect(saved[0]?.name).toBe('people-cafe-24-7-zoe-s-agm-2027-01-07-2026-12-01.csv');
  });

  it('is not offered to a member who may not download lists', async () => {
    show([]);
    await screen.findByText('1 to 1 of 2 funds');
    expect(screen.queryByRole('button', { name: /Download CSV/ })).toBeNull();
  });
});
