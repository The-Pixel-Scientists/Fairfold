// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '../../Button.tsx';
import { cx } from '../../cx.ts';
import { Link } from '../../router/Link.tsx';

/**
 * How values become colours. `one` runs from pale to strong in a single hue
 * between `min` and `max`, which the caller sets, so a step means the same on
 * every page. `two` runs either side of `middle`, orange below and blue
 * above, reaching full strength `reach` away from it.
 */
export type HeatScale =
  | { readonly kind: 'one'; readonly min: number; readonly max: number }
  | { readonly kind: 'two'; readonly middle: number; readonly reach: number };

export interface HeatCell {
  /** What the colour shows, on the table's scale. Null draws no colour. */
  value: number | null;
  /** What the cell says, such as "3.5" or "3 of 12". A cell with no value says why, such as "Not checked". */
  text: string;
  /** A fuller reading for a screen reader and a link's name. On a link it must contain `text`. */
  name?: string;
  /** A second line of small text, such as "2 to 5". */
  detail?: string;
  /** Rings the cell and joins it to the `marked` line of the key. */
  marked?: boolean;
  /** A path inside the app. The whole cell's text is the link. */
  to?: string;
}

export interface HeatColumn {
  key: string;
  label: ReactNode;
  /** A second line of small text under the heading. */
  detail?: ReactNode;
  /** A column of plain figures beside the colours, such as a mean. */
  plain?: boolean;
}

export interface HeatRow {
  key: string;
  /** The row's heading: text, or a link. */
  label: ReactNode;
  detail?: ReactNode;
  /** One for each column, in order. */
  cells: readonly HeatCell[];
}

export interface HeatTableProps {
  /** Names the table, for everyone who reads it by ear. */
  caption: string;
  /** What the rows are, such as "Application". */
  rowsAre: string;
  columns: readonly HeatColumn[];
  rows: readonly HeatRow[];
  scale: HeatScale;
  /** The words at the ends of the key, and in its middle for a two-way scale. */
  words: { readonly low: string; readonly high: string; readonly middle?: string };
  /** What a ringed cell means. Needed when any cell is marked. */
  marked?: string;
  /** Narrower columns, for a run of months or other short headings, so more of them fit. */
  compact?: boolean;
}

const STEPS = 7;

/** The most rows drawn at once. Past this a table is slow to draw and to read, so it is in pages. */
const PAGE = 100;

// Whole class names, so Tailwind finds them.
const one = [
  'bg-(--heat-one-1) text-(--heat-one-1-ink)',
  'bg-(--heat-one-2) text-(--heat-one-2-ink)',
  'bg-(--heat-one-3) text-(--heat-one-3-ink)',
  'bg-(--heat-one-4) text-(--heat-one-4-ink)',
  'bg-(--heat-one-5) text-(--heat-one-5-ink)',
  'bg-(--heat-one-6) text-(--heat-one-6-ink)',
  'bg-(--heat-one-7) text-(--heat-one-7-ink)',
] as const;
const two = [
  'bg-(--heat-two-1) text-(--heat-two-1-ink)',
  'bg-(--heat-two-2) text-(--heat-two-2-ink)',
  'bg-(--heat-two-3) text-(--heat-two-3-ink)',
  'bg-(--heat-two-4) text-(--heat-two-4-ink)',
  'bg-(--heat-two-5) text-(--heat-two-5-ink)',
  'bg-(--heat-two-6) text-(--heat-two-6-ink)',
  'bg-(--heat-two-7) text-(--heat-two-7-ink)',
] as const;

/** Which of the seven steps, from 0, a value falls in. Values past an end take the end's step. */
export function heatStep(value: number, scale: HeatScale): number {
  const [from, to] =
    scale.kind === 'one'
      ? [scale.min, scale.max]
      : [scale.middle - scale.reach, scale.middle + scale.reach];
  if (to <= from) return scale.kind === 'one' ? 0 : 3;
  const share = (value - from) / (to - from);
  // The small allowance keeps a value that belongs on an edge from falling under it as a fraction.
  return Math.min(STEPS - 1, Math.max(0, Math.floor(share * STEPS + 1e-9)));
}

const ring = 'outline-2 -outline-offset-3 outline-current outline-solid';

function Key({ scale, words, marked }: Pick<HeatTableProps, 'scale' | 'words' | 'marked'>) {
  const steps = scale.kind === 'one' ? one : two;
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{words.low}</span>
        <span aria-hidden="true" className="flex print:[print-color-adjust:exact]">
          {steps.map((step) => (
            <span key={step} className={cx('h-3.5 w-5 forced-color-adjust-none', step)} />
          ))}
        </span>
        <span>
          {words.high}
          {words.middle !== undefined && `. Grey: ${words.middle}`}
        </span>
      </p>
      {marked !== undefined && (
        <p className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="size-4 rounded-sm text-ink outline-2 -outline-offset-2 outline-current outline-solid"
          />
          {marked}
        </p>
      )}
    </div>
  );
}

function CellText({ cell, marked }: { cell: HeatCell; marked: string | undefined }) {
  const reading = `${cell.name ?? cell.text}${cell.marked && marked !== undefined ? `. ${marked}` : ''}`;
  const spoken = reading !== cell.text;
  const text = (
    <>
      <span aria-hidden={spoken || undefined}>{cell.text}</span>
      {spoken && <span className="sr-only">{reading}</span>}
    </>
  );
  return (
    <>
      {cell.to === undefined ? (
        text
      ) : (
        <Link
          to={cell.to}
          className="text-current underline decoration-current/50 underline-offset-2 hover:text-current hover:decoration-current focus-visible:outline-current"
        >
          {text}
        </Link>
      )}
      {cell.detail !== undefined && (
        <span className="block text-xs font-normal whitespace-nowrap">{cell.detail}</span>
      )}
    </>
  );
}

/**
 * A heat map that is a real table: row and column headings, and the number in
 * every cell, so the colour only ever backs up what the cell says. It scrolls
 * inside its own named, focusable box with its headings staying put, and on
 * paper it prints in colour. Over a hundred rows are in pages.
 */
export function HeatTable({
  caption,
  rowsAre,
  columns,
  rows,
  scale,
  words,
  marked,
  compact = false,
}: HeatTableProps) {
  const steps = scale.kind === 'one' ? one : two;
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages);
  const anyMarked = rows.some((row) => row.cells.some((cell) => cell.marked));
  return (
    <div className="flex flex-col gap-3">
      <Key scale={scale} words={words} marked={anyMarked ? marked : undefined} />
      <div
        role="region"
        aria-label={caption}
        tabIndex={0}
        className="relative max-h-[max(24rem,80dvh)] overflow-auto rounded-md border border-divider print:max-h-none print:overflow-visible"
      >
        <table className="w-full border-separate border-spacing-0 text-body">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky start-0 top-0 z-20 border-b border-divider bg-surface px-3 py-2 text-start align-bottom text-sm font-medium text-muted"
              >
                {rowsAre}
              </th>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cx(
                    'sticky top-0 z-10 max-w-40 border-b border-divider bg-surface py-2 text-center align-bottom text-sm font-medium text-ink',
                    compact ? 'min-w-14 px-1' : 'min-w-20 px-2',
                  )}
                >
                  {column.label}
                  {column.detail !== undefined && (
                    <span className="block text-xs font-normal text-muted">{column.detail}</span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice((at - 1) * PAGE, at * PAGE).map((row) => (
              <tr key={row.key}>
                <th
                  scope="row"
                  className="sticky start-0 z-10 max-w-56 min-w-32 border-b border-divider bg-surface px-3 py-2 text-start font-medium text-ink max-sm:max-w-36"
                >
                  {row.label}
                  {row.detail !== undefined && (
                    <span className="block text-sm font-normal text-muted">{row.detail}</span>
                  )}
                </th>
                {row.cells.map((cell, index) => {
                  const column = columns[index];
                  const coloured = cell.value !== null && column?.plain !== true;
                  return (
                    <td
                      key={column?.key ?? index}
                      className={cx(
                        'border-e-2 border-b-2 border-surface py-2 text-center tabular-nums print:[print-color-adjust:exact]',
                        compact ? 'px-1' : 'px-2',
                        coloured
                          ? cx('font-semibold', steps[heatStep(cell.value ?? 0, scale)])
                          : column?.plain === true && cell.value !== null
                            ? 'text-ink'
                            : 'text-sm text-muted',
                        cell.marked && ring,
                      )}
                    >
                      <CellText cell={cell} marked={marked} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav aria-label={`Pages of ${caption}`} className="flex flex-wrap items-center gap-4">
          <Button
            aria-disabled={at === 1 || undefined}
            onClick={() => {
              if (at > 1) setPage(at - 1);
            }}
          >
            Previous page
          </Button>
          <span role="status" className="text-body text-muted">
            Page {at} of {pages}
          </span>
          <Button
            aria-disabled={at === pages || undefined}
            onClick={() => {
              if (at < pages) setPage(at + 1);
            }}
          >
            Next page
          </Button>
        </nav>
      )}
    </div>
  );
}
