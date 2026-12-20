// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatMoney, isCurrency } from '@pixel-scientists/domain/platform';
import { DataTable } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { ReportDefinition, ReportResult } from '../../contracts/index.ts';
import { columnWords, isMinorUnits, measureWords, plainName } from '../format.ts';

type Cell = ReportResult['rows'][number][number];
interface Line {
  cells: readonly Cell[];
  index: number;
}

const show = (value: Cell): string =>
  value === null
    ? 'None'
    : typeof value === 'number'
      ? value.toLocaleString('en-GB')
      : String(value);

/** A stored choice such as `charitable_incorporated_organisation`, in words; anything else as it is. */
const STORED_CHOICE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/** A group's value: a stored choice in words, so a chart and table read as plain English. */
const showGroup = (value: Cell): string =>
  typeof value === 'string' && STORED_CHOICE.test(value) ? plainName(value) : show(value);

/** A measure's value: money kept in minor units shown in major units, with pence. */
const showMeasure = (value: Cell, measure: string, currency?: Cell): string =>
  typeof value === 'number' && isMinorUnits(measure)
    ? typeof currency === 'string' && isCurrency(currency) && Number.isInteger(value)
      ? formatMoney({ amountMinor: value, currency })
      : (value / 100).toLocaleString('en-GB', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
    : show(value);

/** A measure such as `sum.amount_minor` in words: "Sum of amount"; `count` is "How many". */
const measureName = measureWords;

/** The most bars a chart draws; past it, the table still has every row. */
export const MAX_BARS = 25;

export interface Bar {
  label: string;
  value: number;
}

/**
 * The first measure by the groups, for a chart: one bar per row whose
 * measure is a number, labelled by its group values. Null when the result
 * has no group or no measure, so there is nothing to compare.
 */
export function barsOf(report: ReportDefinition, result: ReportResult): Bar[] | null {
  const groupAt = result.columns.flatMap(({ role }, index) => (role === 'group' ? [index] : []));
  const measureAt = result.columns.findIndex(({ role }) => role === 'measure');
  if (groupAt.length === 0 || measureAt < 0 || report.kind !== 'warehouse') return null;
  return result.rows.flatMap((cells) => {
    const value = cells[measureAt];
    if (typeof value !== 'number') return [];
    const measures: Record<string, string> = report.measures;
    const measure = measures[result.columns[measureAt]?.itemId ?? ''] ?? 'count';
    return [
      {
        label: groupAt.map((index) => showGroup(cells[index] ?? null)).join(', '),
        value: isMinorUnits(measure) ? value / 100 : value,
      },
    ];
  });
}

/**
 * Bars for figures, largest drawn full width. Each bar has its figure in
 * words beside it, so the chart reads the same without colour or sight.
 */
export function Bars({ label, bars }: { label: string; bars: readonly Bar[] }) {
  const shown = bars.slice(0, MAX_BARS);
  const most = Math.max(1, ...shown.map(({ value }) => Math.abs(value)));
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={label} className="flex flex-col gap-2">
        {shown.map((bar, index) => (
          <li key={index} className="grid grid-cols-[minmax(6rem,14rem)_1fr] items-center gap-3">
            <span className="truncate text-sm text-ink" title={bar.label}>
              {bar.label}
            </span>
            <span className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="h-3 rounded-full bg-accent"
                style={{ width: `${String(Math.max(1, (Math.abs(bar.value) / most) * 80))}%` }}
              />
              <span className="text-sm whitespace-nowrap text-muted tabular-nums">
                {bar.value.toLocaleString('en-GB')}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {bars.length > MAX_BARS && (
        <p className="text-sm text-muted">
          {`The chart shows the first ${String(MAX_BARS)} groups. The table has them all.`}
        </p>
      )}
    </div>
  );
}

/** What a measure column is called, for a chart's label. */
export function measureLabel(report: ReportDefinition, result: ReportResult): string {
  const measures: Record<string, string> = report.kind === 'warehouse' ? report.measures : {};
  const measureId = result.columns.find(({ role }) => role === 'measure')?.itemId ?? '';
  return measureName(measures[measureId] ?? 'count');
}

/** A warehouse report's figures, in the order the response gives them, with a chart above when there are groups to compare unless `chart` is false. */
export function WarehouseResult({
  report,
  result,
  chart = true,
  captionHidden = false,
}: {
  report: ReportDefinition;
  result: ReportResult;
  chart?: boolean;
  /** For a place whose heading already names the report, such as a dashboard tile. */
  captionHidden?: boolean;
}) {
  const groups: Record<string, string> = report.groupBy;
  const measures: Record<string, string> = report.kind === 'warehouse' ? report.measures : {};
  // Money is shown in its currency when the report is grouped by one (#244).
  const currencyAt = result.columns.findIndex(
    ({ itemId, role }) => role === 'group' && groups[itemId] === 'currency',
  );
  const addsMoney = Object.values(measures).some(isMinorUnits);
  const columns: Column<Line>[] = result.columns.map(({ itemId, role }, index) => ({
    key: itemId,
    header:
      role === 'group'
        ? plainName(columnWords(groups[itemId] ?? ''))
        : measureName(measures[itemId] ?? 'count'),
    rowHeader: index === 0,
    align: role === 'measure' ? 'end' : 'start',
    cell: (line) =>
      role === 'group'
        ? showGroup(line.cells[index] ?? null)
        : showMeasure(
            line.cells[index] ?? null,
            measures[itemId] ?? 'count',
            currencyAt === -1 ? undefined : line.cells[currencyAt],
          ),
  }));
  const bars = chart ? barsOf(report, result) : null;
  return (
    <div className="flex flex-col gap-4">
      {bars !== null && bars.length > 1 && (
        <Bars label={`${report.name}: ${measureLabel(report, result)} by group`} bars={bars} />
      )}
      <DataTable
        caption={`${report.name}: figures`}
        captionHidden={captionHidden}
        columns={columns}
        rows={result.rows.map((cells, index) => ({ cells, index }))}
        rowKey={(line) => String(line.index)}
        empty={<p>This report found no rows. Check its filters, then run it again.</p>}
      />
      {addsMoney && currencyAt === -1 && (
        <p className="text-body text-muted">
          Amounts in different currencies are added together here. Group by currency to keep them
          apart and show each one.
        </p>
      )}
      {result.truncated && (
        <p className="text-body text-muted">Only the first 1,000 rows are shown.</p>
      )}
    </div>
  );
}
