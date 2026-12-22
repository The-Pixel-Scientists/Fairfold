// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which of its two jobs the daily run does: load what an operator named, or
// leave a demo's made-up grants where the seed put them.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GrantsSource } from '@pixel-scientists/atlas/server';

import { openGrantsHandler } from './open-grants.ts';

const { keep, refresh, demo } = vi.hoisted(() => ({
  keep: vi.fn(() => Promise.resolve()),
  refresh: vi.fn(() => Promise.resolve([])),
  demo: { is: true },
}));
vi.mock('@pixel-scientists/atlas/server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  keepOpenGrants: keep,
  openGrantsRefresh: () => refresh,
}));
vi.mock('@pixel-scientists/db', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isDemoDatabase: () => Promise.resolve(demo.is),
}));

const source: GrantsSource = {
  key: 'made-up',
  title: 'Made-up grants',
  url: new URL('https://grants.example.org/grants.json'),
  format: 'json',
  licence: 'Made-up open licence',
  licenceUrl: 'https://example.org/licence',
  credit: 'Contains made-up data.',
};

/** Runs the job with a database that only opens transactions. */
async function run(sources: readonly GrantsSource[]) {
  const db = { transaction: () => ({ execute: (work: (tx: null) => unknown) => work(null) }) };
  const handler = openGrantsHandler({
    sources,
    fetcherFor: () => () => Promise.reject(new Error('Nothing is fetched here.')),
  });
  await handler.handle(db as never, { data: {} } as never);
}

describe('the daily load of open grants data', () => {
  beforeEach(() => {
    keep.mockClear();
    refresh.mockClear();
  });

  it('leaves the made-up grants of a demo alone when no source is named', async () => {
    demo.is = true;
    await run([]);
    expect(keep).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('withdraws what it once had anywhere else', async () => {
    demo.is = false;
    await run([]);
    expect(refresh).toHaveBeenCalledOnce();
    expect(keep).not.toHaveBeenCalled();
  });

  it('loads the sources an operator names, on a demo too', async () => {
    demo.is = true;
    await run([source]);
    expect(refresh).toHaveBeenCalledOnce();
    expect(keep).not.toHaveBeenCalled();
  });
});
