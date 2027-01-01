// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  Button,
  ChoiceField,
  ConfirmButton,
  DataTable,
  DateField,
  FormDialog,
  minorOf,
  Nothing,
  orNull,
  PagedToolbar,
  Pager,
  Panel,
  refuse,
  Tag,
  TextField,
  useLoad,
  usePagedList,
  useSubmit,
  WhenLoaded,
  wordChoices,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { dcaMessages, MAX_BUDGET_LINES } from '../../contracts/index.ts';
import type { CategoryFigures, Cost, Project } from '../../contracts/index.ts';
import type { FormChoices } from '../loaders.ts';
import { addCost, loadCosts, setBudget, voidCost } from '../loaders.ts';
import { Amount, BudgetBar, Left } from '../parts.tsx';
import { count, formatDate, money } from '../words.ts';
import type { PartProps } from './shared.ts';

interface Line {
  /** Tells one line of the form from another. */
  key: number;
  categoryKey: string;
  description: string;
  amount: unknown;
}

function BudgetDialog({
  project,
  offered,
  onClose,
  onSaved,
}: {
  project: Project;
  offered: FormChoices;
  onClose: () => void;
  onSaved: (project: Project) => void;
}) {
  const categories = offered.settings.words.costCategories;
  const blank = (key: number): Line => ({
    key,
    categoryKey: '',
    description: '',
    amount: null,
  });
  const [lines, setLines] = useState<readonly Line[]>(() =>
    project.budget.length === 0
      ? [blank(0)]
      : project.budget.map((line, key) => ({
          key,
          categoryKey: line.category.key,
          description: line.description,
          amount: amountOf(line.amountMinor, project.currency),
        })),
  );
  const change = (key: number, part: Partial<Line>) => {
    setLines((now) => now.map((line) => (line.key === key ? { ...line, ...part } : line)));
  };
  const field = (index: number, name: string) => `lines.${String(index)}.${name}`;
  const opened = useOpened({ updatedAt: project.budgetSetAt });
  const form = useSubmit(
    lines.flatMap((_, index) =>
      ['categoryKey', 'amountMinor', 'description'].map((name) => field(index, name)),
    ),
    async () => {
      onSaved(
        await opened((options) =>
          setBudget(
            project.id,
            {
              lines: lines.map((line, index) => ({
                categoryKey: line.categoryKey,
                description: line.description,
                amountMinor:
                  minorOf(line.amount) ?? refuse(field(index, 'amountMinor'), dcaMessages.amount),
              })),
            },
            options,
          ),
        ),
      );
    },
  );
  const total = lines.reduce((sum, line) => sum + (minorOf(line.amount) ?? 0), 0);
  return (
    <FormDialog
      title={project.budget.length === 0 ? 'Set the budget' : 'Change the budget'}
      submit="Save budget"
      form={form}
      onClose={onClose}
    >
      {lines.map((line, index) => {
        const at = String(index + 1);
        const known = project.budget.find((each) => each.category.key === line.categoryKey);
        return (
          <fieldset
            key={line.key}
            className="grid gap-3 border-b border-divider pb-4 sm:grid-cols-2"
          >
            <legend className="mb-2 text-body font-semibold text-ink">Line {at}</legend>
            <ChoiceField
              form={form}
              id={field(index, 'categoryKey')}
              label="Cost category"
              value={line.categoryKey}
              onChange={(categoryKey) => {
                change(line.key, { categoryKey });
              }}
              options={wordChoices(categories, known?.category)}
              none="Choose a category"
            />
            <AmountField
              form={form}
              id={field(index, 'amountMinor')}
              label="Amount"
              value={line.amount}
              onChange={(amount) => {
                change(line.key, { amount });
              }}
              currency={project.currency}
            />
            <TextField
              form={form}
              id={field(index, 'description')}
              label="What for"
              optional
              value={line.description}
              onChange={(description) => {
                change(line.key, { description });
              }}
            />
            <div className="self-end">
              <Button
                variant="quiet"
                onClick={() => {
                  setLines((now) => now.filter((each) => each.key !== line.key));
                }}
              >
                Take out line {at}
              </Button>
            </div>
          </fieldset>
        );
      })}
      <p role="status" className="text-body font-semibold text-ink">
        {lines.length === 0
          ? 'No lines. Saving this leaves the project with no budget.'
          : `${count(lines.length, 'line')}, ${money(total, project.currency)} in all`}
      </p>
      {lines.length < MAX_BUDGET_LINES && (
        <div>
          <Button
            onClick={() => {
              setLines((now) => [...now, blank(Math.max(-1, ...now.map((line) => line.key)) + 1)]);
            }}
          >
            Add a line
          </Button>
        </div>
      )}
    </FormDialog>
  );
}

const categoryColumns = (project: Project): readonly Column<CategoryFigures>[] => {
  const { currency } = project;
  return [
    {
      key: 'category',
      header: 'Cost category',
      rowHeader: true,
      cell: ({ category }) => {
        const lines = project.budget.filter(
          (line) => line.category.key === category.key && line.description !== '',
        );
        return (
          <span className="block min-w-48 wrap-anywhere whitespace-normal">
            {category.label}
            {lines.length > 0 && (
              <span className="block text-sm font-normal text-muted">
                {lines
                  .map((line) => `${line.description} ${money(line.amountMinor, currency)}`)
                  .join('; ')}
              </span>
            )}
          </span>
        );
      },
    },
    {
      key: 'budget',
      header: 'Budget',
      align: 'end',
      cell: ({ figures }) => <Amount minor={figures.budgetMinor} currency={currency} />,
    },
    {
      key: 'spent',
      header: 'Spent',
      align: 'end',
      cell: ({ figures }) => money(figures.spentMinor, currency),
    },
    {
      key: 'promised',
      header: 'Agreed',
      align: 'end',
      cell: ({ figures }) => money(figures.promisedMinor, currency),
    },
    {
      key: 'left',
      header: 'Left',
      align: 'end',
      cell: ({ figures }) => <Left figures={figures} currency={currency} />,
    },
  ];
};

/** A project's budget, category by category, against what it has spent and agreed. */
export function Budget({ project, offered, editable, onSaved }: PartProps) {
  const [open, setOpen] = useState(false);
  return (
    <Panel
      title="Budget"
      actions={
        editable && (
          <Button
            onClick={() => {
              setOpen(true);
            }}
          >
            {project.budget.length === 0 ? 'Set the budget' : 'Change the budget'}
          </Button>
        )
      }
    >
      <BudgetBar label="Spent and agreed" figures={project.figures} currency={project.currency} />
      <DataTable
        caption="The budget by cost category, with what is spent, agreed and left"
        captionHidden
        columns={categoryColumns(project)}
        rows={project.categories}
        rowKey={({ category }) => category.key}
        empty={<Nothing>No budget has been set, and nothing has been spent.</Nothing>}
      />
      {open && (
        <BudgetDialog
          project={project}
          offered={offered}
          onClose={() => {
            setOpen(false);
          }}
          onSaved={(saved) => {
            setOpen(false);
            onSaved(saved, 'Budget saved.');
          }}
        />
      )}
    </Panel>
  );
}

function CostDialog({
  project,
  offered,
  onClose,
  onSaved,
}: {
  project: Project;
  offered: FormChoices;
  onClose: () => void;
  onSaved: (project: Project) => void;
}) {
  const today = useTenantToday();
  const categories = wordChoices(offered.settings.words.costCategories);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState<unknown>(null);
  const [categoryKey, setCategoryKey] = useState('');
  const [spentOn, setSpentOn] = useState<string | null>(today);
  const [reference, setReference] = useState('');
  const form = useSubmit(
    ['description', 'amountMinor', 'categoryKey', 'spentOn', 'reference'],
    async () => {
      onSaved(
        await addCost(project.id, {
          description,
          amountMinor: minorOf(amount) ?? refuse('amountMinor', dcaMessages.amount),
          categoryKey,
          spentOn: spentOn ?? '',
          reference: orNull(reference),
        }),
      );
    },
  );
  return (
    <FormDialog
      title="Record a cost"
      description="For what was spent without a contract here. A contract's payments count by themselves."
      submit="Record cost"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="description"
        label="What it was for"
        value={description}
        onChange={setDescription}
      />
      <AmountField
        form={form}
        id="amountMinor"
        label="Amount"
        value={amount}
        onChange={setAmount}
        currency={project.currency}
      />
      <ChoiceField
        form={form}
        id="categoryKey"
        label="Cost category"
        value={categoryKey}
        onChange={setCategoryKey}
        options={categories}
        none="Choose a category"
      />
      <DateField form={form} id="spentOn" label="Spent on" value={spentOn} onChange={setSpentOn} />
      <TextField
        form={form}
        id="reference"
        label="Reference in your accounts"
        optional
        className="max-w-64"
        value={reference}
        onChange={setReference}
      />
    </FormDialog>
  );
}

/** Every cost recorded on a project, a page at a time. */
export function Costs({ project, offered, editable, onSaved }: PartProps) {
  const list = usePagedList();
  const [adding, setAdding] = useState(false);
  const page = /^[1-9]\d{0,4}$/.test(list.value('page')) ? list.value('page') : '1';
  const category = /^[a-z0-9_]{0,40}$/.test(list.value('category')) ? list.value('category') : '';
  // The figures change with every cost, so they say when to read the list again.
  const { state, retry } = useLoad(
    loadCosts,
    `${project.id}/${page}/${category}/${String(project.figures.spentMinor)}/${String(project.counts.costs)}`,
  );
  const columns: readonly Column<Cost>[] = [
    { key: 'on', header: 'Spent on', cell: (cost) => formatDate(cost.spentOn) },
    {
      key: 'description',
      header: 'Cost',
      rowHeader: true,
      cell: (cost) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          {cost.description} {cost.voided && <Tag tone="neutral">Taken out</Tag>}
          <span className="block text-sm font-normal text-muted">
            {[cost.reference, `Recorded by ${cost.recordedBy ?? 'someone who has left'}`]
              .filter(Boolean)
              .join(', ')}
          </span>
        </span>
      ),
    },
    { key: 'category', header: 'Cost category', cell: (cost) => cost.category.label },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (cost) =>
        cost.voided ? (
          <s>{money(cost.amountMinor, project.currency)}</s>
        ) : (
          money(cost.amountMinor, project.currency)
        ),
    },
    ...(editable
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (cost: Cost) =>
              cost.voided ? (
                <span className="text-muted">Not counted</span>
              ) : (
                <ConfirmButton
                  label="Take out"
                  about={cost.description}
                  title="Take out this cost?"
                  detail={`${cost.description}, ${money(cost.amountMinor, project.currency)}, stays on the list and counts in no figure. It cannot be put back.`}
                  submit="Take out cost"
                  action={() => voidCost(project.id, cost.id)}
                  onDone={(saved) => {
                    onSaved(saved, `${cost.description} taken out.`);
                  }}
                />
              ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Costs"
      actions={
        editable && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Record a cost
          </Button>
        )
      }
    >
      <WhenLoaded state={state} label="Loading costs" retry={retry}>
        {(found) => (
          <>
            <PagedToolbar
              list={list}
              filters={[
                {
                  name: 'category',
                  label: 'Cost category',
                  options: [
                    { value: '', label: 'Any category' },
                    ...offered.settings.words.costCategories.map((word) => ({
                      value: word.key,
                      label: word.label,
                    })),
                  ],
                },
              ]}
              found={count(found.total, 'cost')}
            />
            <DataTable
              caption="Costs, latest first"
              captionHidden
              columns={columns}
              rows={found.costs}
              rowKey={(cost) => cost.id}
              empty={
                <Nothing>
                  {category === '' ? 'No costs recorded yet.' : 'No costs in this category.'}
                </Nothing>
              }
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of costs"
            />
          </>
        )}
      </WhenLoaded>
      {adding && (
        <CostDialog
          project={project}
          offered={offered}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(saved) => {
            setAdding(false);
            onSaved(saved, 'Cost recorded.');
          }}
        />
      )}
    </Panel>
  );
}
