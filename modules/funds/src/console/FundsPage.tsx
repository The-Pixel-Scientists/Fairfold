// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  Notice,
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
import type { Column, NoticeTone, PagedList } from '@pixel-scientists/ui';

import { fundShowLabels, fundShows } from '../contracts/index.ts';
import type { FundRow, FundsOverview, FundType, Period } from '../contracts/index.ts';
import { loadLanding } from './loaders.ts';
import { Amount, FigureStats, Free, FundsScreen, LinkButton, None } from './parts.tsx';
import {
  AWARDS_PATH,
  BUDGETS_PATH,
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
  treatmentTones,
  usesCount,
} from './words.ts';

const TITLE = 'Fund Accounting';

interface Step {
  key: string;
  tone: NoticeTone;
  title: string;
  detail: string;
  to: string;
  link: string;
}

/** What the figures say someone should look at, the most pressing first. */
function stepsFor({ todo, warnDays, period }: FundsOverview): Step[] {
  const steps: Step[] = [];
  if (todo.fundsOver > 0) {
    steps.push({
      key: 'over',
      tone: 'danger',
      title: `${count(todo.fundsOver, 'fund')} over budget`,
      detail: 'More is spent and promised than the budget for this period.',
      to: `${FUNDS_PATH}?show=over`,
      link: 'See which',
    });
  }
  if (todo.movesWaiting > 0) {
    steps.push({
      key: 'moves',
      tone: 'warning',
      title: `${count(todo.movesWaiting, 'move')} waiting for approval`,
      detail: 'The budgets do not change until someone other than whoever asked approves.',
      to: `${MOVES_PATH}?status=requested`,
      link: 'Open the moves',
    });
  }
  if (todo.awardsUnfunded > 0) {
    steps.push({
      key: 'unfunded',
      tone: 'warning',
      title: `${usesCount(todo.awardsUnfunded)} with no fund`,
      detail: 'Until each one draws on a fund, no budget shows what it costs.',
      to: `${AWARDS_PATH}?show=none`,
      link: 'Choose their funds',
    });
  }
  if (todo.awardsUneven > 0) {
    steps.push({
      key: 'uneven',
      tone: 'warning',
      title: `${usesCount(todo.awardsUneven)} whose funds do not add up`,
      detail: 'The funds cover less than it is worth, or more, often because its amount changed.',
      to: AWARDS_PATH,
      link: 'Put them right',
    });
  }
  if (todo.fundsEnding > 0) {
    steps.push({
      key: 'ending',
      tone: 'info',
      title: `${count(todo.fundsEnding, 'fund')} with a last day to spend coming up`,
      detail: `The last day is within ${count(warnDays, 'day')}, or has passed, and money is left.`,
      to: `${FUNDS_PATH}?show=ending`,
      link: 'See which',
    });
  }
  if (todo.fundsUnbudgeted > 0 && period !== null) {
    steps.push({
      key: 'unbudgeted',
      tone: 'info',
      title: `${count(todo.fundsUnbudgeted, 'fund')} with no budget for ${period.name}`,
      detail: 'Set a budget to see what is free, even if it is zero.',
      to: BUDGETS_PATH,
      link: 'Set budgets',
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
      <span className="block min-w-48 whitespace-normal">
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
          <FigureStats label={`Open funds in ${totals.currency}`} figures={totals} />
        </section>
      ))}
      {steps.length > 0 && (
        <section aria-labelledby="funds-steps" className="flex flex-col gap-3">
          <h2 id="funds-steps" className="text-lg font-semibold tracking-tight text-ink">
            What needs doing
          </h2>
          <ul className="flex flex-col gap-2">
            {steps.map((step) => (
              <li key={step.key}>
                <Notice
                  tone={step.tone}
                  title={step.title}
                  action={<Link to={step.to}>{step.link}</Link>}
                >
                  {step.detail}
                </Notice>
              </li>
            ))}
          </ul>
        </section>
      )}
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
          caption="Funds by name, with what is spent, promised and free"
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
        description="What each fund has to spend, what is spent and promised from it, and what is free. The figures come from your awards, projects and payments here; your accounts package stays the book of record."
        actions={
          <>
            <LinkButton to={BUDGETS_PATH}>Budgets</LinkButton>
            <LinkButton to={`${AWARDS_PATH}?show=all`}>Awards and projects</LinkButton>
            <LinkButton to={MOVES_PATH}>Moves</LinkButton>
            <LinkButton to={SETTINGS_PATH}>Types and periods</LinkButton>
            {canManage && (
              <LinkButton to={NEW_FUND_PATH} variant="primary">
                Add a fund
              </LinkButton>
            )}
          </>
        }
      />
      <WhenLoaded state={state} label="Loading funds" retry={retry}>
        {(loaded) => <Funds loaded={loaded} list={list} />}
      </WhenLoaded>
    </FundsScreen>
  );
}
