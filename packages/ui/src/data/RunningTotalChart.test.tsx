// SPDX-License-Identifier: AGPL-3.0-or-later

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RunningTotalChart } from './RunningTotalChart.tsx';

describe('RunningTotalChart', () => {
  it('keeps its points and the swatch in its key in forced colours, where backgrounds are not painted', () => {
    const { container } = render(
      <RunningTotalChart
        title="Spent so far"
        pointsLabel="Spent"
        points={[
          { date: '2026-11-09', value: 862 },
          { date: '2026-12-21', value: 2411 },
        ]}
        format={(value) => `£${String(value)}`}
        formatDate={(date) => date}
      />,
    );

    const filled = [...container.querySelectorAll('span')].filter((span) =>
      span.className.split(' ').includes('bg-info'),
    );
    // The swatch in the key, and one dot for each point.
    expect(filled).toHaveLength(3);
    for (const span of filled) expect(span.className.split(' ')).toContain('forced-mark');
  });
});
