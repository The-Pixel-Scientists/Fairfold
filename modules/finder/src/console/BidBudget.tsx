// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the work costs, line by line, and who pays for each. What this funder
// pays should come to what the bid asks for, and the page says when it does
// not.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  ErrorSummary,
  LoadingState,
  Notice,
  Panel,
  useCan,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { MAX_BUDGET_LINES, payers, setBudget } from '../contracts/index.ts';
import type { Bid, BudgetLine, Payer } from '../contracts/index.ts';
import { AmountField, amounts, options, SelectField, TextField, whole } from './Fields.tsx';
import type { Typed } from './Fields.tsx';
import { loadBudgetHeadings } from './loaders.ts';
import { None, RowButton } from './Page.tsx';
import { naming } from './problems.ts';
import { money, payerWords } from './words.ts';

interface Draft {
  readonly key: number;
  readonly headingId: string;
  readonly what: string;
  readonly year: string;
  readonly paidBy: Payer;
  readonly amountMinor: Typed;
}

/** `body.lines.2.what` is the box `line-2-what`. */
const lineField = (field: string) =>
  field.replace(/^body\./, '').replace(/^lines\.(\d+)\.(\w+).*$/, 'line-$1-$2');

const blank = (key: number, year: string): Draft => ({
  key,
  headingId: '',
  what: '',
  year,
  paidBy: 'funder',
  amountMinor: null,
});

function Editor({
  bid,
  onCancel,
  onSaved,
}: {
  bid: Bid;
  onCancel: () => void;
  onSaved: (bid: Bid) => void;
}) {
  const { state } = useLoad(loadBudgetHeadings);
  const [lines, setLines] = useState<readonly Draft[]>(() =>
    bid.budget.length === 0
      ? [blank(0, '1')]
      : bid.budget.map((line, key) => ({
          key,
          headingId: line.heading?.id ?? '',
          what: line.what,
          year: String(line.year),
          paidBy: line.paidBy,
          amountMinor: line.amountMinor,
        })),
  );
  const opened = useOpened({ updatedAt: bid.budgetUpdatedAt });
  const form = useSubmit(
    [...lines.keys()].flatMap((index) =>
      ['headingId', 'what', 'year', 'paidBy', 'amountMinor'].map(
        (part) => `line-${String(index)}-${part}`,
      ),
    ),
    naming(lineField, async () => {
      const typed = amounts(
        Object.fromEntries(
          lines.map(({ amountMinor }, index) => [
            `lines.${String(index)}.amountMinor`,
            // An empty amount is one still to type, not nothing at all.
            amountMinor ?? '',
          ]),
        ),
      );
      const input = {
        params: { bidId: bid.id },
        body: {
          lines: lines.map((line, index) => ({
            headingId: line.headingId === '' ? null : line.headingId,
            what: line.what,
            year: whole(line.year),
            paidBy: line.paidBy,
            amountMinor: typed[`lines.${String(index)}.amountMinor`] ?? 0,
          })),
        },
      };
      onSaved(await opened((options) => call(setBudget, input, options)));
    }),
  );
  if (state.status === 'loading') return <LoadingState label="Loading budget headings" />;
  const kept = bid.budget.flatMap(({ heading }) => (heading === null ? [] : [heading]));
  const offered = state.status === 'ready' ? state.value : [];
  const headings = [
    ...offered,
    ...kept.filter(
      ({ id }, index) =>
        offered.every((each) => each.id !== id) &&
        kept.findIndex((each) => each.id === id) === index,
    ),
  ];
  const change = (key: number, part: Partial<Draft>) => {
    setLines((before) => before.map((line) => (line.key === key ? { ...line, ...part } : line)));
  };
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <ol role="list" className="flex flex-col divide-y divide-divider">
        {lines.map((line, index) => {
          const id = `line-${String(index)}`;
          return (
            <li key={line.key} className="py-4 first:pt-0">
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 text-body font-medium text-ink">
                  Line {String(index + 1)}
                </legend>
                <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1.6fr_5rem_1fr_1fr]">
                  <SelectField
                    id={`${id}-headingId`}
                    label="Heading"
                    form={form}
                    value={line.headingId}
                    onChange={(headingId) => {
                      change(line.key, { headingId });
                    }}
                  >
                    <option value="">None</option>
                    {options(headings)}
                  </SelectField>
                  <TextField
                    id={`${id}-what`}
                    label="What for"
                    form={form}
                    value={line.what}
                    onChange={(what) => {
                      change(line.key, { what });
                    }}
                  />
                  <TextField
                    id={`${id}-year`}
                    label="Year"
                    form={form}
                    value={line.year}
                    onChange={(year) => {
                      change(line.key, { year });
                    }}
                  />
                  <SelectField
                    id={`${id}-paidBy`}
                    label="Who pays"
                    form={form}
                    value={line.paidBy}
                    onChange={(value) => {
                      change(line.key, {
                        paidBy: payers.find((each) => each === value) ?? 'funder',
                      });
                    }}
                  >
                    {payers.map((payer) => (
                      <option key={payer} value={payer}>
                        {payerWords[payer]}
                      </option>
                    ))}
                  </SelectField>
                  <AmountField
                    id={`${id}-amountMinor`}
                    label="Amount"
                    form={form}
                    currency={bid.currency}
                    value={line.amountMinor}
                    onChange={(amountMinor) => {
                      change(line.key, { amountMinor });
                    }}
                  />
                </div>
                <div>
                  <RowButton
                    about={`line ${String(index + 1)}`}
                    onClick={() => {
                      setLines((before) => before.filter(({ key }) => key !== line.key));
                    }}
                  >
                    Remove
                  </RowButton>
                </div>
              </fieldset>
            </li>
          );
        })}
      </ol>
      {lines.length === 0 && (
        <p className="text-body text-muted">No lines. Saving now clears the budget.</p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save budget
        </Button>
        {lines.length < MAX_BUDGET_LINES && (
          <Button
            onClick={() => {
              setLines((before) => [
                ...before,
                blank(
                  Math.max(-1, ...before.map(({ key }) => key)) + 1,
                  before.at(-1)?.year ?? '1',
                ),
              ]);
            }}
          >
            Add a line
          </Button>
        )}
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

const sum = (lines: readonly BudgetLine[]) =>
  lines.reduce((total, { amountMinor }) => total + amountMinor, 0);

function Totals({ bid }: { bid: Bid }) {
  const { budget, currency } = bid;
  const years = [...new Set(budget.map(({ year }) => year))].toSorted((a, b) => a - b);
  const columns: readonly Column<{ payer: Payer | 'all' }>[] = [
    {
      key: 'payer',
      header: 'Paid by',
      rowHeader: true,
      cell: ({ payer }) => (payer === 'all' ? 'Everybody' : payerWords[payer]),
    },
    ...[...years, null].map((year) => ({
      key: String(year),
      header: year === null ? 'In all' : `Year ${String(year)}`,
      align: 'end' as const,
      cell: ({ payer }: { payer: Payer | 'all' }) =>
        money(
          sum(
            budget.filter(
              (line) =>
                (payer === 'all' || line.paidBy === payer) && (year === null || line.year === year),
            ),
          ),
          currency,
        ),
    })),
  ];
  return (
    <DataTable
      caption="Totals by year"
      columns={columns}
      rows={[
        ...payers
          .filter((payer) => budget.some(({ paidBy }) => paidBy === payer))
          .map((payer) => ({ payer })),
        { payer: 'all' as const },
      ]}
      rowKey={({ payer }) => payer}
    />
  );
}

export function BidBudget({
  bid,
  onChanged,
}: {
  bid: Bid;
  onChanged: (bid: Bid, words: string) => void;
}) {
  const may = useCan('finder.bids.manage');
  const change = may && bid.stage.kind === 'preparing' && bid.signOff.state !== 'waiting';
  const [editing, setEditing] = useState(false);
  const { budget, currency, askedMinor } = bid;
  const fromFunder = sum(budget.filter(({ paidBy }) => paidBy === 'funder'));
  const rows = budget.map((line, index) => ({ ...line, key: String(index) }));
  const columns: readonly Column<(typeof rows)[number]>[] = [
    {
      key: 'what',
      header: 'What for',
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-96 min-w-40 wrap-anywhere whitespace-normal">{row.what}</span>
      ),
    },
    {
      key: 'heading',
      header: 'Heading',
      cell: (row) => row.heading?.name ?? <None words="No heading" />,
    },
    { key: 'year', header: 'Year', align: 'end', cell: (row) => String(row.year) },
    { key: 'paidBy', header: 'Who pays', cell: (row) => payerWords[row.paidBy] },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (row) => money(row.amountMinor, currency),
    },
  ];
  return (
    <Panel
      title="Budget"
      actions={
        change &&
        !editing && (
          <Button
            onClick={() => {
              setEditing(true);
            }}
          >
            {budget.length === 0 ? 'Write the budget' : 'Change the budget'}
          </Button>
        )
      }
    >
      {editing ? (
        <Editor
          bid={bid}
          onCancel={() => {
            setEditing(false);
          }}
          onSaved={(after) => {
            setEditing(false);
            onChanged(after, 'Budget saved.');
          }}
        />
      ) : budget.length === 0 ? (
        <p className="text-body text-muted">
          No budget yet. A line says what something costs, in which year, and who pays for it.
        </p>
      ) : (
        <>
          {askedMinor !== null && fromFunder !== askedMinor && (
            <Notice tone="warning" title="The budget and the bid do not match">
              This funder pays {money(fromFunder, currency)} in the budget, and the bid asks for{' '}
              {money(askedMinor, currency)}.
            </Notice>
          )}
          <DataTable
            caption="Every line"
            captionHidden
            columns={columns}
            rows={rows}
            rowKey={(row) => row.key}
          />
          <Totals bid={bid} />
        </>
      )}
    </Panel>
  );
}
