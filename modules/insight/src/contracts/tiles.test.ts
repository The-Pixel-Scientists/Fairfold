// SPDX-License-Identifier: AGPL-3.0-or-later

import { warehouseTables } from '@pixel-scientists/domain/warehouse';
import { modules } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { dashboardInputSchema } from './dashboards.ts';
import { reportDefinitionInputSchema } from './definitions.ts';
import { dateOfFilterDay, filterDayOf, filterDays, filterDayValue } from './filter-days.ts';
import { periodIsOver } from './periods.ts';
import { readyMadeDashboards } from './ready-made-list.ts';
import { reportOfTile } from './ready-made.ts';
import { chartsFor, rateAgainst, targetSchema } from './tiles.ts';

const charts = (...groups: string[]) =>
  chartsFor({
    kind: 'warehouse',
    groupBy: Object.fromEntries(groups.map((group, index) => [String(index), group])),
  });

describe('what a report can be drawn as', () => {
  it('follows from its groups, and a currency beside them does not count', () => {
    expect(charts()).toEqual(['figure', 'table']);
    expect(charts('currency')).toEqual(['figure', 'bar', 'table']);
    expect(charts('month.paid_on', 'currency')).toEqual(['figure', 'bar', 'table']);
    expect(charts('status')).toEqual(['bar', 'table']);
    expect(charts('status', 'programme_id')).toEqual(['bar', 'heat', 'table']);
    expect(charts('status', 'programme_id', 'round_id')).toEqual(['bar', 'table']);
    expect(chartsFor({ kind: 'monitoring', groupBy: {} })).toEqual([]);
  });
});

describe('a target', () => {
  it('is met, close or missed, whichever way is better', () => {
    const atLeast = { value: 100, better: 'higher', within: 10 } as const;
    expect([100, 90, 89.99].map((figure) => rateAgainst(figure, atLeast))).toEqual([
      'green',
      'amber',
      'red',
    ]);
    const atMost = { value: 10, better: 'lower', within: 20 } as const;
    expect([10, 12, 13].map((figure) => rateAgainst(figure, atMost))).toEqual([
      'green',
      'amber',
      'red',
    ]);
    // Nothing is close to a target of none.
    expect(rateAgainst(1, { value: 0, better: 'lower', within: 50 })).toBe('red');
  });

  it('is a number the database can hold, and only a headline figure has one', () => {
    expect(targetSchema.safeParse({ value: 0.125, better: 'higher', within: 1 }).success).toBe(
      false,
    );
    expect(targetSchema.safeParse({ value: 5, better: 'higher', within: 101 }).success).toBe(false);
    const tile = (chart: string) =>
      dashboardInputSchema.safeParse({
        name: 'Board',
        description: null,
        sharedWith: 'owner',
        teamId: null,
        tiles: [
          {
            reportId: '33333333-3333-4333-8333-333333333333',
            chart,
            target: { value: 5, better: 'higher', within: 10 },
          },
        ],
      }).success;
    expect(tile('figure')).toBe(true);
    expect(tile('bar')).toBe(false);
  });
});

describe('a day in a filter', () => {
  it('is worked out from today', () => {
    const on = (today: string, year = 4) =>
      Object.fromEntries(filterDays.map((day) => [day, dateOfFilterDay(day, today, year)]));
    expect(on('2026-12-29')).toEqual({
      today: '2026-12-29',
      in_30_days: '2027-01-28',
      in_90_days: '2027-03-29',
      '30_days_ago': '2026-11-29',
      '3_months_ago': '2026-09-29',
      '6_months_ago': '2026-06-29',
      '12_months_ago': '2025-12-29',
      '12_months_ago_month_start': '2025-12-01',
      financial_year_start: '2026-04-01',
    });
    expect(on('2027-03-31').financial_year_start).toBe('2026-04-01');
    expect(on('2027-03-31', 1).financial_year_start).toBe('2027-01-01');
    // A leap day has no match the year before.
    expect(on('2028-02-29')['12_months_ago']).toBe('2027-02-28');
  });

  it('is read back from what the filter holds, and refused where it is not in the list', () => {
    for (const day of filterDays) expect(filterDayOf(filterDayValue(day))).toBe(day);
    expect(filterDayOf('day:tomorrow')).toBeNull();
    expect(filterDayOf('2026-12-29')).toBeNull();
    const body = (value: string) =>
      reportDefinitionInputSchema.safeParse({
        kind: 'warehouse',
        name: 'Late',
        description: null,
        source: 'grants_payment',
        measures: { '00000000-0000-4000-8000-000000000001': 'count' },
        groupBy: {},
        filters: {
          '00000000-0000-4000-8000-000000000002': { field: 'due_on', operator: 'lt', value },
        },
      }).success;
    expect(body('day:today')).toBe(true);
    expect(body('day:tomorrow')).toBe(false);
  });
});

describe('a period of time', () => {
  it('is over once its last month is', () => {
    expect(periodIsOver('2026-11', 'month', '2026-12')).toBe(true);
    expect(periodIsOver('2026-12', 'month', '2026-12')).toBe(false);
    expect(periodIsOver('2026-Q3', 'quarter', '2026-10')).toBe(true);
    expect(periodIsOver('2026-Q4', 'quarter', '2026-12')).toBe(false);
    expect(periodIsOver('2026', 'year', '2027-01')).toBe(true);
    expect(periodIsOver('2025-04/2026-03', 'financial_year', '2026-04')).toBe(true);
    expect(periodIsOver('2025-04/2026-03', 'financial_year', '2026-03')).toBe(false);
  });
});

describe('the ready-made dashboards', () => {
  it('add up awards as they stand, as Home does (#1165)', () => {
    const awards = readyMadeDashboards
      .flatMap(({ tiles }) => tiles)
      .filter(({ source }) => source === 'commitment');
    expect(awards.length).toBeGreaterThan(1);
    for (const { name, measure } of awards) {
      expect(measure, name).toBe('sum.current_amount_minor');
    }
  });

  const tiles = readyMadeDashboards.flatMap(({ tool, tiles }) =>
    tiles.map((tile) => ({ tool, tile })),
  );

  it('are one for each tool with something to report, and none for the rest', () => {
    const tools = readyMadeDashboards.map(({ tool }) => tool);
    expect(new Set(tools).size).toBe(tools.length);
    const withTables = new Set(Object.values(warehouseTables).map(({ module }) => module));
    // The platform's own tables are a calendar and totals kept for the rest. A new tool with a
    // table needs a dashboard here.
    withTables.delete('platform');
    expect([...withTables].filter((tool) => !(tools as string[]).includes(tool))).toEqual([]);
    for (const tool of tools) expect(Object.keys(modules)).toContain(tool);
  });

  it.each(tiles.map(({ tool, tile }) => [`${tool}: ${tile.name}`, tile] as const))(
    '%s is a report that can be saved and drawn as it says',
    (_, tile) => {
      const report = reportOfTile(tile);
      expect(reportDefinitionInputSchema.safeParse(report).error).toBeUndefined();
      expect(chartsFor(report)).toContain(tile.chart);
      // Two currencies are never added together.
      const { columns } = warehouseTables[tile.source] as { columns: object };
      if (/_minor$/.test(tile.measure) && Object.hasOwn(columns, 'currency')) {
        expect(tile.groupBy).toContain('currency');
      }
      // Case Management holds small numbers back, so its services are never added together.
      if (tile.source === 'case_month') expect(tile.groupBy).toContain('service_id');
    },
  );

  it('name each tile once on its dashboard, with headline figures first', () => {
    for (const { tool, tiles } of readyMadeDashboards) {
      expect(new Set(tiles.map(({ name }) => name)).size, tool).toBe(tiles.length);
      const firstOther = tiles.findIndex(({ chart }) => chart !== 'figure');
      expect(
        tiles.slice(firstOther).some(({ chart }) => chart === 'figure'),
        tool,
      ).toBe(false);
      expect(tiles.filter(({ chart }) => chart === 'figure').length, tool).toBeLessThanOrEqual(4);
    }
  });
});
