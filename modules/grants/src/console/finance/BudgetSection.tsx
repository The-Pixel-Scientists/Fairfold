// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  CurrencyInput,
  DataTable,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Panel,
  Select,
  Stats,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
  SaidNotice,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';

import { MAX_BUDGET_LINES } from '../../contracts/index.ts';
import type { Budget, BudgetLine } from '../../contracts/index.ts';
import { naming } from '../programme/problems.ts';
import {
  budgetBody,
  LINE_BOXES,
  lineBox,
  lineBoxFor,
  lineDraftsOf,
  periodOf,
  pounds,
} from './drafts.ts';
import type { LineDraft } from './drafts.ts';
import { loadBudget, saveBudget } from './loaders.ts';

const columnsIn = (currency: string): readonly Column<BudgetLine>[] => [
  { key: 'category', header: 'Category', rowHeader: true, cell: (line) => line.category },
  { key: 'period', header: 'Period', cell: periodOf },
  {
    key: 'planned',
    header: 'Planned',
    align: 'end',
    cell: (line) => pounds(line.plannedMinor, currency),
  },
  {
    key: 'contracted',
    header: 'Contracted',
    align: 'end',
    cell: (line) => pounds(line.contractedMinor, currency),
  },
  {
    key: 'actual',
    header: 'Spent',
    align: 'end',
    cell: (line) => pounds(line.actualMinor, currency),
  },
];

function BudgetEditor({
  submissionId,
  budget,
  onDone,
}: {
  submissionId: string;
  budget: Budget;
  onDone: (saved: Budget | null) => void;
}) {
  const today = useTenantToday();
  const [drafts, setDrafts] = useState(() => lineDraftsOf(budget.lines, budget.currency));
  const nextKey = useRef(0);
  const opened = useOpened({ updatedAt: budget.updatedAt ?? null });
  const form = useSubmit(
    [...drafts.flatMap((_, index) => LINE_BOXES.map((box) => lineBox(index, box))), 'add-line'],
    naming(lineBoxFor, async () => {
      onDone(await opened((options) => saveBudget(submissionId, budgetBody(drafts), options)));
    }),
  );

  function edit(key: string, patch: Partial<LineDraft>) {
    setDrafts((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  }

  function add() {
    if (drafts.length >= MAX_BUDGET_LINES) return;
    nextKey.current += 1;
    const last = drafts.at(-1);
    setDrafts([
      ...drafts,
      {
        key: `new-${String(nextKey.current)}`,
        category: '',
        year: last?.year ?? today.slice(0, 4),
        quarter: last?.quarter ?? '',
        plannedMinor: null,
        contractedMinor: null,
        actualMinor: null,
      },
    ]);
  }

  const nameOf = (line: LineDraft, index: number) =>
    line.category.trim() || `line ${String(index + 1)}`;

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {drafts.length === 0 ? (
        <p className="text-body text-muted">No lines yet. Add one for each category and period.</p>
      ) : (
        <ol role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
          {drafts.map((line, index) => (
            <li key={line.key} className="flex flex-wrap items-end gap-x-4 gap-y-3 py-4">
              <FormField
                id={lineBox(index, 'category')}
                label={
                  <>
                    Category<span className="sr-only"> {index + 1}</span>
                  </>
                }
                error={form.errorFor(lineBox(index, 'category'))}
                className="min-w-48 flex-1"
              >
                <Input
                  value={line.category}
                  autoComplete="off"
                  onChange={(event) => {
                    edit(line.key, { category: event.currentTarget.value });
                  }}
                />
              </FormField>
              <FormField
                id={lineBox(index, 'year')}
                label={
                  <>
                    Year<span className="sr-only"> for {nameOf(line, index)}</span>
                  </>
                }
                error={form.errorFor(lineBox(index, 'year'))}
                className="w-24"
              >
                <Input
                  value={line.year}
                  inputMode="numeric"
                  autoComplete="off"
                  className="tabular-nums"
                  onChange={(event) => {
                    edit(line.key, { year: event.currentTarget.value });
                  }}
                />
              </FormField>
              <FormField
                id={lineBox(index, 'quarter')}
                label={
                  <>
                    Quarter<span className="sr-only"> for {nameOf(line, index)}</span>
                  </>
                }
                error={form.errorFor(lineBox(index, 'quarter'))}
                className="w-36"
              >
                <Select
                  value={line.quarter}
                  onChange={(event) => {
                    edit(line.key, { quarter: event.currentTarget.value });
                  }}
                >
                  <option value="">Whole year</option>
                  {['1', '2', '3', '4'].map((quarter) => (
                    <option key={quarter} value={quarter}>
                      Quarter {quarter}
                    </option>
                  ))}
                </Select>
              </FormField>
              {(
                [
                  ['plannedMinor', 'Planned'],
                  ['contractedMinor', 'Contracted (optional)'],
                  ['actualMinor', 'Spent (optional)'],
                ] as const
              ).map(([box, label]) => (
                <FormField
                  key={box}
                  id={lineBox(index, box)}
                  label={
                    <>
                      {label}
                      <span className="sr-only"> for {nameOf(line, index)}</span>
                    </>
                  }
                  error={form.errorFor(lineBox(index, box))}
                  className="w-44"
                >
                  <CurrencyInput
                    currency={budget.currency}
                    value={line[box]}
                    onChange={(answer) => {
                      edit(line.key, { [box]: answer });
                    }}
                  />
                </FormField>
              ))}
              <Button
                variant="quiet"
                onClick={() => {
                  setDrafts(drafts.filter((other) => other.key !== line.key));
                }}
              >
                Remove<span className="sr-only"> {nameOf(line, index)}</span>
              </Button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          id="add-line"
          aria-disabled={drafts.length >= MAX_BUDGET_LINES || undefined}
          onClick={add}
        >
          Add a line
        </Button>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          onClick={() => {
            onDone(null);
          }}
        >
          Cancel
        </Button>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save budget
        </Button>
      </div>
    </form>
  );
}

function BudgetView({ submissionId, loaded }: { submissionId: string; loaded: Budget }) {
  const [budget, setBudget] = useState(loaded);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const canChange = useCan('grants.decisions.record');

  if (editing) {
    return (
      <BudgetEditor
        submissionId={submissionId}
        budget={budget}
        onDone={(saved) => {
          if (saved !== null) {
            setBudget(saved);
            setNotice('Budget saved.');
          }
          setEditing(false);
        }}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <SaidNotice>{notice}</SaidNotice>
      {budget.lines.length === 0 ? (
        <EmptyState title="No budget yet" headingLevel="h3">
          <p>Add the planned spending by category, for each year or quarter of the project.</p>
        </EmptyState>
      ) : (
        <>
          <Stats
            label="Budget totals"
            items={[
              { label: 'Planned', value: pounds(budget.totals.plannedMinor, budget.currency) },
              {
                label: 'Contracted',
                value: pounds(budget.totals.contractedMinor, budget.currency),
              },
              { label: 'Spent', value: pounds(budget.totals.actualMinor, budget.currency) },
              {
                label: 'Underspend',
                value: pounds(budget.totals.underspendMinor, budget.currency),
              },
            ]}
          />
          <DataTable
            caption="Budget lines"
            captionHidden
            columns={columnsIn(budget.currency)}
            rows={budget.lines}
            rowKey={(line) => line.id}
          />
        </>
      )}
      {canChange && (
        <div>
          <Button
            onClick={() => {
              setNotice('');
              setEditing(true);
            }}
          >
            {budget.lines.length === 0 ? 'Add a budget' : 'Change the budget'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A submission's project budget by category and period, with its totals. */
export function BudgetSection({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadBudget, submissionId);
  return (
    <Panel title="Budget">
      <p className="-mt-2 text-sm text-muted">
        The underspend is what was contracted, or planned, for the lines with spending recorded,
        less what was spent on them.
      </p>
      <WhenLoaded state={state} label="Loading the budget" retry={retry}>
        {(budget) => <BudgetView submissionId={submissionId} loaded={budget} />}
      </WhenLoaded>
    </Panel>
  );
}
