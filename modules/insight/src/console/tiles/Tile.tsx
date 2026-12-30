// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a dashboard shows its reports: each in a card, headline figures small
// and side by side, charts at half width and a wide heat map across the page.
// A saved dashboard and a ready-made one are drawn by the same code.

import { todayIn } from '@pixel-scientists/domain/platform';
import { cx, HeatTable, Link, RatingMark, useTenantTimeZone } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { groupOf, rateAgainst } from '../../contracts/index.ts';
import type { DashboardChart, ReportFigures, Target, TargetRating } from '../../contracts/index.ts';
import { barsOf, Chart, LeftOut, measureLabel, WarehouseResult } from '../reports/ReportResult.tsx';
import type { Drawn } from '../reports/ReportResult.tsx';
import { headlinesOf, targetWords } from './figure.ts';
import type { Headline, TrendPoint } from './figure.ts';
import { heatOf } from './heat.ts';

/** The month now where the organisation is, as `YYYY-MM`. */
export const useMonth = (): string => todayIn(useTenantTimeZone(), new Date()).slice(0, 7);

export const targetRatingWords: Record<TargetRating, string> = {
  green: 'On target',
  amber: 'Close to target',
  red: 'Off target',
};

/** The cards, in the dashboard's order. Each grows to fill the row it lands on. */
export function Tiles({ children }: { children: ReactNode }) {
  return (
    <ul role="list" className="flex flex-wrap gap-4">
      {children}
    </ul>
  );
}

const widths = {
  figure: 'min-w-[min(9.5rem,100%)] basis-[calc(25%-0.75rem)]',
  half: 'min-w-[min(22rem,100%)] basis-[calc(50%-0.5rem)]',
  full: 'min-w-0 basis-full',
} as const;

/** How wide a tile is: a heat map or a table over time needs the page, a headline a quarter of it. */
export function widthOf(chart: DashboardChart, report: Drawn | null): keyof typeof widths {
  if (chart === 'figure') return 'figure';
  const timed =
    report !== null &&
    Object.values(report.groupBy as Record<string, string>).some(
      (group) => groupOf(group).bucket !== null,
    );
  return chart === 'heat' && timed ? 'full' : 'half';
}

/** One tile: what it shows, a line on what it counts, and its figures. */
export function TileCard({
  title,
  note,
  width,
  to,
  children,
}: {
  title: string;
  note?: string | null;
  width: keyof typeof widths;
  /** The report behind the tile, which its title opens. */
  to?: string;
  children: ReactNode;
}) {
  return (
    <li
      className={cx(
        'flex grow flex-col gap-3 rounded-lg border border-divider bg-surface p-4 print:break-inside-avoid',
        widths[width],
      )}
    >
      <div className="flex flex-col gap-1">
        <h2
          className={
            width === 'figure'
              ? 'text-body font-medium text-ink'
              : 'text-lg font-semibold tracking-tight text-ink'
          }
        >
          {to === undefined ? (
            title
          ) : (
            <Link to={to} className="text-ink underline decoration-edge underline-offset-4">
              {title}
            </Link>
          )}
        </h2>
        {note !== null && note !== undefined && <p className="text-sm text-muted">{note}</p>}
      </div>
      {children}
    </li>
  );
}

function Trend({ label, points }: { label: string; points: readonly TrendPoint[] }) {
  const most = Math.max(1, ...points.map(({ value }) => Math.abs(value)));
  return (
    <div className="flex flex-col gap-1">
      <ol aria-label={label} className="flex h-10 items-end gap-px border-b border-edge">
        {points.map(({ words, value, current }) => (
          <li
            key={words}
            title={words}
            className="flex h-full min-w-0 max-w-6 flex-1 flex-col justify-end"
          >
            <span className="sr-only">{words}</span>
            <span
              aria-hidden="true"
              className={cx('w-full rounded-t-sm', current === true ? 'bg-accent' : 'bg-edge')}
              style={{
                height: `${String(value === 0 ? 0 : Math.max(4, (Math.abs(value) / most) * 100))}%`,
              }}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

function Rated({ headline, target, words }: { headline: Headline; target: Target; words: string }) {
  if (headline.value === null) return null;
  const rating = rateAgainst(headline.value, target);
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-body">
      <RatingMark rating={rating} />
      <span className="font-medium text-ink">{targetRatingWords[rating]}</span>
      <span className="text-sm text-muted">
        {target.better === 'higher' ? `Target: ${words} or more` : `Target: ${words} or less`}
      </span>
    </p>
  );
}

function Figure({
  report,
  figures,
  target,
  month,
}: {
  report: Drawn;
  figures: ReportFigures;
  target: Target | null;
  month: string;
}) {
  const headlines = headlinesOf(report, figures, month);
  if (headlines.length === 0) {
    return <p className="text-2xl font-semibold tracking-tight text-ink">None</p>;
  }
  return (
    <div className="mt-auto flex flex-col gap-3">
      {headlines.map((headline, index) => (
        <div key={index} className="flex flex-col gap-1">
          <p className="text-2xl font-semibold tracking-tight text-ink tabular-nums [overflow-wrap:anywhere]">
            {headline.text}
          </p>
          {headline.period !== undefined && (
            <p className="text-sm text-muted">
              {`${headline.period}${headline.soFar === true ? ' so far' : ''}`}
              {headline.change !== undefined && `. ${headline.change}.`}
            </p>
          )}
          {target !== null && headlines.length === 1 && (
            <Rated
              headline={headline}
              target={target}
              words={targetWords(report, figures, target.value)}
            />
          )}
          {headline.trend !== undefined && headline.trend.length > 1 && (
            <Trend label={`${report.name} over time`} points={headline.trend} />
          )}
        </div>
      ))}
      {target !== null && headlines.length > 1 && (
        <p className="text-sm text-muted">
          Not rated against its target, as the figure is in more than one currency.
        </p>
      )}
    </div>
  );
}

const Nothing = () => (
  <p className="text-body text-muted">Nothing to show yet, or the numbers are too small to show.</p>
);

interface FiguresProps {
  chart: DashboardChart;
  report: Drawn;
  figures: ReportFigures;
  target?: Target | null;
}

/** A report's figures as its tile draws them. One whose groups no longer fit its chart shows a table. */
function AsDrawn({ chart, report, figures, target = null }: FiguresProps) {
  const month = useMonth();
  if (chart === 'figure') {
    return <Figure report={report} figures={figures} target={target} month={month} />;
  }
  if (figures.rows.length === 0) return <Nothing />;
  if (chart === 'bar') {
    const bars = barsOf(report, figures, month);
    if (bars !== null) {
      return bars.length === 0 ? (
        <Nothing />
      ) : (
        <Chart report={report} result={figures} bars={bars} />
      );
    }
  }
  const heat = chart === 'heat' ? heatOf(report, figures) : null;
  if (heat !== null) {
    return (
      <>
        <HeatTable
          caption={`${report.name}: ${measureLabel(report, figures).toLowerCase()} by ${heat.rowsAre.toLowerCase()} and ${heat.columnsAre.toLowerCase()}`}
          rowsAre={heat.rowsAre}
          columns={heat.columns}
          rows={heat.rows}
          scale={heat.scale}
          words={heat.words}
          compact={heat.compact}
        />
        {(heat.allRows > heat.rows.length || heat.allColumns > heat.columns.length) && (
          <p className="text-sm text-muted">
            {`This shows ${String(heat.rows.length)} of ${String(heat.allRows)} rows and ${String(heat.columns.length)} of ${String(heat.allColumns)} columns. Shown as a table, the report has them all.`}
          </p>
        )}
      </>
    );
  }
  return (
    <WarehouseResult
      report={report}
      // The tile says it once, whatever it is drawn as.
      result={{ ...figures, leftOut: false }}
      chart={false}
      captionHidden
      month={month}
    />
  );
}

/** The figures, and a line under them where the reader cannot see every record they come from. */
export function TileFigures(props: FiguresProps) {
  return (
    <>
      <AsDrawn {...props} />
      <LeftOut result={props.figures} />
    </>
  );
}
