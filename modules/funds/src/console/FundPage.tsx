// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ChartPanel,
  DataTable,
  FormField,
  Link,
  LongText,
  MonthColumns,
  Notice,
  PageHeader,
  Pager,
  Panel,
  RecordHistory,
  RecordTasksPanel,
  Select,
  SummaryList,
  Tag,
  useAction,
  useCan,
  useLoad,
  usePagedList,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import {
  fundsRoutes,
  fundUseLabels,
  isBound,
  treatmentLabels,
  useWarningLabels,
} from '../contracts/index.ts';
import type { Fund, FundBudgets, FundMonth, FundMonths, FundUseList } from '../contracts/index.ts';
import { BudgetDialog } from './BudgetDialog.tsx';
import { EntriesPanel } from './EntriesPanel.tsx';
import { FundChargesPanel } from './FundChargesPanel.tsx';
import {
  closeFund,
  loadFund,
  loadOneFund,
  loadFundHistory,
  loadFundMonths,
  loadFundUses,
  reopenFund,
} from './loaders.ts';
import { LeftInFund } from './LeftInFund.tsx';
import {
  Amount,
  BudgetBar,
  FigureStats,
  Free,
  FundsScreen,
  LinkButton,
  None,
  useParam,
} from './parts.tsx';
import {
  awardFundsPath,
  AWARDS_PATH,
  changeFundPath,
  FUNDS_PATH,
  MOVES_PATH,
  NEW_MOVE_PATH,
  statementPath,
} from './paths.ts';
import {
  daysLeftWords,
  formatDate,
  money,
  monthName,
  monthTick,
  periodOption,
  periodSpan,
  signedMoney,
  treatmentTones,
} from './words.ts';

type Budget = FundBudgets['budgets'][number];
type FundUseRow = FundUseList['uses'][number];

const monthColumns = (currency: string): readonly Column<FundMonth>[] => [
  { key: 'month', header: 'Month', rowHeader: true, cell: (row) => monthName(row.month) },
  {
    key: 'received',
    header: 'Came in',
    align: 'end',
    cell: (row) => signedMoney(row.receivedMinor, currency),
  },
  {
    key: 'spent',
    header: 'Spent',
    align: 'end',
    cell: (row) => money(row.spentMinor, currency),
  },
  {
    key: 'promised',
    header: 'Promised',
    align: 'end',
    cell: (row) => money(row.promisedMinor, currency),
  },
];

/** What the chart shows, in a sentence. */
function takeaway({ months, currency }: FundMonths): string {
  const total = (read: (month: FundMonth) => number) =>
    months.reduce((sum, month) => sum + read(month), 0);
  const spent = total((month) => month.spentMinor);
  const promised = total((month) => month.promisedMinor);
  const most = months.reduce((top, month) =>
    month.spentMinor + month.promisedMinor > top.spentMinor + top.promisedMinor ? month : top,
  );
  return `${money(spent, currency)} spent and ${money(promised, currency)} still to pay. The largest month is ${monthName(most.month)}, at ${money(most.spentMinor + most.promisedMinor, currency)}.`;
}

/** What came in, in a sentence. */
function incomeTakeaway({ months, currency }: FundMonths): string {
  const total = months.reduce((sum, month) => sum + month.receivedMinor, 0);
  const most = months.reduce((top, month) =>
    month.receivedMinor > top.receivedMinor ? month : top,
  );
  return `${signedMoney(total, currency)} came in, less what went back. The largest month is ${monthName(most.month)}, at ${money(most.receivedMinor, currency)}.`;
}

function IncomeMonths({ found }: { found: FundMonths }) {
  return (
    <ChartPanel
      title="Came in by month"
      takeaway={incomeTakeaway(found)}
      footnote="Gifts and Gift Aid recorded in Fundraising, before any payment fees. A month when more went back than came in shows as nothing."
      numbers={
        <DataTable
          caption="What came in for this fund in each month"
          captionHidden
          columns={monthColumns(found.currency).slice(0, 2)}
          rows={found.months}
          rowKey={(month) => month.month}
        />
      }
    >
      <MonthColumns
        title="What came in each month"
        series={[{ key: 'received', label: 'Came in', tone: 'success' }]}
        columns={found.months.map((month) => ({
          month: month.month,
          values: { received: Math.max(0, month.receivedMinor) },
        }))}
        format={(minor) => money(minor, found.currency)}
        formatMonth={monthTick}
        nameMonth={monthName}
      />
    </ChartPanel>
  );
}

function Months({ fund, budgets }: { fund: Fund; budgets: FundBudgets }) {
  // A fund's whole life can run to many years, so its months open on the period in hand.
  const [period, setPeriod] = useState(
    () => budgets.budgets.find((budget) => budget.period.current)?.period.id ?? '',
  );
  const { state, retry } = useLoad(loadFundMonths, `${fund.id}/${period}`);
  const months = state.status === 'ready' ? state.value.months : [];
  const drawn = months.some((month) => month.spentMinor !== 0 || month.promisedMinor !== 0);
  return (
    <div className="flex flex-col gap-3">
      {budgets.budgets.length > 0 && (
        <FormField id="months-period" label="Months in" className="w-64 max-w-full">
          <Select
            value={period}
            onChange={(event) => {
              setPeriod(event.currentTarget.value);
            }}
          >
            <option value="">Its whole life</option>
            {budgets.budgets.map((budget) => (
              <option key={budget.period.id} value={budget.period.id}>
                {periodOption(budget.period)}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <WhenLoaded state={state} label="Loading months" retry={retry}>
        {(found) => (
          <>
            {found.months.some((month) => month.receivedMinor > 0) && (
              <IncomeMonths found={found} />
            )}
            {drawn ? (
              <ChartPanel
                title="Spent and promised by month"
                takeaway={takeaway(found)}
                footnote="Promised money shows in the month it is due. Money agreed with no payment date is left out."
                numbers={
                  <DataTable
                    caption="What this fund spent and promised in each month"
                    captionHidden
                    columns={monthColumns(found.currency).toSpliced(1, 1)}
                    rows={found.months}
                    rowKey={(month) => month.month}
                  />
                }
              >
                <MonthColumns
                  title="Each month's payments"
                  series={[
                    { key: 'spent', label: 'Spent', tone: 'success' },
                    { key: 'promised', label: 'Promised', tone: 'info' },
                  ]}
                  columns={found.months.map((month) => ({
                    month: month.month,
                    values: {
                      spent: Math.max(0, month.spentMinor),
                      promised: Math.max(0, month.promisedMinor),
                    },
                  }))}
                  format={(minor) => money(minor, found.currency)}
                  formatMonth={monthTick}
                  nameMonth={monthName}
                />
              </ChartPanel>
            ) : (
              <Panel title="Spent and promised by month">
                <p className="text-body text-muted">
                  Nothing has been paid or is due from this fund
                  {period === '' ? ' yet' : ' in this period'}.
                </p>
              </Panel>
            )}
          </>
        )}
      </WhenLoaded>
    </div>
  );
}

function Budgets({
  fund,
  budgets,
  onChanged,
}: {
  fund: Fund;
  budgets: FundBudgets;
  onChanged: (budgets: FundBudgets, period: string) => void;
}) {
  const canManage = useCan('funds.funds.manage') && fund.closedAt === null;
  const [editing, setEditing] = useState<Budget | null>(null);
  const columns: readonly Column<Budget>[] = [
    {
      key: 'period',
      header: 'Period',
      rowHeader: true,
      cell: ({ period }) => (
        <>
          {periodOption(period)}
          <span className="block text-sm font-normal text-muted">{periodSpan(period)}</span>
        </>
      ),
    },
    {
      key: 'set',
      header: 'Set',
      align: 'end',
      cell: (row) => <Amount minor={row.setMinor} currency={fund.currency} />,
    },
    {
      key: 'moved',
      header: 'Moved in or out',
      align: 'end',
      cell: (row) =>
        row.movedMinor === 0 ? (
          <None />
        ) : (
          `${money(Math.abs(row.movedMinor), fund.currency)} ${row.movedMinor > 0 ? 'in' : 'out'}`
        ),
    },
    {
      key: 'budget',
      header: 'Budget now',
      align: 'end',
      cell: (row) => <Amount minor={row.figures.budgetMinor} currency={fund.currency} />,
    },
    {
      key: 'spent',
      header: 'Spent',
      align: 'end',
      cell: (row) => money(row.figures.spentMinor, fund.currency),
    },
    {
      key: 'promised',
      header: 'Promised',
      align: 'end',
      cell: (row) => money(row.figures.promisedMinor, fund.currency),
    },
    {
      key: 'free',
      header: 'Free',
      align: 'end',
      cell: (row) => <Free figures={row.figures} currency={fund.currency} />,
    },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: Budget) =>
              row.period.closedAt === null ? (
                <Button
                  onClick={() => {
                    setEditing(row);
                  }}
                >
                  {row.setMinor === null ? 'Set budget' : 'Change'}
                  <span className="sr-only"> for {row.period.name}</span>
                </Button>
              ) : (
                <span className="text-muted">Closed</span>
              ),
          },
        ]
      : []),
  ];
  const now = budgets.budgets.find(({ period }) => period.current);
  return (
    <Panel title="Budgets by period">
      {now !== undefined && (
        <BudgetBar
          label={`Spent and promised in ${now.period.name}`}
          figures={now.figures}
          currency={fund.currency}
        />
      )}
      <DataTable
        caption="This fund's budget in each period, latest first"
        captionHidden
        columns={columns}
        rows={budgets.budgets}
        rowKey={(row) => row.period.id}
        empty={
          <p className="text-body text-muted">
            Add a period under Types and periods, then set this fund's budget for it.
          </p>
        }
      />
      {editing !== null && (
        <BudgetDialog
          fund={fund}
          {...editing}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={(saved) => {
            const { name } = editing.period;
            setEditing(null);
            onChanged(saved, name);
          }}
        />
      )}
    </Panel>
  );
}

function Uses({ fund }: { fund: Fund }) {
  const list = usePagedList();
  const page = /^[1-9]\d{0,4}$/.test(list.value('page')) ? list.value('page') : '1';
  const { state, retry } = useLoad(loadFundUses, `${fund.id}/${page}`);
  const columns: readonly Column<FundUseRow>[] = [
    {
      key: 'name',
      header: 'Paid to',
      rowHeader: true,
      cell: (use) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          <Link to={awardFundsPath(use.id)}>{use.name}</Link>
          {use.programme !== null && (
            <span className="block text-sm font-normal text-muted">{use.programme.title}</span>
          )}
          {use.warnings.length > 0 && (
            <span className="mt-1 block text-sm font-normal text-muted">
              <Tag tone="warning">Went ahead with a warning</Tag>{' '}
              {use.warnings.map((warning) => useWarningLabels[warning]).join(' ')}
              {use.reason !== '' && ` Reason given: ${use.reason}`}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'allocated',
      header: 'From this fund',
      align: 'end',
      cell: (use) => money(use.allocatedMinor, fund.currency),
    },
    {
      key: 'spent',
      header: 'Spent',
      align: 'end',
      cell: (use) => money(use.spentMinor, fund.currency),
    },
    {
      key: 'promised',
      header: 'Promised',
      align: 'end',
      cell: (use) => money(use.promisedMinor, fund.currency),
    },
    {
      key: 'closed',
      header: 'State',
      cell: (use) => (
        <Tag tone={use.closed ? 'neutral' : 'info'}>{use.closed ? 'Closed' : 'Open'}</Tag>
      ),
    },
  ];
  return (
    <Panel
      title="What draws on it"
      actions={<Link to={`${AWARDS_PATH}?show=all&fund=${fund.id}`}>Open as a list</Link>}
    >
      <WhenLoaded state={state} label="Loading what draws on this fund" retry={retry}>
        {(found) => (
          <>
            <DataTable
              caption="What draws on this fund, largest first"
              captionHidden
              columns={columns}
              rows={found.uses}
              rowKey={(use) => use.id}
              empty={
                <p className="text-body text-muted">
                  Nothing draws on this fund yet. Choose funds for an award or a project from the
                  Awards and projects page.
                </p>
              }
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of what draws on this fund"
            />
          </>
        )}
      </WhenLoaded>
    </Panel>
  );
}

function Details({ fund }: { fund: Fund }) {
  const dates =
    fund.spendFrom === null && fund.spendBy === null
      ? 'Any time'
      : [
          fund.spendFrom === null ? null : `From ${formatDate(fund.spendFrom)}`,
          fund.spendBy === null
            ? null
            : `${fund.spendFrom === null ? 'By' : 'by'} ${formatDate(fund.spendBy)}`,
        ]
          .filter(Boolean)
          .join(' ');
  return (
    <Panel title="About this fund">
      <SummaryList
        items={[
          {
            term: 'Type',
            value: `${fund.type.label}, ${treatmentLabels[fund.type.treatment].toLowerCase()} in the accounts`,
          },
          { term: 'Code in your accounts', value: fund.code ?? 'None' },
          { term: 'Donor', value: fund.donor?.name ?? 'None recorded' },
          { term: 'May pay for', value: fund.uses.map((use) => fundUseLabels[use]).join(', ') },
          {
            term: 'Programmes',
            value:
              fund.programmes.length === 0
                ? 'Any programme'
                : fund.programmes.map((programme) => programme.title).join(', '),
          },
          { term: 'To be spent', value: dates },
          {
            term: 'Capital',
            value: !fund.keepsCapital
              ? 'None is kept apart'
              : `Kept apart from what may be spent. Gifts and Gift Aid ${fund.giftsToCapital ? 'add to it' : 'may be spent'}`,
          },
          {
            term: "Donor's say",
            value: fund.askDonor ? 'Asked about each award' : 'Not asked about each award',
          },
          {
            term: 'Description',
            value: fund.description === '' ? 'None' : <LongText>{fund.description}</LongText>,
          },
        ]}
      />
    </Panel>
  );
}

function FundRecord({ loaded }: { loaded: Awaited<ReturnType<typeof loadFund>> }) {
  const [fund, setFund] = useState(loaded.fund);
  const [budgets, setBudgets] = useState(loaded.budgets);
  // Each list the page reads says something of the others, so a change to one reads those again.
  const [figureChanges, setFigureChanges] = useState(0);
  const [entryChanges, setEntryChanges] = useState(0);
  const action = useAction();
  const canManage = useCan('funds.funds.manage');
  const canAsk = useCan('funds.moves.request');
  useRecordTitle(fund.name);
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadFundHistory(fund.id, query),
    [fund.id],
  );
  const open = fund.closedAt === null;
  // The fund's own figures count its budgets, balances and entries, so they are read again after each.
  const refresh = () => {
    loadOneFund(fund.id).then(setFund, () => undefined);
  };
  return (
    <>
      <PageHeader
        title={fund.name}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <Tag tone={treatmentTones[fund.type.treatment]}>{fund.type.label}</Tag>
            {!open && <Tag tone="neutral">Closed</Tag>}
          </span>
        }
        breadcrumbs={[{ label: 'Fund Accounting', to: FUNDS_PATH }, { label: fund.name }]}
        actions={
          <>
            <LinkButton to={statementPath(fund.id)}>Donor's statement</LinkButton>
            {canAsk && open && (
              <LinkButton to={`${NEW_MOVE_PATH}?from=${fund.id}`}>Move money</LinkButton>
            )}
            {canManage &&
              (open ? (
                <>
                  <Button
                    onClick={() =>
                      void action.run(
                        () => closeFund(fund.id),
                        (closed) => {
                          setFund(closed);
                          return 'Fund closed. Nothing new can draw on it, and its figures stay.';
                        },
                      )
                    }
                  >
                    Close fund
                  </Button>
                  <LinkButton to={changeFundPath(fund.id)} variant="primary">
                    Change fund
                  </LinkButton>
                </>
              ) : (
                <Button
                  onClick={() =>
                    void action.run(
                      () => reopenFund(fund.id),
                      (opened) => {
                        setFund(opened);
                        return 'Fund opened again.';
                      },
                    )
                  }
                >
                  Open again
                </Button>
              ))}
          </>
        }
      />
      {action.said}
      {fund.restriction !== '' && (
        <Notice
          tone={isBound(fund.type.treatment) ? 'warning' : 'info'}
          icon="lock"
          title={
            isBound(fund.type.treatment) ? 'What the donor asked for' : 'What it is set aside for'
          }
        >
          <LongText label="what this fund is for">{fund.restriction}</LongText>
        </Notice>
      )}
      {open &&
        fund.daysLeft !== null &&
        fund.spendBy !== null &&
        fund.daysLeft <= loaded.warnDays && (
          <Notice
            tone={fund.daysLeft < 0 ? 'danger' : 'warning'}
            title={
              fund.daysLeft < 0
                ? 'The last day to spend this fund has passed'
                : `${daysLeftWords(fund.daysLeft)} to spend this fund`
            }
          >
            Its last day is {formatDate(fund.spendBy)}.
          </Notice>
        )}
      <LeftInFund
        fund={fund}
        action={action}
        readAgain={entryChanges}
        onChanged={() => {
          setFigureChanges((changes) => changes + 1);
          refresh();
        }}
      />
      <EntriesPanel
        fund={fund}
        action={action}
        readAgain={figureChanges}
        onChanged={() => {
          setEntryChanges((changes) => changes + 1);
          refresh();
        }}
      />
      <FundChargesPanel fund={fund} action={action} readAgain={entryChanges} />
      <section aria-labelledby="whole-life" className="flex flex-col gap-3">
        <h2 id="whole-life" className="text-lg font-semibold tracking-tight text-ink">
          Over its whole life
        </h2>
        <FigureStats
          label="This fund over its whole life"
          figures={{ ...fund.figures, currency: fund.currency, undatedMinor: fund.undatedMinor }}
          receivedMinor={fund.receivedMinor}
          wholeLife
        />
      </section>
      <Budgets
        fund={fund}
        budgets={budgets}
        onChanged={(saved, name) => {
          setBudgets(saved);
          action.say(`Budget for ${name} saved.`);
          refresh();
        }}
      />
      <Months fund={fund} budgets={budgets} />
      <Uses fund={fund} />
      <p className="text-body">
        <Link to={`${MOVES_PATH}?fund=${fund.id}`}>Moves to and from this fund</Link>
      </p>
      <Details fund={fund} />
      <RecordTasksPanel
        routes={{ list: fundsRoutes.listFundTasks, add: fundsRoutes.addFundTask }}
        params={{ fundId: fund.id }}
        record="this fund"
      />
      <RecordHistory load={loadHistory} what="this fund" />
    </>
  );
}

/** One fund: what it is for, where it stands, its budgets, and what draws on it. */
export default function FundPage() {
  const fundId = useParam('fundId');
  const { state, retry } = useLoad(loadFund, fundId);
  return (
    <FundsScreen title="Fund">
      <WhenLoaded state={state} label="Loading this fund" retry={retry}>
        {(loaded) => <FundRecord key={loaded.fund.id} loaded={loaded} />}
      </WhenLoaded>
    </FundsScreen>
  );
}
