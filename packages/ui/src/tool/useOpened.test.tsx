// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError, staleProblem } from '@pixel-scientists/domain/api';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useOpened, type OpenedAt } from './useOpened.ts';

const NINE = '2026-12-24T09:00:00.000Z';
const TEN = '2026-12-24T10:00:00.000Z';

const stale = () => new ProblemError(409, staleProblem.detail, { type: staleProblem.type });

describe('useOpened', () => {
  it('sends when the copy the form opened with last changed, whatever is read later', async () => {
    const { result, rerender } = renderHook(({ updatedAt }) => useOpened({ updatedAt }), {
      initialProps: { updatedAt: NINE },
    });
    rerender({ updatedAt: TEN });
    const send = vi
      .fn<(options: OpenedAt) => Promise<void>>()
      .mockRejectedValue(new Error('No connection.'));
    await expect(result.current(send)).rejects.toThrow('No connection.');
    await expect(result.current(send)).rejects.toThrow('No connection.');
    expect(send.mock.calls).toEqual([[{ openedAt: NINE }], [{ openedAt: NINE }]]);
  });

  it('lets the next save through once the person has been told', async () => {
    const { result } = renderHook(() => useOpened({ updatedAt: NINE }));
    const send = vi.fn<(options: OpenedAt) => Promise<void>>().mockRejectedValueOnce(stale());
    send.mockResolvedValueOnce(undefined);
    await expect(result.current(send)).rejects.toThrow(staleProblem.detail);
    await result.current(send);
    expect(send.mock.calls).toEqual([[{ openedAt: NINE }], [{}]]);
  });

  it('goes on from what it saved, in a form that stays open', async () => {
    const { result } = renderHook(() => useOpened({ updatedAt: NINE }));
    const send = vi
      .fn<(options: OpenedAt) => Promise<{ updatedAt: string }>>()
      .mockResolvedValue({ updatedAt: TEN });
    await expect(result.current(send)).resolves.toEqual({ updatedAt: TEN });
    await result.current(send);
    expect(send.mock.calls).toEqual([[{ openedAt: NINE }], [{ openedAt: TEN }]]);
  });

  it('sends when a later copy last changed, once the form is filled from it', async () => {
    const { result } = renderHook(() => useOpened({ updatedAt: NINE }));
    const send = vi.fn<(options: OpenedAt) => Promise<void>>().mockResolvedValue(undefined);
    result.current.again({ updatedAt: TEN });
    await result.current(send);
    expect(send).toHaveBeenCalledWith({ openedAt: TEN });
  });

  it('sends nothing for a new record', async () => {
    const { result } = renderHook(() => useOpened(undefined));
    const send = vi.fn<(options: OpenedAt) => Promise<void>>().mockResolvedValue(undefined);
    await result.current(send);
    expect(send).toHaveBeenCalledWith({});
  });
});
