// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId } from 'react';
import type { ReactNode } from 'react';

import { cx } from '../cx.ts';

/** One value on a date, as YYYY-MM-DD. */
export interface DatedValue {
  date: string;
  value: number;
}

export interface RunningTotalChartProps {
  /** What the chart shows, said above it and to screen readers, such as "Spending over time". */
  title: string;
  /** The running total, one point a date, earliest first. */
  points: readonly DatedValue[];
  /** What the points are called in the legend and on each point, such as "Spent". */
  pointsLabel: string;
  /** The total planned by each date, earliest first, drawn dashed behind the points. */
  plan?: readonly DatedValue[];
  planLabel?: string;
  /** A ceiling across the chart, such as the amount agreed, with its words. */
  ceiling?: { value: number; label: string };
  /** How a value reads, such as "£1,250". */
  format: (value: number) => string;
  /** How a date reads, such as "30 November 2026". */
  formatDate: (date: string) => string;
  className?: string;
}

const DAY = 24 * 60 * 60 * 1000;

/** The words shown on hovering a point: its date, then its value. */
function Tip({ across, date, children }: { across: number; date: string; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'pointer-events-none absolute bottom-4 z-10 hidden w-max max-w-48 rounded-md border border-divider bg-surface px-2.5 py-1.5 text-xs text-ink shadow-(--shadow-raised) group-hover:block',
        across > 0.6 ? 'right-0' : 'left-0',
      )}
    >
      <span className="block text-muted">{date}</span>
      <span className="block font-semibold tabular-nums">{children}</span>
    </span>
  );
}
const timeOf = (date: string) => Date.parse(`${date}T00:00:00Z`);
const percent = (fraction: number) => `${(fraction * 100).toFixed(3)}%`;

/**
 * A running total over time, such as money spent, against a dashed plan and
 * a ceiling. Lines are drawn in a stretched SVG with strokes that keep their
 * width; points and words are HTML placed by percentage, so they stay round
 * and readable at any width. Hovering a point shows its date and value, and
 * a screen reader reads each point, and each planned point, in a list; the
 * value lines are labelled so the chart reads without hovering. Show the same figures in a
 * table beside it, which is how a keyboard or a printout reads them.
 */
export function RunningTotalChart({
  title,
  points,
  pointsLabel,
  plan = [],
  planLabel = 'Planned',
  ceiling,
  format,
  formatDate,
  className,
}: RunningTotalChartProps) {
  const titleId = useId();
  const dates = [...points, ...plan].map(({ date }) => timeOf(date));
  if (dates.length === 0) return null;
  let start = Math.min(...dates);
  let end = Math.max(...dates);
  // One date alone still needs a width to stand in.
  if (end - start < DAY) {
    start -= 15 * DAY;
    end += 15 * DAY;
  }
  const top =
    Math.max(
      ceiling?.value ?? 0,
      ...points.map(({ value }) => value),
      ...plan.map(({ value }) => value),
    ) || 1;
  const x = (date: string) => (timeOf(date) - start) / (end - start);
  const y = (value: number) => 1 - value / (top * 1.08);
  const line = (series: readonly DatedValue[]) =>
    series
      .map(({ date, value }) => `${(x(date) * 1000).toFixed(1)},${(y(value) * 1000).toFixed(1)}`)
      .join(' ');

  return (
    <figure aria-labelledby={titleId} className={cx('flex flex-col gap-3', className)}>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <span id={titleId} className="text-body font-semibold text-ink">
          {title}
        </span>
        <span className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
          <span className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="forced-mark inline-block h-0.5 w-5 rounded-full bg-info"
            />
            {pointsLabel}
          </span>
          {plan.length > 0 && (
            <span className="inline-flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block w-5 border-t-2 border-dashed border-edge"
              />
              {planLabel}
            </span>
          )}
        </span>
      </figcaption>
      <div className="relative h-56 border-b border-l border-divider sm:h-64">
        <svg
          aria-hidden="true"
          className="absolute inset-0 size-full overflow-visible"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
        >
          {[0.5, 1].map((share) => (
            <line
              key={share}
              x1="0"
              x2="1000"
              y1={y(top * share) * 1000}
              y2={y(top * share) * 1000}
              className="stroke-divider"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {ceiling !== undefined && (
            <line
              x1="0"
              x2="1000"
              y1={y(ceiling.value) * 1000}
              y2={y(ceiling.value) * 1000}
              className="stroke-edge"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {plan.length > 1 && (
            <polyline
              points={line(plan)}
              fill="none"
              className="stroke-edge"
              strokeWidth="2"
              strokeDasharray="6 5"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {points.length > 1 && (
            <polyline
              points={line(points)}
              fill="none"
              className="stroke-info"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {ceiling !== undefined && (
          <span
            className="absolute right-1 -translate-y-full pb-0.5 text-xs text-muted"
            style={{ top: percent(y(ceiling.value)) }}
          >
            {ceiling.label} {format(ceiling.value)}
          </span>
        )}
        {/* The value lines' figures, but for one the ceiling already names. */}
        {[0.5, 1]
          .filter((share) => top * share !== ceiling?.value)
          .map((share) => (
            <span
              key={share}
              aria-hidden="true"
              className="absolute left-1 -translate-y-full pb-0.5 text-xs text-muted tabular-nums"
              style={{ top: percent(y(top * share)) }}
            >
              {format(top * share)}
            </span>
          ))}
        {plan.length > 0 && (
          <ol role="list" aria-label={planLabel} className="absolute inset-0">
            {plan.map((point) => (
              <li
                key={point.date}
                className="group absolute size-0"
                style={{ left: percent(x(point.date)), top: percent(y(point.value)) }}
              >
                <span className="sr-only">
                  {formatDate(point.date)}: {planLabel} {format(point.value)}
                </span>
                <span
                  aria-hidden="true"
                  className="absolute -top-3 -left-3 grid size-6 place-items-center rounded-full"
                >
                  <span className="size-2.5 rounded-full border-2 border-edge bg-surface" />
                </span>
                <Tip across={x(point.date)} date={formatDate(point.date)}>
                  {planLabel} {format(point.value)}
                </Tip>
              </li>
            ))}
          </ol>
        )}
        <ol role="list" aria-label={pointsLabel} className="absolute inset-0">
          {points.map((point) => {
            const words = `${formatDate(point.date)}: ${pointsLabel} ${format(point.value)}`;
            const across = x(point.date);
            return (
              <li
                key={point.date}
                className="group absolute size-0"
                style={{ left: percent(across), top: percent(y(point.value)) }}
              >
                <span className="sr-only">{words}</span>
                <span
                  aria-hidden="true"
                  className="absolute -top-3 -left-3 grid size-6 place-items-center rounded-full"
                >
                  <span
                    aria-hidden="true"
                    className="forced-mark size-2.5 rounded-full bg-info ring-2 ring-surface"
                  />
                </span>
                <Tip across={across} date={formatDate(point.date)}>
                  {format(point.value)}
                </Tip>
              </li>
            );
          })}
        </ol>
      </div>
      <div aria-hidden="true" className="flex justify-between gap-4 text-xs text-muted">
        <span>{formatDate(new Date(start).toISOString().slice(0, 10))}</span>
        <span>{formatDate(new Date(end).toISOString().slice(0, 10))}</span>
      </div>
    </figure>
  );
}
