// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  PageHeader,
  Panel,
  Select,
  Tag,
  useAction,
  useCan,
  useListView,
  useLoad,
  useNavigate,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { currencyOf, plainMoney } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { periodQuerySchema } from '../contracts/index.ts';
import type { PeriodBudget } from '../contracts/index.ts';
import { BudgetDialog } from './BudgetDialog.tsx';
import { loadBudgets } from './loaders.ts';
import { Amount, Free, FundSections, FundsScreen, LinkButton } from './parts.tsx';
import { BUDGETS_PATH, fundPath, FUNDS_PATH, NEW_MOVE_PATH, SETTINGS_PATH } from './paths.ts';
import { money, periodOption, periodSpan, treatmentTones } from './words.ts';

function Grid({
  loaded,
  onChanged,
}: {
  loaded: Awaited<ReturnType<typeof loadBudgets>>;
  onChanged: () => void;
}) {
  const { period, previous, budgets } = loaded;
  const canManage = useCan('funds.funds.manage') && period !== null && period.closedAt === null;
  const [editing, setEditing] = useState<PeriodBudget | null>(null);
  const action = useAction();
  const plain = (minor: number | null | undefined, row: PeriodBudget) =>
    minor === null || minor === undefined
      ? ''
      : // "125978.20", not "125978.2": every figure with the currency's own decimal places.
        plainMoney({ amountMinor: minor, currency: currencyOf(row.fund.currency) });
  const view = useListView({
    list: 'fund_budgets',
    noun: { one: 'fund', other: 'funds' },
    fileName: 'fund-budgets',
    rows: budgets,
    search: { label: 'Fund name or code', text: ({ fund }) => `${fund.name} ${fund.code ?? ''}` },
    filters: [
      {
        key: 'type',
        label: 'Type',
        all: 'Any type',
        options: [...new Map(budgets.map(({ fund }) => [fund.type.key, fund.type.label]))].map(
          ([value, label]) => ({ value, label }),
        ),
        matches: ({ fund }, value) => fund.type.key === value,
      },
      {
        key: 'set',
        label: 'Budget',
        all: 'Set or not',
        options: [
          { value: 'yes', label: 'Set' },
          { value: 'no', label: 'Not set yet' },
        ],
        matches: ({ setMinor }, value) => (setMinor !== null) === (value === 'yes'),
      },
    ],
    sorts: {
      name: ({ fund }) => fund.name,
      budget: ({ figures }) => figures.budgetMinor ?? -1,
      free: ({ figures }) => figures.freeMinor ?? Number.MAX_SAFE_INTEGER,
    },
    defaultSort: { key: 'name', direction: 'ascending' },
    csv: [
      { header: 'Fund', value: ({ fund }) => fund.name },
      { header: 'Code', value: ({ fund }) => fund.code ?? '' },
      { header: 'Type', value: ({ fund }) => fund.type.label },
      { header: 'Currency', value: ({ fund }) => fund.currency },
      { header: 'Budget set', value: (row) => plain(row.setMinor, row) },
      { header: 'Moved', value: (row) => plain(row.movedMinor, row) },
      { header: 'Budget now', value: (row) => plain(row.figures.budgetMinor, row) },
      { header: 'Spent', value: (row) => plain(row.figures.spentMinor, row) },
      { header: 'Promised', value: (row) => plain(row.figures.promisedMinor, row) },
      { header: 'Free', value: (row) => plain(row.figures.freeMinor, row) },
      { header: 'Budget before', value: (row) => plain(row.previousFigures?.budgetMinor, row) },
      { header: 'Spent before', value: (row) => plain(row.previousFigures?.spentMinor, row) },
    ],
  });
  if (period === null) {
    return (
      <EmptyState
        title="Add a period first"
        action={<LinkButton to={SETTINGS_PATH}>Types and periods</LinkButton>}
      >
        <p>Budgets are set for a period, such as a financial year.</p>
      </EmptyState>
    );
  }
  const columns: readonly Column<PeriodBudget>[] = [
    {
      key: 'name',
      header: 'Fund',
      rowHeader: true,
      sortable: true,
      cell: ({ fund }) => (
        <span className="block min-w-36 sm:min-w-48 wrap-anywhere whitespace-normal">
          <Link to={fundPath(fund.id)}>{fund.name}</Link>
          <span className="mt-1 block font-normal">
            <Tag tone={treatmentTones[fund.type.treatment]}>{fund.type.label}</Tag>
          </span>
        </span>
      ),
    },
    // This period's figures come first, so that a phone shows them without scrolling sideways.
    {
      key: 'budget',
      header: 'Budget now',
      align: 'end',
      sortable: true,
      cell: ({ figures, setMinor, movedMinor, fund }) => (
        <>
          <Amount minor={figures.budgetMinor} currency={fund.currency} />
          {setMinor !== null && movedMinor !== 0 && (
            <span className="block text-sm text-muted">
              {money(Math.abs(movedMinor), fund.currency)} moved {movedMinor > 0 ? 'in' : 'out'}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'spent',
      header: 'Spent',
      align: 'end',
      cell: ({ figures, fund }) => money(figures.spentMinor, fund.currency),
    },
    {
      key: 'promised',
      header: 'Promised',
      align: 'end',
      cell: ({ figures, fund }) => money(figures.promisedMinor, fund.currency),
    },
    {
      key: 'free',
      header: 'Free',
      align: 'end',
      sortable: true,
      cell: ({ figures, fund }) => <Free figures={figures} currency={fund.currency} />,
    },
    ...(previous === null
      ? []
      : [
          {
            key: 'previous',
            header: previous.name,
            align: 'end' as const,
            cell: ({ previousFigures, fund }: PeriodBudget) =>
              previousFigures === null ? (
                <Amount minor={null} currency={fund.currency} />
              ) : (
                <>
                  <Amount minor={previousFigures.budgetMinor} currency={fund.currency} />
                  <span className="block text-sm text-muted">
                    {money(previousFigures.spentMinor, fund.currency)} spent
                  </span>
                </>
              ),
          },
        ]),
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: PeriodBudget) => (
              <Button
                onClick={() => {
                  setEditing(row);
                }}
              >
                {row.setMinor === null ? 'Set budget' : 'Change'}
                <span className="sr-only"> for {row.fund.name}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      {action.said}
      <Panel title={`Every open fund, ${period.name}`}>
        <p className="text-body text-muted">
          {periodSpan(period)}
          {period.closedAt === null
            ? '.'
            : '. This period is closed, so its budgets stay as they are.'}
        </p>
        {view.toolbar}
        <DataTable
          caption="Each fund's budget in this period"
          captionHidden
          columns={columns}
          rows={view.rows}
          rowKey={({ fund }) => fund.id}
          sort={view.sort}
          onSortChange={view.onSortChange}
          empty={<p className="text-body text-muted">No funds match.</p>}
        />
        {view.pager}
      </Panel>
      {editing !== null && (
        <BudgetDialog
          fund={editing.fund}
          period={period}
          setMinor={editing.setMinor}
          movedMinor={editing.movedMinor}
          note={editing.note}
          updatedAt={editing.updatedAt}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={() => {
            action.say(`Budget for ${editing.fund.name} saved.`);
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </>
  );
}

/** The budgets of the period a key names, before its `#`; what follows only asks for them again. */
const loadBudgetsAgain = (key: string) => loadBudgets(key.split('#')[0] ?? '');

/** Every open fund's budget in one period, beside the period before it. */
export default function BudgetsPage() {
  const list = usePagedList();
  const navigate = useNavigate();
  // The list's own search and filters share the address, so the period is read by itself.
  const parsed = periodQuerySchema.safeParse({ period: list.value('period') });
  const asked = parsed.success ? (parsed.data.period ?? '') : '';
  const [saves, setSaves] = useState(0);
  const { state, retry } = useLoad(loadBudgetsAgain, `${asked}#${String(saves)}`);
  const canAsk = useCan('funds.moves.request');
  return (
    <FundsScreen title="Budgets">
      <PageHeader
        title="Budgets"
        description="What each fund plans to spend in a period, beside what it has spent and promised so far."
        breadcrumbs={[{ label: 'Fund Accounting', to: FUNDS_PATH }, { label: 'Budgets' }]}
        actions={canAsk && <LinkButton to={NEW_MOVE_PATH}>Move money</LinkButton>}
      >
        <FundSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading budgets" retry={retry}>
        {(loaded) => (
          <>
            {loaded.periods.length > 1 && loaded.period !== null && (
              <FormField id="budgets-period" label="Period" className="w-64 max-w-full">
                <Select
                  value={loaded.period.id}
                  onChange={(event) => {
                    navigate(`${BUDGETS_PATH}?period=${event.currentTarget.value}`);
                  }}
                >
                  {loaded.periods.map((period) => (
                    <option key={period.id} value={period.id}>
                      {periodOption(period)}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
            <Grid
              loaded={loaded}
              onChanged={() => {
                setSaves((count) => count + 1);
              }}
            />
          </>
        )}
      </WhenLoaded>
    </FundsScreen>
  );
}
