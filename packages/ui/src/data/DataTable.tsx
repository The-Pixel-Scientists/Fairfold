// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';

import { Checkbox } from '../Checkbox.tsx';
import { cx } from '../cx.ts';

export interface Column<Row> {
  /** Names the column. `sort` and `onSortChange` use it. */
  key: string;
  /** The heading, in sentence case and a word or two, such as "Amount requested". */
  header: ReactNode;
  /** What the column shows for a row. */
  cell: (row: Row) => ReactNode;
  /** `end` for numbers, amounts and anything else that should line up on the right. */
  align?: 'start' | 'end';
  /** Turns the heading into a button that sorts by this column. */
  sortable?: boolean;
  /** The column names each row, so a screen reader reads it with every other cell. Use it once. */
  rowHeader?: boolean;
}

export interface SortState {
  key: string;
  direction: 'ascending' | 'descending';
}

/** Tick boxes for choosing rows, to act on several at once. */
export interface RowSelection<Row> {
  /** The `rowKey` of each row chosen. */
  selected: ReadonlySet<string>;
  onSelectedChange: (selected: ReadonlySet<string>) => void;
  /** Names a row's box by what ticking it chooses, such as "Select Riverside Lunch Club". */
  label: (row: Row) => string;
  /** Whether a row can be chosen. Without it, every row can. One that cannot has no box. */
  selectable?: (row: Row) => boolean;
}

export interface DataTableProps<Row> {
  /** Names the table, such as "Applications in the Spring round". */
  caption: string;
  /** Keeps the caption for screen readers only, when a heading already says it. */
  captionHidden?: boolean;
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  /** A value that is unique to each row and does not change when the rows are sorted. */
  rowKey: (row: Row) => string;
  /** The sorted column, shown in its heading and to assistive technology. */
  sort?: SortState;
  /** Called when a sortable heading is pressed. The table does not reorder rows; do that with the new sort. */
  onSortChange?: (sort: SortState) => void;
  /** Shown in place of the rows when there are none: what is empty and what to do next. */
  empty?: ReactNode;
  /** Adds a box to each row and one in the heading that chooses every row shown. Space chooses the focused row. */
  selection?: RowSelection<Row>;
  /** Called when Enter is pressed on a focused row. Give a row a link as well, for a pointer. */
  onOpenRow?: (row: Row) => void;
  /** Called when "?" is pressed on a focused row, to show the keyboard shortcuts. */
  onHelp?: () => void;
}

/** What a person can Tab to inside a row. */
const CONTROLS = 'a[href], button, input, select, textarea';

/** On a touch screen a link in a cell gets taller, so a thumb finds it. */
// Narrower side padding in a narrow table, such as one in a page's side column,
// so a few short columns fit without a sideways scroll for a handful of pixels.
const cell =
  'px-2 py-2 whitespace-nowrap @xl:px-3 print:px-1.5 print:whitespace-normal pointer-coarse:[&_a]:inline-block pointer-coarse:[&_a]:py-2.5';

/** Which ends of a sideways-scrolling region have more to show. */
interface Overflow {
  start: boolean;
  end: boolean;
}

/** Watches a scrolling region, so each end can show a shade while there is more that way. */
function useOverflow(region: RefObject<HTMLDivElement | null>): Overflow {
  const [overflow, setOverflow] = useState<Overflow>({ start: false, end: false });
  useEffect(() => {
    const element = region.current;
    if (element === null) return;
    const update = () => {
      const room = element.scrollWidth - element.clientWidth;
      // scrollLeft runs negative in a right-to-left page.
      const along = Math.abs(element.scrollLeft);
      const next = { start: along > 1, end: along < room - 1 };
      setOverflow((now) => (now.start === next.start && now.end === next.end ? now : next));
    };
    update();
    element.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    return () => {
      element.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [region]);
  return overflow;
}

const shade = 'pointer-events-none absolute inset-y-0 w-8 from-ink/20 to-transparent';

function SortIcon({ direction }: { direction: SortState['direction'] | undefined }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={cx('size-3.5 shrink-0', direction === undefined && 'opacity-50')}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {direction === 'ascending' ? (
        <path d="M8 13V3M4 7l4-4 4 4" />
      ) : direction === 'descending' ? (
        <path d="M8 3v10M4 9l4 4 4-4" />
      ) : (
        <path d="M5 6.5l3-3 3 3M5 9.5l3 3 3-3" />
      )}
    </svg>
  );
}

/**
 * A table for staff to scan and sort. It sits in a named, focusable region
 * that scrolls sideways, so a wide table never widens the page and a keyboard
 * user can scroll it. While there is more to one side, that edge shows a
 * shade, so a cut-off column reads as more and not as the end. The region is positioned, so visually hidden text in a
 * far-right cell stays inside it. A sortable heading is a button, and the sorted column
 * is marked with `aria-sort` and an arrow. Cells do not wrap, so give a long
 * cell its own wrapping element. Sorting is yours to do: the table shows the
 * rows in the order it is given. It fills the width of its parent, so put it
 * in a block or a column, not in a row that sizes itself to its content.
 */
export function DataTable<Row>({
  caption,
  captionHidden = false,
  columns,
  rows,
  rowKey,
  sort,
  onSortChange,
  empty,
  selection,
  onOpenRow,
  onHelp,
}: DataTableProps<Row>) {
  const captionId = useId();
  const body = useRef<HTMLTableSectionElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const overflow = useOverflow(region);
  const [current, setCurrent] = useState(0);
  const roving = selection !== undefined || onOpenRow !== undefined;
  const active = Math.min(current, Math.max(rows.length - 1, 0));
  const keys = rows.map(rowKey);
  const canChoose = (row: Row | undefined) =>
    row !== undefined && (selection?.selectable?.(row) ?? true);
  const choosable = keys.filter((_, index) => canChoose(rows[index]));
  const chosen = choosable.filter((key) => selection?.selected.has(key));

  // Roving focus: Tab stops at the focused row, then at what is inside it, and skips every other row's controls.
  useLayoutEffect(() => {
    if (!roving) return;
    body.current?.querySelectorAll<HTMLElement>(':scope > tr[data-row]').forEach((row, index) => {
      for (const control of row.querySelectorAll<HTMLElement>(CONTROLS)) {
        if (index !== active) {
          control.tabIndex = -1;
          control.dataset['roving'] = '';
        } else if (control.dataset['roving'] !== undefined) {
          control.removeAttribute('tabindex');
          delete control.dataset['roving'];
        }
      }
    });
  });

  function focusRow(index: number) {
    const target = body.current?.querySelectorAll<HTMLElement>(':scope > tr[data-row]')[index];
    target?.focus();
  }

  function toggle(key: string, on: boolean) {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (on) next.add(key);
    else next.delete(key);
    selection.onSelectedChange(next);
  }

  function handleKey(event: KeyboardEvent<HTMLTableRowElement>, index: number, row: Row) {
    // Keys pressed on a link or box inside the row are theirs.
    if (event.target !== event.currentTarget) return;
    const last = rows.length - 1;
    const key = keys[index] ?? '';
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusRow(Math.min(index + 1, last));
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusRow(Math.max(index - 1, 0));
        break;
      case 'Home':
        event.preventDefault();
        focusRow(0);
        break;
      case 'End':
        event.preventDefault();
        focusRow(last);
        break;
      case 'Enter':
        if (onOpenRow) {
          event.preventDefault();
          onOpenRow(row);
        }
        break;
      case ' ':
        if (selection && canChoose(row)) {
          event.preventDefault();
          toggle(key, !selection.selected.has(key));
        }
        break;
      case '?':
        if (onHelp) {
          event.preventDefault();
          onHelp();
        }
        break;
      default:
    }
  }

  const nothing = rows.length === 0 && empty !== undefined;

  return (
    // min-w-0, so the table scrolls inside a flex or grid item rather than widening it.
    // The size container is this box and not the scrolling region: in Safari, a
    // size container that scrolls, inside another box, can jump the page as a
    // button elsewhere is pressed, so the press lands beside the button.
    <div className="@container relative min-w-0">
      <div
        ref={region}
        role="region"
        aria-labelledby={captionId}
        tabIndex={0}
        className="relative overflow-x-auto"
      >
        <table data-part="table" className="min-w-full border-collapse text-body">
          <caption
            id={captionId}
            className={cx(
              'caption-top text-start',
              captionHidden
                ? 'sr-only'
                : 'w-[100cqw] pb-2 text-lg font-semibold tracking-tight wrap-anywhere text-ink',
            )}
          >
            {caption}
          </caption>
          {/* An empty table keeps its headings for screen readers but shows only
              what is empty and what to do next: a row of headings over nothing
              is noise, and a record page can hold several. The headings are then
              words alone, as Tab would stop on a button nobody can see. */}
          <thead className={cx(nothing && 'sr-only')}>
            <tr className="border-b border-edge/40">
              {selection && (
                <th scope="col" className={cx(cell, 'w-0')}>
                  {nothing ? (
                    'Select'
                  ) : (
                    <Checkbox
                      label="Select all on this page"
                      labelHidden
                      checked={choosable.length > 0 && chosen.length === choosable.length}
                      indeterminate={chosen.length > 0 && chosen.length < choosable.length}
                      onCheckedChange={(on) => {
                        const next = new Set(selection.selected);
                        for (const key of choosable) {
                          if (on) next.add(key);
                          else next.delete(key);
                        }
                        selection.onSelectedChange(next);
                      }}
                    />
                  )}
                </th>
              )}
              {columns.map((column) => {
                const direction = sort?.key === column.key ? sort.direction : undefined;
                const end = column.align === 'end';
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={direction}
                    className={cx(
                      cell,
                      'text-sm font-medium',
                      direction === undefined ? 'text-muted' : 'text-ink',
                      end ? 'text-end' : 'text-start',
                    )}
                  >
                    {column.sortable && !nothing ? (
                      <button
                        type="button"
                        onClick={() => {
                          onSortChange?.({
                            key: column.key,
                            direction: direction === 'ascending' ? 'descending' : 'ascending',
                          });
                        }}
                        className={cx(
                          '-mx-1 inline-flex min-h-target items-center gap-1 rounded-sm px-1 font-medium',
                          'transition-colors duration-(--motion-fast) ease-standard hover:text-ink',
                          end && 'flex-row-reverse',
                        )}
                      >
                        {column.header}
                        <SortIcon direction={direction} />
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody ref={body}>
            {rows.map((row, index) => (
              <tr
                key={keys[index]}
                data-row=""
                {...(roving && {
                  tabIndex: index === active ? 0 : -1,
                  onFocus: () => {
                    setCurrent(index);
                  },
                  onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
                    handleKey(event, index, row);
                  },
                })}
                className={cx(
                  'border-b border-divider transition-colors duration-(--motion-fast) ease-standard',
                  selection?.selected.has(keys[index] ?? '')
                    ? 'bg-accent-soft/60'
                    : 'hover:bg-sunken/60',
                  roving && '-outline-offset-2',
                )}
              >
                {selection && (
                  <td className={cx(cell, 'w-0')}>
                    {canChoose(row) && (
                      <Checkbox
                        label={selection.label(row)}
                        labelHidden
                        checked={selection.selected.has(keys[index] ?? '')}
                        onCheckedChange={(on) => {
                          toggle(keys[index] ?? '', on);
                        }}
                      />
                    )}
                  </td>
                )}
                {columns.map((column) => {
                  const className = cx(
                    cell,
                    column.align === 'end' ? 'text-end tabular-nums' : 'text-start',
                  );
                  return column.rowHeader ? (
                    <th key={column.key} scope="row" className={cx(className, 'font-medium')}>
                      {column.cell(row)}
                    </th>
                  ) : (
                    <td key={column.key} className={className}>
                      {column.cell(row)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {nothing && (
              <tr>
                {/* No side padding: with the headings hidden, the message lines up with
                    the text around the table rather than with columns no one sees. */}
                <td colSpan={columns.length + (selection ? 1 : 0)} className="py-2">
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {overflow.start && (
        <div
          aria-hidden="true"
          data-shade="start"
          className={cx(shade, 'start-0 bg-linear-to-r rtl:bg-linear-to-l')}
        />
      )}
      {overflow.end && (
        <div
          aria-hidden="true"
          data-shade="end"
          className={cx(shade, 'end-0 bg-linear-to-l rtl:bg-linear-to-r')}
        />
      )}
    </div>
  );
}
