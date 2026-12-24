// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { QrCode, qrSquares, qrSvg } from './QrCode.tsx';

afterEach(cleanup);

const ADDRESS = 'https://apply.example.org/northfield/forms/2e4a6c8d-0b1f-4d3e-8a5c-7f9b1d3e5a70';

describe('a QR code', () => {
  it('names what it opens, and is dark on white with a clear border', () => {
    render(<QrCode value={ADDRESS} label="QR code of the link to the form" />);

    const code = screen.getByRole('img', { name: 'QR code of the link to the form' });
    expect(code.querySelector('rect')?.getAttribute('fill')).toBe('#ffffff');
    const { size, dark } = qrSquares(ADDRESS);
    expect(dark.length).toBeGreaterThan(100);
    for (const [x, y] of dark) {
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(4);
      expect(Math.max(x, y)).toBeLessThan(size - 4);
    }
  });

  it('is a file of its own that repeats none of the text it was made from', () => {
    const svg = qrSvg('https://example.org/?a="><script>');
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(parsed.querySelector('parsererror')).toBeNull();
    expect(parsed.documentElement.children).toHaveLength(2);
    expect(svg).not.toContain('script');
  });
});
