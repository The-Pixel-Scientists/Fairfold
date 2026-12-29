// SPDX-License-Identifier: AGPL-3.0-or-later

/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { HeatTable, heatStep } from './HeatTable.tsx';

const css = readFileSync(join(import.meta.dirname, '..', '..', 'tokens.css'), 'utf8');

function luminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const [r = 0, g = 0, b = 0] = [value >> 16, (value >> 8) & 255, value & 255].map((part) => {
    const scaled = part / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

describe('the heat colours', () => {
  const steps = [...css.matchAll(/--heat-(\w+-\d): (#\w{6});\s*--heat-\1-ink: (#\w{6});/g)];

  it('has seven steps of each kind in light and in dark', () => {
    expect(steps).toHaveLength(28);
  });

  it.each(
    steps.map(([, name, fill, ink], index) => [index < 14 ? 'light' : 'dark', name, fill, ink]),
  )('%s %s: the number reads at 4.5:1 or more', (_, __, fill = '', ink = '') => {
    expect(contrast(fill, ink)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('heatStep', () => {
  it('splits a one-way scale into seven equal steps, and holds values past its ends', () => {
    const scale = { kind: 'one', min: 1, max: 5 } as const;
    expect([0, 1, 1.5, 3, 4.5, 5, 6].map((value) => heatStep(value, scale))).toEqual([
      0, 0, 0, 3, 6, 6, 6,
    ]);
  });

  it('puts the middle of a two-way scale in the grey step, evenly either side', () => {
    const scale = { kind: 'two', middle: 0, reach: 1.4 } as const;
    expect([-2, -0.7, -0.1, 0, 0.1, 0.7, 2].map((value) => heatStep(value, scale))).toEqual([
      0, 1, 3, 3, 3, 5, 6,
    ]);
  });

  it('draws a scale with no width as its quietest step', () => {
    expect(heatStep(3, { kind: 'one', min: 3, max: 3 })).toBe(0);
    expect(heatStep(3, { kind: 'two', middle: 3, reach: 0 })).toBe(3);
  });
});

describe('HeatTable', () => {
  it('is a table with headings, every number in words, and why a cell is empty', () => {
    render(
      <HeatTable
        caption="Scores by criterion"
        rowsAre="Application"
        columns={[
          { key: 'need', label: 'Need', detail: 'Weight 2' },
          { key: 'mean', label: 'Mean', plain: true },
        ]}
        rows={[
          {
            key: 'a',
            label: 'Harbourside',
            detail: '3 reviews',
            cells: [
              { value: 3.5, text: '3.5', name: '3.5 of 5', detail: '2 to 5', marked: true },
              { value: 3.2, text: '3.2' },
            ],
          },
          {
            key: 'b',
            label: 'Tideway',
            cells: [
              { value: null, text: 'No scores' },
              { value: null, text: 'None' },
            ],
          },
        ]}
        scale={{ kind: 'one', min: 1, max: 5 }}
        words={{ low: '1', high: '5' }}
        marked="Assessors differ"
      />,
    );
    const table = screen.getByRole('table', { name: 'Scores by criterion' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    const row = within(table).getByRole('row', { name: /Harbourside/ });
    expect(within(row).getByText('3.5 of 5. Assessors differ')).toBeTruthy();
    expect(within(row).getByText('3.5').getAttribute('aria-hidden')).toBe('true');
    expect(within(row).getByText('2 to 5')).toBeTruthy();
    expect(within(table).getByText('No scores')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Scores by criterion' }).tabIndex).toBe(0);
    // The key says what a ring means.
    expect(screen.getByText('Assessors differ')).toBeTruthy();
  });

  it('draws a hundred rows at a time', async () => {
    const user = userEvent.setup();
    render(
      <HeatTable
        caption="Scores by criterion"
        rowsAre="Application"
        columns={[{ key: 'need', label: 'Need' }]}
        rows={Array.from({ length: 150 }, (_, index) => ({
          key: String(index),
          label: `Application ${String(index + 1)}`,
          cells: [{ value: 3, text: '3' }],
        }))}
        scale={{ kind: 'one', min: 1, max: 5 }}
        words={{ low: '1', high: '5' }}
      />,
    );
    const names = () => screen.getAllByRole('rowheader').map((cell) => cell.textContent);
    expect(names()).toHaveLength(100);
    const pages = screen.getByRole('navigation', { name: 'Pages of Scores by criterion' });
    expect(within(pages).getByRole('status').textContent).toBe('Page 1 of 2');
    await user.click(within(pages).getByRole('button', { name: 'Next page' }));
    expect(names()).toHaveLength(50);
    expect(names()[0]).toBe('Application 101');
    // The last page has nowhere further to go, and the button keeps its place.
    await user.click(within(pages).getByRole('button', { name: 'Next page' }));
    expect(within(pages).getByRole('status').textContent).toBe('Page 2 of 2');
  });
});
