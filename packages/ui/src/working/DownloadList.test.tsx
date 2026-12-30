// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SessionProvider } from '../session/index.ts';
import type { SessionData } from '../session/index.ts';
import { DownloadList } from './index.ts';
import type { ListCsv } from './index.ts';

const northfield = {
  id: '00000000-0000-4000-8000-000000000900',
  tenant: { slug: 'northfield', name: 'Northfield Foundation' },
};
const session: SessionData = {
  mfa: 'complete',
  expiresAt: '2099-01-01T00:00:00.000Z',
  user: { email: 'ada@example.org' },
  permissions: ['platform.lists.download'],
  activeMembership: northfield,
  memberships: [northfield],
  timeZone: 'Europe/London',
};

const gifts: ListCsv = {
  heading: ['From', 'Amount'],
  rows: [
    ['Ada', '40.00'],
    ['Bo', '-12.50'],
    ['Cy', '5.00'],
  ],
};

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

/** The downloads the server was asked to record. */
function recording() {
  const recorded: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init: RequestInit) => {
      recorded.push(typeof init.body === 'string' ? JSON.parse(init.body) : undefined);
      return Promise.resolve(Response.json({ id: '00000000-0000-4000-8000-000000000001' }));
    }),
  );
  return recorded;
}

function show(read: () => Promise<ListCsv>, total = 2) {
  render(
    <SessionProvider load={() => Promise.resolve(session)} signOut={() => Promise.resolve()}>
      <DownloadList
        list="gifts"
        noun="gifts"
        total={total}
        filters={{ show: 'all', campaign: 'Winter appeal 2026', method: '' }}
        searched={false}
        read={read}
      />
    </SessionProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DownloadList', () => {
  it('records the download, then saves every row under the day where the organisation is', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-01T23:30:00Z'), toFake: ['Date'] });
    const saved = saving();
    const recorded = recording();
    show(() => Promise.resolve(gifts));

    await userEvent.click(await screen.findByRole('button', { name: 'Download CSV of 2 gifts' }));
    await vi.waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(recorded).toEqual([
      // A filter in the organisation's own words is recorded only as chosen.
      { list: 'gifts', rows: 2, filters: ['show=all', 'campaign=one'], searched: false },
    ]);
    expect(saved[0]).toEqual({
      name: 'gifts-2026-06-02.csv',
      text: 'From,Amount\r\nAda,40.00\r\nBo,-12.50\r\nCy,5.00\r\n',
    });
  });

  it('says no file was made when the rows cannot be read', async () => {
    const saved = saving();
    const recorded = recording();
    show(() => Promise.reject(new Error('The list could not be read.')));

    await userEvent.click(await screen.findByRole('button', { name: 'Download CSV of 2 gifts' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The download did not work, so no file was made. Try again.',
    );
    expect(recorded).toHaveLength(1);
    expect(saved).toEqual([]);
  });

  it('names a download of one without a plural', async () => {
    show(() => Promise.resolve(gifts), 1);
    expect((await screen.findByRole('button')).textContent).toBe('Download CSV of 1 row');
  });
});
