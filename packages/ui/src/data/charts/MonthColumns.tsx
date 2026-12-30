// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId } from 'react';

import { cx } from '../../cx.ts';

/** One part of every column, stacked in the order given, the first at the bottom. */
export interface MonthSeries {
  key: string;
  label: string;
  /** The colour of its blocks and its key. Red and amber are for ratings alone. */
  tone: 'success' | 'info' | 'warning' | 'muted' | 'red' | 'amber';
}

export interface MonthColumn {
  /** `YYYY-MM`. */
  month: string;
  /** The amount of each series this month, by its key. Missing means none. */
  values: Readonly<Record<string, number>>;
}

export interface MonthColumnsProps {
  /** What the chart shows, said above it and to screen readers. */
  title: string;
  series: readonly MonthSeries[];
  columns: readonly MonthColumn[];
  /** How an amount reads, such as "£1,250". */
  format: (value: number) => string;
  /** The amounts are counts, so the scale's middle is a whole number too. */
  whole?: boolean;
  /** How a month reads under its column, such as "Apr". */
  formatMonth: (month: string) => string;
  /** How a month is said in full on its button, such as "April 2027"; formatMonth where left out. */
  nameMonth?: (month: string) => string;
  /** The month the columns after it are a forecast from; a line marks it. */
  now?: string;
  /** The column picked, by month, drawn darker than the rest. */
  selected?: string | null;
  /** Called with a column's month when it is picked, which makes each column a button. */
  onSelect?: (month: string) => void;
  /** Says what picking a column does, such as "Show the payments in". */
  selectLabel?: string;
  className?: string;
}

const tones: Record<MonthSeries['tone'], string> = {
  success: 'bg-success',
  info: 'bg-info',
  warning: 'bg-warning',
  muted: 'bg-edge',
  // Striped, so red is told from amber without its colour.
  red: 'bg-(--rating-red) bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--color-surface)_3px_4.5px)]',
  amber: 'bg-(--rating-amber)',
};

/** A round top for the scale: 1, 2 or 5 times a power of ten, at or above `value`. */
export function roundTop(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 5, 10].find((times) => times * power >= value) ?? 10;
  return step * power;
}

/** A round top for counts, whose half is a whole number: 2, 4, 6, 8 or 10 times a power of ten. */
export function wholeTop(count: number): number {
  if (count <= 2) return 2;
  const power = 10 ** Math.floor(Math.log10(count));
  const step = [1, 2, 4, 6, 8, 10].find((times) => times * power >= count) ?? 10;
  return step * power;
}

/** The characters that fit across the narrowest panel on a screen, and on a phone. */
const PANEL_CHARACTERS = 80;
const PHONE_CHARACTERS = 48;

const total = (column: MonthColumn) =>
  Object.values(column.values).reduce((sum, value) => sum + value, 0);

/**
 * Money month by month, in columns stacked from parts such as paid,
 * liabilities and contingent payments, with a line where the past ends and
 * the forecast starts. Heights are percentages, so the chart is sharp at any
 * width. A screen reader is told the title and that the table beside it holds
 * the figures; where columns can be picked, each is a button that says its
 * month and total.
 */
export function MonthColumns({
  title,
  series,
  columns,
  format,
  whole = false,
  formatMonth,
  nameMonth = formatMonth,
  now,
  selected = null,
  onSelect,
  selectLabel = 'Show',
  className,
}: MonthColumnsProps) {
  const titleId = useId();
  const top = (whole ? wholeTop : roundTop)(Math.max(0, ...columns.map(total)));
  // A label may run past its own column, so only as many are written as fit
  // side by side: fewer on a phone, and fewer the longer they are.
  const longest = Math.max(1, ...columns.map(({ month }) => formatMonth(month).length));
  const wide = Math.ceil(columns.length / Math.floor(PANEL_CHARACTERS / (longest + 2)));
  const narrow =
    wide * Math.ceil(columns.length / wide / Math.floor(PHONE_CHARACTERS / (longest + 1)));
  const nowIndex = now === undefined ? -1 : columns.findIndex(({ month }) => month === now);

  return (
    <figure
      aria-labelledby={titleId}
      className={cx('flex flex-col gap-3 print:break-inside-avoid', className)}
    >
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <span id={titleId} className="text-body font-semibold text-ink">
          {title}
        </span>
        <span className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
          {series.map((part) => (
            <span key={part.key} className="inline-flex items-center gap-2">
              <span
                aria-hidden="true"
                className={cx(
                  'forced-outline inline-block size-3 rounded-sm forced-color-adjust-none print:[print-color-adjust:exact]',
                  tones[part.tone],
                )}
              />
              {part.label}
            </span>
          ))}
        </span>
      </figcaption>
      {/* The top grid label sits 1.25rem above the chart: leave room so it never
          runs into the title or the key. */}
      <div className="relative mt-3">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-56">
          {[1, 0.5].map((share) => (
            <div
              key={share}
              className="absolute inset-x-0 border-t border-divider"
              style={{ top: `${String((1 - share) * 100)}%` }}
            />
          ))}
        </div>
        <ol className="relative flex h-56 items-end gap-1 border-b border-edge sm:gap-2">
          {columns.map((column, index) => {
            const sum = total(column);
            const label = `${selectLabel} ${nameMonth(column.month)}: ${format(sum)}`;
            const parts = (
              <span
                className="flex w-full flex-col-reverse"
                style={{ height: `${String((sum / top) * 100)}%` }}
              >
                {series.map((part) => {
                  const value = column.values[part.key] ?? 0;
                  return value > 0 ? (
                    <span
                      key={part.key}
                      className={cx(
                        'forced-outline block w-full forced-color-adjust-none last:rounded-t-sm print:[print-color-adjust:exact]',
                        tones[part.tone],
                      )}
                      style={{ height: `${String((value / sum) * 100)}%` }}
                    />
                  ) : null;
                })}
              </span>
            );
            const picked = selected === column.month;
            return (
              <li
                key={column.month}
                className={cx(
                  'relative flex h-full min-w-0 flex-1 items-end',
                  index === nowIndex && 'border-l border-dashed border-edge pl-0.5 sm:pl-1',
                )}
              >
                {onSelect === undefined ? (
                  <span aria-hidden="true" className="flex h-full w-full items-end">
                    {parts}
                  </span>
                ) : (
                  <button
                    type="button"
                    aria-label={label}
                    aria-pressed={picked}
                    onClick={() => {
                      onSelect(column.month);
                    }}
                    className={cx(
                      'flex h-full w-full items-end rounded-sm transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                      selected !== null && !picked && 'opacity-45',
                    )}
                  >
                    {parts}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        {/* Over the columns, so a tall one at the left never hides the figure. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-56">
          {[1, 0.5].map((share) => (
            <span
              key={share}
              className="absolute left-0 -mt-5 rounded-sm bg-surface pr-1 text-xs tabular-nums text-muted"
              style={{ top: `${String((1 - share) * 100)}%` }}
            >
              {format(top * share)}
            </span>
          ))}
        </div>
        <div aria-hidden="true" className="mt-2 flex gap-1 sm:gap-2">
          {columns.map((column, index) => (
            <span
              key={column.month}
              className={cx(
                'flex min-w-0 flex-1 justify-center text-xs whitespace-nowrap tabular-nums',
                index === nowIndex ? 'font-semibold text-ink' : 'text-muted',
              )}
            >
              {(index % wide === 0 || index === nowIndex) && (
                <span
                  className={cx(index % narrow !== 0 && index !== nowIndex && 'hidden sm:inline')}
                >
                  {formatMonth(column.month)}
                </span>
              )}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
