// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ReportFigures } from '../../contracts/index.ts';
import { barsOf } from '../reports/ReportResult.tsx';
import type { Drawn } from '../reports/ReportResult.tsx';
import { headlinesOf, targetWords } from './figure.ts';
import { heatOf } from './heat.ts';
import { TileFigures } from './Tile.tsx';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A report on `source` with these groups, and the figures it answered. */
function drawn(
  source: string,
  measure: string,
  groups: readonly string[],
  rows: ReportFigures['rows'],
  names: ReportFigures['names'] = {},
): [Drawn, ReportFigures] {
  return [
    {
      kind: 'warehouse',
      name: 'Report',
      description: null,
      source,
      measures: { [id(9)]: measure },
      groupBy: Object.fromEntries(groups.map((group, index) => [id(index + 1), group])),
      filters: {},
    } as Drawn,
    {
      columns: [
        ...groups.map((_, index) => ({ itemId: id(index + 1), role: 'group' as const })),
        { itemId: id(9), role: 'measure' as const },
      ],
      rows,
      truncated: false,
      names,
    },
  ];
}

const NOW = '2026-12';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a headline figure', () => {
  it('is the one number, or the sum in each currency', () => {
    expect(headlinesOf(...drawn('grants_payment', 'count', [], [[1430]]), NOW)).toEqual([
      { text: '1,430', value: 1430 },
    ]);
    expect(
      headlinesOf(
        ...drawn(
          'grants_payment',
          'sum.amount_minor',
          ['currency'],
          [
            ['EUR', 250_050],
            ['GBP', 1_250_000],
          ],
        ),
        NOW,
      ),
    ).toEqual([
      { text: '€2,500.50', value: 2500.5 },
      { text: '£12,500', value: 12_500 },
    ]);
  });

  it('is the latest month that is over, set against the one before', () => {
    const [now] = headlinesOf(
      ...drawn(
        'grants_payment',
        'sum.amount_minor',
        ['month.settled_on', 'currency'],
        [
          ['2026-10', 'GBP', 300_000],
          ['2026-11', 'GBP', 180_050],
          ['2026-12', 'GBP', 100],
        ],
      ),
      NOW,
    );
    expect(now).toMatchObject({
      text: '£1,800.50',
      period: 'November 2026',
      change: 'Down £1,199.50 from October 2026',
    });
    expect(now?.trend?.map(({ words }) => words)).toEqual([
      'October 2026: £3,000',
      'November 2026: £1,800.50',
    ]);
  });

  it('says so far where no month is over, and makes no comparison', () => {
    const [now] = headlinesOf(
      ...drawn('grants_payment', 'count', ['month.settled_on'], [['2026-12', 4]]),
      NOW,
    );
    expect(now).toMatchObject({ text: '4', period: 'December 2026', soFar: true });
    expect(now).not.toHaveProperty('change');
  });

  it('compares no months of a total Case Management has held numbers back from', () => {
    const [now] = headlinesOf(
      ...drawn(
        'case_month',
        'sum.open',
        ['month.month'],
        [
          ['2026-10', 22],
          ['2026-11', 32],
        ],
      ),
      NOW,
    );
    expect(now).toMatchObject({ text: '32', period: 'November 2026' });
    expect(now).not.toHaveProperty('change');
    expect(now).not.toHaveProperty('trend');
  });

  it('is rated against its target in words as well as colour', () => {
    const [report, figures] = drawn(
      'commitment',
      'sum.amount_minor',
      ['currency'],
      [['GBP', 95_000_000]],
    );
    expect(targetWords(report, figures, 1_000_000)).toBe('£1,000,000');
    render(
      <TileFigures
        chart="figure"
        report={report}
        figures={figures}
        target={{ value: 1_000_000, better: 'higher', within: 10 }}
      />,
    );
    expect(screen.getByText('Close to target')).toBeTruthy();
    expect(screen.getByText('Target: £1,000,000 or more')).toBeTruthy();
  });

  it('is not rated in more than one currency', () => {
    const [report, figures] = drawn(
      'commitment',
      'sum.amount_minor',
      ['currency'],
      [
        ['EUR', 100],
        ['GBP', 200],
      ],
    );
    const target = { value: 1, better: 'higher', within: 0 } as const;
    render(<TileFigures chart="figure" report={report} figures={figures} target={target} />);
    expect(screen.queryByText('On target')).toBeNull();
    expect(screen.getByText(/more than one currency/)).toBeTruthy();
  });
});

describe('a heat map', () => {
  it('runs time along the top with every month, and the rest down the side, largest first', () => {
    const heat = heatOf(
      ...drawn(
        'forms_response',
        'count',
        ['month.submitted_at', 'form_id'],
        [
          ['2026-01', id(1), 2],
          ['2026-03', id(1), 1],
          ['2026-03', id(2), 9],
        ],
        { [id(2)]: { [id(1)]: 'Survey', [id(2)]: 'Referral' } },
      ),
    );
    expect(heat?.columns.map(({ label, detail }) => [label, detail])).toEqual([
      ['Jan', '2026'],
      ['Feb', '2026'],
      ['Mar', '2026'],
    ]);
    expect(heat?.rows.map(({ label, cells }) => [label, ...cells.map(({ text }) => text)])).toEqual(
      [
        ['Referral', '0', '0', '9'],
        ['Survey', '2', '0', '1'],
      ],
    );
  });

  it('keeps two scores as they are, with the missing ones between', () => {
    const heat = heatOf(
      ...drawn(
        'governance_risk',
        'count',
        ['likelihood', 'impact'],
        [
          [2, 1, 1],
          [4, 5, 2],
        ],
      ),
    );
    expect(heat?.rowsAre).toBe('Likelihood');
    expect(heat?.rows.map(({ label }) => label)).toEqual(['2', '3', '4']);
    expect(heat?.columns.map(({ label }) => label)).toEqual(
      [1, 2, 3, 4, 5].map((n) => `Impact ${String(n)}`),
    );
  });

  it('tells a number held back from none', () => {
    const heat = heatOf(
      ...drawn(
        'case_month',
        'sum.open',
        ['service_id', 'month.month'],
        [
          [id(1), '2026-01', null],
          [id(1), '2026-02', 0],
          [id(1), '2026-03', 7],
        ],
      ),
    );
    expect(heat?.rows[0]?.cells).toEqual([
      { value: null, text: '–', name: 'No figure' },
      { value: null, text: '0' },
      { value: 7, text: '7' },
    ]);
  });

  it('gives way to a table for amounts in two currencies, which one scale cannot hold', () => {
    const [report, figures] = drawn(
      'funds_budget',
      'sum.amount_minor',
      ['fund_id', 'period_id', 'currency'],
      [
        [id(1), id(2), 'GBP', 100],
        [id(1), id(2), 'EUR', 100],
      ],
    );
    expect(heatOf(report, figures)).toBeNull();
    render(<TileFigures chart="heat" report={report} figures={figures} />);
    expect(screen.getByRole('table', { name: 'Report: figures' })).toBeTruthy();
  });
});

describe('a bar chart', () => {
  it('puts the largest first, and leaves scores and periods in their own order (#875)', () => {
    const labels = (...args: ReturnType<typeof drawn>) =>
      barsOf(...args)?.map(({ label }) => label);
    expect(
      labels(
        ...drawn(
          'grants_payment',
          'count',
          ['basis'],
          [
            ['a', 1],
            ['b', 9],
            ['c', 4],
          ],
        ),
      ),
    ).toEqual(['B', 'C', 'A']);
    expect(
      labels(
        ...drawn(
          'governance_risk',
          'count',
          ['impact'],
          [
            [1, 1],
            [2, 9],
            [3, 4],
          ],
        ),
      ),
    ).toEqual(['1', '2', '3']);
  });

  it('keeps the place of a month with no figure, and marks the month that is not over', () => {
    vi.useFakeTimers({ now: new Date('2026-12-29T12:00:00Z'), toFake: ['Date'] });
    const [report, figures] = drawn(
      'case_month',
      'sum.closed',
      ['month.month'],
      [
        ['2026-10', 6],
        ['2026-11', null],
        ['2026-12', 5],
      ],
    );
    render(<TileFigures chart="bar" report={report} figures={figures} />);
    const chart = within(screen.getByRole('list'));
    expect(chart.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      'October 2026: 6',
      'November 2026: No figure',
      'December 2026: 5 so far',
    ]);
  });

  it('says there is nothing to show in place of an empty chart', () => {
    const [report, figures] = drawn('grants_payment', 'count', ['basis'], []);
    render(<TileFigures chart="bar" report={report} figures={figures} />);
    expect(screen.getByText(/Nothing to show yet/)).toBeTruthy();
  });
});

describe('scores the reader cannot see', () => {
  it.each(['figure', 'bar', 'heat', 'table'] as const)(
    'are said to be left out, once, on a %s',
    (chart) => {
      const groups = {
        figure: [],
        bar: ['status'],
        heat: ['status', 'round_id'],
        table: ['status'],
      };
      const row = groups[chart].map(() => 'open');
      const [report, figures] = drawn('grants_score', 'count', groups[chart], [[...row, 3]]);
      const { rerender } = render(<TileFigures chart={chart} report={report} figures={figures} />);
      expect(screen.queryByText(/leave out scores/)).toBeNull();
      rerender(
        <TileFigures chart={chart} report={report} figures={{ ...figures, leftOut: true }} />,
      );
      expect(screen.getAllByText(/leave out scores/)).toHaveLength(1);
    },
  );
});
