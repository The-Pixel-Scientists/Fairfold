// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  formatNumber,
  formatMoney,
  isCurrency,
  minorDigitsOf,
} from '@pixel-scientists/domain/platform';
import { DataTable } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { groupOf } from '../../contracts/index.ts';
import type { ReportDefinition, ReportResult, TimeBucket } from '../../contracts/index.ts';
import {
  groupWords,
  isMinorUnits,
  measureWords,
  plainName,
  periodShort,
  periodWords,
} from '../format.ts';

type Cell = ReportResult['rows'][number][number];
interface Line {
  cells: readonly Cell[];
  index: number;
}

const show = (value: Cell): string =>
  value === null ? 'None' : typeof value === 'number' ? formatNumber(value) : String(value);

/** A stored choice such as `charitable_incorporated_organisation`, in words; anything else as it is. */
const STORED_CHOICE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/**
 * A group's value: a stored choice in words, so a chart and table read as
 * plain English, and a row with no value in that column as "Not set", such
 * as an application with no decision yet.
 */
const showGroup = (value: Cell): string =>
  value === null
    ? 'Not set'
    : typeof value === 'boolean'
      ? value
        ? 'Yes'
        : 'No'
      : typeof value === 'string' && STORED_CHOICE.test(value)
        ? plainName(value)
        : show(value);

/**
 * A group's value as a person reads it: a period of time in words, a
 * programme, round or organisation by the name the result gives it, and
 * anything else as showGroup has it.
 */
function groupCell(
  report: ReportDefinition,
  result: ReportResult,
  itemId: string,
  value: Cell,
): string {
  const groups: Record<string, string> = report.groupBy;
  const { bucket } = groupOf(groups[itemId] ?? '');
  if (bucket !== null && typeof value === 'string') return periodWords(value, bucket);
  const name = typeof value === 'string' ? result.names[itemId]?.[value] : undefined;
  return name ?? showGroup(value);
}

/**
 * The period of time a result is grouped by, where that is its only group,
 * or its only group besides a currency that every row shares: money paid by
 * quarter, in pounds, is still one figure over time.
 */
export function timeBucketOf(report: ReportDefinition, result: ReportResult): TimeBucket | null {
  const groups: Record<string, string> = report.groupBy;
  const grouped = result.columns.flatMap(({ role, itemId }, index) =>
    role === 'group' ? [{ index, group: groups[itemId] ?? '' }] : [],
  );
  const timed = grouped.filter(({ group }) => groupOf(group).bucket !== null);
  const others = grouped.filter(({ group }) => groupOf(group).bucket === null);
  const [time] = timed;
  if (timed.length !== 1 || time === undefined) return null;
  const [currency] = others;
  const oneCurrency =
    others.length === 0 ||
    (others.length === 1 &&
      currency?.group === 'currency' &&
      new Set(result.rows.map((cells) => cells[currency.index])).size <= 1);
  return oneCurrency ? groupOf(time.group).bucket : null;
}

/** How many minor units make one of a currency: 100, or 1 for yen. 100 where the rows name none. */
const scaleOf = (currency: Cell | undefined): number =>
  typeof currency === 'string' && isCurrency(currency) ? 10 ** minorDigitsOf(currency) : 100;

/** A measure's value: money kept in minor units shown in major units, with pence. */
const showMeasure = (value: Cell, measure: string, currency?: Cell): string =>
  typeof value === 'number' && isMinorUnits(measure)
    ? typeof currency === 'string' && isCurrency(currency) && Number.isInteger(value)
      ? formatMoney({ amountMinor: value, currency })
      : formatNumber(value / scaleOf(currency), {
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
  /** The figure as a person reads it, such as £12,500, where it is money. */
  text?: string;
  /** A period of time's short name, for under a column of a chart over time. */
  short?: string;
}

/** A bar's figure in words: money in its currency, anything else as a number. */
const barText = ({ text, value }: Bar): string => text ?? formatNumber(value);

/**
 * The measure a chart draws (#287): the first that adds up money, where the
 * report has one, since a report that counts awards and adds up their amount
 * is about the money; otherwise the first measure.
 */
export function chartMeasureAt(report: ReportDefinition, result: ReportResult): number {
  const measures: Record<string, string> = report.kind === 'warehouse' ? report.measures : {};
  const money = result.columns.findIndex(
    ({ role, itemId }) => role === 'measure' && isMinorUnits(measures[itemId] ?? 'count'),
  );
  return money >= 0 ? money : result.columns.findIndex(({ role }) => role === 'measure');
}

/** Where a result is grouped by currency, the column that holds it. */
const currencyColumn = (report: ReportDefinition, result: ReportResult): number => {
  const groups: Record<string, string> = report.groupBy;
  return result.columns.findIndex(
    ({ itemId, role }) => role === 'group' && groups[itemId] === 'currency',
  );
};

/**
 * The currency column, where every row has the same currency: a chart need
 * not name it on every bar ("Neighbourhood Fund, GBP"), since the figures
 * say it (#287).
 */
export function sharedCurrencyAt(report: ReportDefinition, result: ReportResult): number {
  const at = currencyColumn(report, result);
  if (at < 0 || result.rows.length === 0) return -1;
  return new Set(result.rows.map((cells) => cells[at])).size === 1 ? at : -1;
}

/**
 * The charted measure by the groups: one bar per row whose measure is a
 * number, labelled by its group values. A currency every row shares is left
 * out of the labels, and money reads in its currency. Null when the result
 * has no group or no measure, so there is nothing to compare.
 */
export function barsOf(report: ReportDefinition, result: ReportResult): Bar[] | null {
  const groupAt = result.columns.flatMap(({ role }, index) => (role === 'group' ? [index] : []));
  const measureAt = chartMeasureAt(report, result);
  if (groupAt.length === 0 || measureAt < 0 || report.kind !== 'warehouse') return null;
  const measures: Record<string, string> = report.measures;
  const measure = measures[result.columns[measureAt]?.itemId ?? ''] ?? 'count';
  const bucket = timeBucketOf(report, result);
  const groups: Record<string, string> = report.groupBy;
  const timeAt = groupAt.find(
    (index) => groupOf(groups[result.columns[index]?.itemId ?? ''] ?? '').bucket !== null,
  );
  const currencyAt = currencyColumn(report, result);
  const shared = sharedCurrencyAt(report, result);
  const labelled = groupAt.filter((index) => index !== shared);
  return result.rows.flatMap((cells) => {
    const value = cells[measureAt];
    if (typeof value !== 'number') return [];
    const first = cells[timeAt ?? groupAt[0] ?? 0];
    const currency = currencyAt === -1 ? undefined : cells[currencyAt];
    const money = isMinorUnits(measure);
    return [
      {
        label: (labelled.length === 0 ? groupAt : labelled)
          .map((index) =>
            groupCell(report, result, result.columns[index]?.itemId ?? '', cells[index] ?? null),
          )
          .join(', '),
        value: money ? value / scaleOf(currency) : value,
        ...(money && typeof currency === 'string' && isCurrency(currency)
          ? { text: showMeasure(value, measure, currency) }
          : {}),
        ...(bucket !== null && typeof first === 'string'
          ? { short: periodShort(first, bucket) }
          : {}),
      },
    ];
  });
}

/** The most columns a chart over time draws: the latest, where there are more. */
export const MAX_COLUMNS = 60;

/**
 * A figure over time, as columns in the order the periods came, oldest on the
 * left. Each column carries its period and figure in words for a screen
 * reader and on hover; the first and last periods name the axis.
 */
export function Columns({ label, bars }: { label: string; bars: readonly Bar[] }) {
  const shown = bars.slice(-MAX_COLUMNS);
  const most = Math.max(1, ...shown.map(({ value }) => Math.abs(value)));
  const highest = shown.find(({ value }) => Math.abs(value) === most);
  const first = shown[0];
  const last = shown.at(-1);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted tabular-nums">
        {`Highest: ${highest === undefined ? formatNumber(most) : barText(highest)}`}
      </p>
      <ol aria-label={label} className="flex h-40 items-end gap-px border-b border-edge">
        {shown.map((bar, index) => {
          const words = `${bar.label}: ${barText(bar)}`;
          return (
            <li
              key={index}
              className="flex h-full min-w-0 flex-1 flex-col justify-end"
              title={words}
            >
              <span className="sr-only">{words}</span>
              <span
                aria-hidden="true"
                className="w-full rounded-t-sm bg-accent"
                style={{
                  height: `${String(Math.max(bar.value === 0 ? 0 : 1, (Math.abs(bar.value) / most) * 100))}%`,
                }}
              />
            </li>
          );
        })}
      </ol>
      {first !== undefined && last !== undefined && (
        <p aria-hidden="true" className="flex justify-between gap-4 text-sm text-muted">
          <span>{first.short ?? first.label}</span>
          {shown.length > 1 && <span>{last.short ?? last.label}</span>}
        </p>
      )}
      {bars.length > MAX_COLUMNS && (
        <p className="text-sm text-muted">
          {`The chart shows the latest ${String(MAX_COLUMNS)}. The table has them all.`}
        </p>
      )}
    </div>
  );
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
      <ul aria-label={label} className="@container flex flex-col gap-2">
        {shown.map((bar, index) => (
          // In a narrow box, such as a phone or a dashboard tile, the name sits
          // above its bar. Beside it, the name took the room and no bar was drawn.
          <li
            key={index}
            className="grid grid-cols-1 items-center gap-x-3 gap-y-0.5 @md:grid-cols-[minmax(6rem,14rem)_1fr]"
          >
            <span className="text-sm wrap-anywhere text-ink @md:truncate" title={bar.label}>
              {bar.label}
            </span>
            <span className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="h-3 rounded-full bg-accent"
                style={{ width: `${String(Math.max(1, (Math.abs(bar.value) / most) * 80))}%` }}
              />
              <span className="text-sm whitespace-nowrap text-muted tabular-nums">
                {barText(bar)}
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

/** A result's chart: columns over time where it is grouped by a period alone, bars by group otherwise. */
export function Chart({
  report,
  result,
  bars,
}: {
  report: ReportDefinition;
  result: ReportResult;
  bars: readonly Bar[];
}) {
  const measure = measureLabel(report, result);
  return timeBucketOf(report, result) === null ? (
    <Bars label={`${report.name}: ${measure} by group`} bars={bars} />
  ) : (
    <Columns label={`${report.name}: ${measure} over time`} bars={bars} />
  );
}

/** What a measure column is called, for a chart's label. */
export function measureLabel(report: ReportDefinition, result: ReportResult): string {
  const measures: Record<string, string> = report.kind === 'warehouse' ? report.measures : {};
  const measureId = result.columns[chartMeasureAt(report, result)]?.itemId ?? '';
  return measureName(measures[measureId] ?? 'count');
}

/** Says that the figures do not count every score, when they do not. */
export function LeftOut({ result }: { result: ReportResult }) {
  if (result.leftOut !== true) return null;
  return (
    <p className="text-body text-muted">
      These figures leave out scores you can’t see: those of applications you have still to review,
      or declared a conflict of interest on. A colleague may see different figures.
    </p>
  );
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
        ? groupWords(groups[itemId] ?? '')
        : measureName(measures[itemId] ?? 'count'),
    rowHeader: index === 0,
    align: role === 'measure' ? 'end' : 'start',
    cell: (line) =>
      role === 'group'
        ? groupCell(report, result, itemId, line.cells[index] ?? null)
        : showMeasure(
            line.cells[index] ?? null,
            measures[itemId] ?? 'count',
            currencyAt === -1 ? undefined : line.cells[currencyAt],
          ),
  }));
  const bars = chart ? barsOf(report, result) : null;
  return (
    <div className="flex flex-col gap-4">
      {bars !== null && bars.length > 1 && <Chart report={report} result={result} bars={bars} />}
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
      <LeftOut result={result} />
      {result.truncated && (
        <p className="text-body text-muted">Only the first 1,000 rows are shown.</p>
      )}
    </div>
  );
}
