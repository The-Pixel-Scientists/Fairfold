// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LoadingState, SAY_LOADING_AFTER_MS } from './LoadingState.tsx';

afterEach(() => {
  vi.useRealTimers();
});

describe('LoadingState', () => {
  it('shows what is loading at once, and tells a screen reader only when it is slow', () => {
    vi.useFakeTimers();
    render(<LoadingState label="Loading grants" />);

    const words = screen.getByText('Loading grants…');
    expect(screen.getByRole('status').contains(words)).toBe(true);
    expect(words.getAttribute('aria-hidden')).toBe('true');

    act(() => {
      vi.advanceTimersByTime(SAY_LOADING_AFTER_MS);
    });
    expect(words.getAttribute('aria-hidden')).toBeNull();
  });
});
