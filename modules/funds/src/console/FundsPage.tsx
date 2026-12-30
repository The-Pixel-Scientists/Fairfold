// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Tag,
  useCan,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, PagedList } from '@pixel-scientists/ui';
import { TodoList } from '@pixel-scientists/ui/tool';
import type { TodoItem } from '@pixel-scientists/ui/tool';

import { fundShowLabels, fundShows } from '../contracts/index.ts';
import type { FundRow, FundsOverview, FundType, Period } from '../contracts/index.ts';
import { loadLanding } from './loaders.ts';
import {
  Amount,
  FigureStats,
  Free,
  FundSections,
  FundsScreen,
  LeftNow,
  LinkButton,
  None,
} from './parts.tsx';
import {
  AWARDS_PATH,
  BUDGETS_PATH,
  CHARGES_PATH,
  fundPath,
  FUNDS_PATH,
  MOVES_PATH,
  NEW_FUND_PATH,
  SETTINGS_PATH,
} from './paths.ts';
import {
  count,
  daysLeftWords,
  formatDate,
  periodOption,
  periodSpan,
  signedMoney,
  treatmentTones,
  usesCount,
} from './words.ts';

const TITLE = 'Fund Accounting';

/** What the figures say someone should look at, the most pressing first. */
function stepsFor({ todo, warnDays, period, strayIncome }: FundsOverview): TodoItem[] {
  const steps: TodoItem[] = [];
  if (todo.fundsOver > 0) {
    steps.push({
      tone: 'danger',
      title: `${count(todo.fundsOver, 'fund')} over budget`,
      detail: 'More is spent and promised than the budget for this period.',
      to: `${FUNDS_PATH}?show=over`,
    });
  }
  if (todo.fundsShort > 0) {
    steps.push({
      tone: 'danger',
      title: `${count(todo.fundsShort, 'fund')} with more promised than is left`,
      detail: 'The awards and projects agreed come to more than the money in the fund.',
      to: `${FUNDS_PATH}?show=short`,
    });
  }
  if (todo.movesWaiting > 0) {
    steps.push({
      tone: 'warning',
      title: `${count(todo.movesWaiting, 'move')} waiting for approval`,
      detail: 'The budgets do not change until someone other than whoever asked approves.',
      to: `${MOVES_PATH}?status=requested`,
    });
  }
  if (todo.awardsUnfunded > 0) {
    steps.push({
      tone: 'warning',
      title: `${usesCount(todo.awardsUnfunded)} with no fund`,
      detail: 'Until each one draws on a fund, no budget shows what it costs.',
      to: `${AWARDS_PATH}?show=none`,
    });
  }
  if (todo.awardsUneven > 0) {
    steps.push({
      tone: 'warning',
      title: `${usesCount(todo.awardsUneven)} whose funds do not add up`,
      detail: 'The funds cover less than it is worth, or more, often because its amount changed.',
      to: AWARDS_PATH,
    });
  }
  if (todo.chargesDue > 0) {
    steps.push({
      tone: 'info',
      title: `${count(todo.chargesDue, 'charge')} ${todo.chargesDue === 1 ? 'is' : 'are'} due`,
      detail: 'Each one is worked out for you. Nothing is taken until someone has checked it.',
      to: CHARGES_PATH,
    });
  }
  if (todo.fundsEnding > 0) {
    steps.push({
      tone: 'info',
      title: `${count(todo.fundsEnding, 'fund')} with a last day to spend coming up`,
      detail: `The last day is within ${count(warnDays, 'day')}, or has passed, and money is left.`,
      to: `${FUNDS_PATH}?show=ending`,
    });
  }
  for (const { currency, amountMinor, gifts } of strayIncome) {
    steps.push({
      tone: 'info',
      title: `${signedMoney(amountMinor, currency)} came in with no fund`,
      detail:
        gifts === 0
          ? 'None of it is a gift, so it is Gift Aid. Choose a fund for it here.'
          : `${count(gifts, 'gift')}. Choose a fund on each gift in Fundraising, or one fund for all of them here.`,
      to: SETTINGS_PATH,
    });
  }
  if (todo.fundsUnbudgeted > 0 && period !== null) {
    steps.push({
      tone: 'info',
      title: `${count(todo.fundsUnbudgeted, 'fund')} with no budget for ${period.name}`,
      detail: 'Set a budget to see what is free, even if it is zero.',
      to: BUDGETS_PATH,
    });
  }
  return steps;
}

const columns: readonly Column<FundRow>[] = [
  {
    key: 'name',
    header: 'Fund',
    rowHeader: true,
    cell: (fund) => (
      <span className="block min-w-48 wrap-anywhere whitespace-normal">
        <Link to={fundPath(fund.id)}>{fund.name}</Link>
        {(fund.code !== null || fund.closedAt !== null) && (
          <span className="block text-sm font-normal text-muted">
            {[fund.code, fund.closedAt === null ? null : 'Closed'].filter(Boolean).join(', ')}
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'type',
    header: 'Type',
    cell: (fund) => <Tag tone={treatmentTones[fund.type.treatment]}>{fund.type.label}</Tag>,
  },
  {
    key: 'left',
    header: 'Left now',
    align: 'end',
    cell: (fund) => <LeftNow left={fund.left} currency={fund.currency} />,
  },
  {
    key: 'budget',
    header: 'Budget',
    align: 'end',
    cell: (fund) => <Amount minor={fund.figures.budgetMinor} currency={fund.currency} />,
  },
  {
    key: 'spent',
    header: 'Spent',
    align: 'end',
    cell: (fund) => <Amount minor={fund.figures.spentMinor} currency={fund.currency} />,
  },
  {
    key: 'promised',
    header: 'Promised',
    align: 'end',
    cell: (fund) => <Amount minor={fund.figures.promisedMinor} currency={fund.currency} />,
  },
  {
    key: 'free',
    header: 'Free',
    align: 'end',
    cell: (fund) => <Free figures={fund.figures} currency={fund.currency} />,
  },
  {
    key: 'spendBy',
    header: 'Last day to spend',
    cell: (fund) =>
      fund.spendBy === null || fund.daysLeft === null ? (
        <None words="No last day" />
      ) : (
        <>
          {formatDate(fund.spendBy)}
          <span className="block text-sm text-muted">{daysLeftWords(fund.daysLeft)}</span>
        </>
      ),
  },
];

/** The first steps, for an organisation that has set nothing up. */
function GettingStarted({ hasPeriod, canManage }: { hasPeriod: boolean; canManage: boolean }) {
  return (
    <EmptyState
      title="Set up your funds"
      headingLevel="h2"
      action={
        canManage ? (
          hasPeriod ? (
            <LinkButton to={NEW_FUND_PATH} variant="primary">
              Add a fund
            </LinkButton>
          ) : (
            <LinkButton to={SETTINGS_PATH} variant="primary">
              Add your first period
            </LinkButton>
          )
        ) : undefined
      }
    >
      <p>
        Add the period you budget for, such as this financial year. Then add each fund, set its
        budget and choose which fund each award and project draws on. From then on this page shows
        what is spent, promised and free.
      </p>
      {!canManage && <p>Someone who looks after funds at your organisation can do this.</p>}
    </EmptyState>
  );
}

interface Loaded {
  overview: FundsOverview;
  list: Awaited<ReturnType<typeof loadLanding>>['list'];
  periods: Period[];
  types: FundType[];
}

function Funds({ loaded, list }: { loaded: Loaded; list: PagedList }) {
  const canManage = useCan('funds.funds.manage');
  const { overview, periods, types } = loaded;
  const found = loaded.list;
  if (overview.openFunds === 0 && found.total === 0 && list.key === '') {
    return <GettingStarted hasPeriod={periods.length > 0} canManage={canManage} />;
  }
  const steps = stepsFor(overview);
  const period = found.period;
  return (
    <>
      {overview.totals.map((totals) => (
        <section
          key={totals.currency}
          aria-labelledby={`totals-${totals.currency}`}
          className="flex flex-col gap-3"
        >
          <h2
            id={`totals-${totals.currency}`}
            className="text-lg font-semibold tracking-tight text-ink"
          >
            {overview.period === null ? 'All open funds' : overview.period.name}
            {overview.totals.length > 1 && ` in ${totals.currency}`}
          </h2>
          <FigureStats
            label={`Open funds in ${totals.currency}`}
            figures={totals}
            receivedMinor={totals.receivedMinor}
            left={totals.left}
          />
        </section>
      ))}
      <TodoList items={steps} />
      <Panel title="Funds">
        <PagedToolbar
          list={list}
          search="Fund name or code"
          filters={[
            {
              name: 'show',
              label: 'Show',
              options: fundShows.map((show) => ({ value: show, label: fundShowLabels[show] })),
            },
            {
              name: 'type',
              label: 'Type',
              options: [
                { value: '', label: 'Any type' },
                ...types.map((type) => ({ value: type.key, label: type.label })),
              ],
            },
            ...(periods.length > 1 && period !== null
              ? [
                  {
                    name: 'period',
                    label: 'Figures for',
                    initial: overview.period?.id ?? period.id,
                    options: periods.map((each) => ({ value: each.id, label: periodOption(each) })),
                  },
                ]
              : []),
          ]}
          found={`${count(found.total, 'fund')}${
            period === null ? '' : `, with figures for ${periodSpan(period)}`
          }`}
        />
        <DataTable
          caption="Funds by name, with what is spent, promised, free and left"
          captionHidden
          columns={columns}
          rows={found.funds}
          rowKey={(fund) => fund.id}
          empty={<p className="text-body text-muted">No funds match.</p>}
        />
        <Pager
          list={list}
          page={found.page}
          pageSize={found.pageSize}
          total={found.total}
          label="Pages of funds"
        />
      </Panel>
    </>
  );
}

/** The landing page: where the budgets stand, what needs someone, and every fund. */
export default function FundsPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadLanding, list.key);
  const canManage = useCan('funds.funds.manage');
  return (
    <FundsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What came in for each fund, what is spent and promised from it, and what is left. The figures come from your gifts, awards, projects and payments here. Your accounts package stays the official record."
        actions={
          canManage && (
            <LinkButton to={NEW_FUND_PATH} variant="primary">
              Add a fund
            </LinkButton>
          )
        }
      >
        <FundSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading funds" retry={retry}>
        {(loaded) => <Funds loaded={loaded} list={list} />}
      </WhenLoaded>
    </FundsScreen>
  );
}
