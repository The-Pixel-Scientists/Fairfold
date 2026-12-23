// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { releaseIn } from './release.ts';

describe('the version in the footer', () => {
  beforeEach(() => {
    // The answer is kept for the life of the page, so each test starts a new one.
    vi.resetModules();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const show = async (reply: () => Promise<Response>) => {
    const asked = vi.fn(reply);
    vi.stubGlobal('fetch', asked);
    const { Version } = await import('./Version.tsx');
    render(<Version />);
    return asked;
  };

  it('names the release the server says it is', async () => {
    const asked = await show(() => Promise.resolve(new Response('v1.1.0\n')));
    expect(await screen.findByText('Fairfold v1.1.0')).toBeTruthy();
    expect(asked).toHaveBeenCalledWith('/release.txt', { method: 'GET' });
  });

  it('shows nothing for a build that is not a release, or when it cannot tell', async () => {
    for (const reply of [
      () => Promise.resolve(new Response('', { status: 404 })),
      () => Promise.reject(new TypeError('No connection')),
    ]) {
      vi.resetModules();
      const asked = await show(reply);
      await vi.waitFor(() => {
        expect(asked).toHaveBeenCalledTimes(1);
      });
      expect(screen.queryByText(/Fairfold/)).toBeNull();
      cleanup();
    }
  });

  it('does not take the app’s own page for a version', () => {
    expect(releaseIn('<!doctype html><title>Fairfold</title>')).toBeNull();
    expect(releaseIn('v1.0.0-rc.1')).toBe('v1.0.0-rc.1');
    expect(releaseIn('latest')).toBeNull();
  });
});
