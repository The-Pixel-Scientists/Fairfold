// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Disclosure } from './Disclosure.tsx';

describe('Disclosure', () => {
  it('starts closed, and says each time it opens or closes', () => {
    const onToggle = vi.fn();
    render(
      <Disclosure label="Run history" onToggle={onToggle}>
        <p>Three runs</p>
      </Disclosure>,
    );
    const details = screen.getByText('Run history').closest('details');
    expect(details?.open).toBe(false);

    if (details) details.open = true;
    fireEvent(details as Element, new Event('toggle'));
    expect(onToggle).toHaveBeenLastCalledWith(true);

    if (details) details.open = false;
    fireEvent(details as Element, new Event('toggle'));
    expect(onToggle).toHaveBeenLastCalledWith(false);
  });

  it('draws its own chevron, hidden from a screen reader, in place of the browser’s triangle', () => {
    render(
      <Disclosure label="History" layout="row">
        <p>Before</p>
      </Disclosure>,
    );
    const summary = screen.getByText('History').closest('summary');
    expect(summary?.className).toContain('list-none');
    expect(summary?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});
