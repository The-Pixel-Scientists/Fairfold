// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ReportDefinition, ReportResult } from '../../contracts/index.ts';
import { barsOf, WarehouseResult } from './ReportResult.tsx';

afterEach(cleanup);

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = '2027-04-01T10:00:00.000Z';

const report: ReportDefinition = {
  id: id(1),
  kind: 'warehouse',
  name: 'Awards by programme',
  description: null,
  source: 'grants_application',
  measures: { [id(2)]: 'count' },
  groupBy: { [id(3)]: 'programme_title' },
  filters: {},
  version: 1,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
};

const result = (rows: ReportResult['rows'], grouped = true): ReportResult => ({
  run: {
    id: id(9),
    reportId: id(1),
    reportVersion: 1,
    kind: 'warehouse',
    outcome: 'shown',
    disclosureRuleVersion: null,
    ranAt: now,
    ranByMembershipId: id(8),
  },
  columns: [
    ...(grouped ? [{ itemId: id(3), role: 'group' as const }] : []),
    { itemId: id(2), role: 'measure' as const },
  ],
  rows,
  truncated: false,
});

describe('a warehouse report’s figures', () => {
  it('chart the first measure by group, with each figure in words', () => {
    render(
      <WarehouseResult
        report={report}
        result={result([
          ['Arts', 12],
          ['Safety', 30],
        ])}
      />,
    );

    const chart = screen.getByRole('list', {
      name: /Awards by programme: Number of rows by group/,
    });
    expect(within(chart).getByText('Arts')).toBeTruthy();
    expect(within(chart).getByText('30')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Awards by programme: figures' })).toBeTruthy();
  });

  it('draw no chart for a single figure or a result with no groups', () => {
    expect(barsOf(report, result([[42]], false))).toBeNull();
    render(<WarehouseResult report={report} result={result([['Arts', 12]])} />);
    expect(screen.queryByRole('list')).toBeNull();
  });
});
