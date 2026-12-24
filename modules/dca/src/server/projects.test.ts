// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { nextReference } from './projects.ts';

describe('the reference offered for a new project', () => {
  it('follows the latest one, in its shape', () => {
    expect(nextReference([])).toBe('P-001');
    expect(nextReference(['P-009'])).toBe('P-010');
    expect(nextReference(['2026/99', 'P-009'])).toBe('2026/100');
    expect(nextReference(['Harbour'])).toBe('Harbour-2');
  });

  it('passes over any already taken', () => {
    expect(nextReference(['P-020', 'P-022', 'P-021'])).toBe('P-023');
    expect(nextReference(['Harbour', 'Harbour-2'])).toBe('Harbour-3');
  });
});
