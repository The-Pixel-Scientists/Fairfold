// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The parts of a page that takes in many records from a file: saying which
// column holds what, the rows that could not be read, and the ones that
// could, a page at a time. The file is read in the browser and never sent.
// What each row means, and what to do with it, is the tool's own.

import { useState } from 'react';

import { Button, Checkbox, ChoiceField, DataTable, Disclosure, Panel } from '../index.ts';
import type { Column, UseSubmit } from '../index.ts';
import { count, counted } from './words.ts';

type FileRows = readonly (readonly string[])[];

const PAGE = 25;
const UNREAD_SHOWN = 20;
/** Enough rows to see how many columns a file has. */
const SAMPLE = 20;

/** "Column 2: Amount" where the first row names the columns. */
const columnLabel = (index: number, first: readonly string[], headings: boolean) => {
  const heading = (first[index] ?? '').trim();
  const name = `Column ${String(index + 1)}`;
  return heading === '' ? name : `${name}: ${headings ? '' : 'such as '}${heading.slice(0, 40)}`;
};

/** The id of the control that says which column a field is in. */
export const columnId = (field: string): string => `column-${field}`;

/** Which column of a file holds each field, guessed first and then checked by a person. */
export function FileColumns<Field extends string>({
  form,
  rows,
  fields,
  labels,
  required,
  columns,
  onColumns,
  headings,
  onHeadings,
}: {
  form: Pick<UseSubmit, 'errorFor'>;
  rows: FileRows;
  fields: readonly Field[];
  labels: Readonly<Record<Field, string>>;
  required: readonly Field[];
  /** The column each field is in, counting from 0. */
  columns: Readonly<Partial<Record<Field, number | undefined>>>;
  onColumns: (columns: Partial<Record<Field, number | undefined>>) => void;
  /** Whether the first row names the columns. */
  headings: boolean;
  onHeadings: (headings: boolean) => void;
}) {
  const first = rows[0] ?? [];
  const wide = Math.max(0, ...rows.slice(0, SAMPLE).map((row) => row.length));
  const options = Array.from({ length: wide }, (_, index) => ({
    value: String(index),
    label: columnLabel(index, first, headings),
  }));
  return (
    <>
      <Checkbox
        id="headings"
        label="The first row names the columns"
        checked={headings}
        onCheckedChange={onHeadings}
      />
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-body font-medium text-ink">Which column holds what?</legend>
        <p className="text-body text-muted">
          We guessed from the first row, so check each one. Days with slashes are read day first.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((field) => (
            <ChoiceField
              key={field}
              form={form}
              id={columnId(field)}
              label={labels[field]}
              optional={!required.includes(field)}
              value={columns[field] === undefined ? '' : String(columns[field])}
              onChange={(value) => {
                onColumns({ ...columns, [field]: value === '' ? undefined : Number(value) });
              }}
              options={options}
              none="Not in the file"
            />
          ))}
        </div>
      </fieldset>
    </>
  );
}

/** How a place in the file is named: a statement has lines, a spreadsheet of records has rows. */
type PlaceWord = 'Line' | 'Row';

const unreadRow =
  (called: PlaceWord) =>
  ({ line, why }: { readonly line: number; readonly why: string }) => (
    <li key={line}>
      {called} {String(line)}: {why}
    </li>
  );

/** The rows of a file that are left out because they could not be read, and why. */
export function UnreadRows({
  rows,
  byHand,
  called = 'Line',
}: {
  rows: readonly { readonly line: number; readonly why: string }[];
  /** What to do about them besides putting the file right, such as "record them by hand". */
  byHand: string;
  /** The word before each number: "Row" where the page's own table says row. */
  called?: PlaceWord;
}) {
  if (rows.length === 0) return null;
  return (
    <Panel title={`${counted(rows.length, 'row', 'rows')} we could not read`}>
      <p className="text-body text-muted">
        These are left out. Put them right in the file and choose it again, or {byHand}.
      </p>
      <ul className="flex flex-col gap-1 text-body">
        {rows.slice(0, UNREAD_SHOWN).map(unreadRow(called))}
      </ul>
      {/* Every row is named, so each can be put right: the rest open when asked for. */}
      {rows.length > UNREAD_SHOWN && (
        <Disclosure label={`and ${count(rows.length - UNREAD_SHOWN)} more`}>
          <ul className="flex flex-col gap-1 text-body">
            {rows.slice(UNREAD_SHOWN).map(unreadRow(called))}
          </ul>
        </Disclosure>
      )}
    </Panel>
  );
}

/** Rows held in the browser, shown a page at a time. Give it a new `key` to start from the first. */
export function RowsInPages<Row>({
  caption,
  columns,
  rows,
  rowKey,
}: {
  caption: string;
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
}) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages);
  return (
    <>
      <DataTable
        caption={caption}
        captionHidden
        columns={columns}
        rows={rows.slice((at - 1) * PAGE, at * PAGE)}
        rowKey={rowKey}
        empty={<p className="text-body text-muted">No rows like that.</p>}
      />
      {pages > 1 && (
        <nav aria-label="Pages of rows" className="flex flex-wrap items-center gap-4 text-body">
          <Button
            aria-disabled={at === 1 || undefined}
            onClick={() => {
              if (at > 1) setPage(at - 1);
            }}
          >
            Previous page
          </Button>
          <span role="status" className="text-muted">
            Page {String(at)} of {String(pages)}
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
    </>
  );
}
