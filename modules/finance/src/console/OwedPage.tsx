// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money owed to the organisation (issue 390): how much, how late, what to
// chase, and every record, searched and paged by the server.

import {
  ChartPanel,
  DataTable,
  EmptyState,
  formatTime,
  HorizontalBars,
  Link,
  MonthColumns,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Stats,
  Tag,
  useCan,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, PagedList } from '@pixel-scientists/ui';

import { owedAges, owedShows, owedStates } from '../contracts/index.ts';
import type { OwedAge, OwedKind, OwedOverview, OwedSummary } from '../contracts/index.ts';
import { loadOwedList } from './loaders.ts';
import { LinkButton, None, PaymentsScreen, StepList } from './owed-parts.tsx';
import type { Step } from './owed-parts.tsx';
import { NEW_OWED_PATH, OWED_PATH, OWED_SETTINGS_PATH, owedPath, PAYMENTS_PATH } from './paths.ts';
import { amountsIn } from './PaymentsOverview.tsx';
import { PaymentsSections } from './PaymentsSections.tsx';
import { count, formatDate, monthName, monthTick, nameCell, owedTones, pounds } from './words.ts';

const TITLE = 'Money owed to you';

type Loaded = Awaited<ReturnType<typeof loadOwedList>>;

function stepsFor({ counts }: OwedOverview, canApprove: boolean): Step[] {
  const steps: Step[] = [];
  if (counts.readyToChase > 0) {
    steps.push({
      key: 'chase',
      tone: 'warning',
      title: `${count(counts.readyToChase, 'late payment')} to chase`,
      detail: 'Late, and nobody has been in touch lately.',
      to: `${OWED_PATH}?show=chase`,
      link: 'See which',
    });
  }
  if (counts.writeOffsWaiting > 0) {
    steps.push({
      key: 'write-offs',
      tone: canApprove ? 'warning' : 'info',
      title: `${count(counts.writeOffsWaiting, 'write-off')} waiting for approval`,
      detail: 'The money stays owed until someone other than whoever asked approves.',
      to: `${OWED_PATH}?show=write_off`,
      link: 'See which',
    });
  }
  return steps;
}

const columns: readonly Column<OwedSummary>[] = [
  {
    key: 'payer',
    header: 'Owed by',
    rowHeader: true,
    cell: (owed) => (
      <span className={nameCell}>
        <Link to={owedPath(owed.id)}>{owed.payer.name}</Link>
        <span className="block text-sm font-normal text-muted">
          {owed.reference}, {owed.kind.label}
        </span>
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Status',
    cell: (owed) => (
      <span className="flex flex-wrap gap-1">
        <Tag tone={owedTones[owed.state]}>{owedStates[owed.state]}</Tag>
        {owed.writeOffWaiting && <Tag tone="warning">Write-off waiting</Tag>}
        {owed.closed !== null && (
          <span className="block w-full text-sm text-muted">
            {formatTime(owed.closed.at)}
            {owed.closed.by === null ? '' : ` by ${owed.closed.by}`}: {owed.closed.reason}
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'left',
    header: 'Still owed',
    align: 'end',
    cell: (owed) => (
      <>
        {pounds(owed.leftMinor, owed.currency)}
        {owed.leftMinor !== owed.amountMinor && (
          <span className="block text-sm text-muted">
            of {pounds(owed.amountMinor, owed.currency)}
          </span>
        )}
      </>
    ),
  },
  {
    key: 'late',
    header: 'Late',
    align: 'end',
    cell: (owed) =>
      owed.lateSince === null ? (
        <None />
      ) : (
        <>
          <span className="font-semibold text-danger">{pounds(owed.lateMinor, owed.currency)}</span>
          <span className="block text-sm text-muted">since {formatDate(owed.lateSince)}</span>
        </>
      ),
  },
  {
    key: 'next',
    header: 'Next due',
    cell: (owed) =>
      owed.nextDueOn === null ? (
        <None words="Nothing more is due" />
      ) : (
        <>
          {formatDate(owed.nextDueOn)}
          <span className="block text-sm text-muted">
            {pounds(owed.nextDueMinor, owed.currency)}
          </span>
        </>
      ),
  },
  {
    key: 'chased',
    header: 'Last chased',
    cell: (owed) =>
      owed.lastChasedOn === null ? <None words="Never" /> : formatDate(owed.lastChasedOn),
  },
];

const ageFills: Record<OwedAge, string> = {
  not_due: 'fill-info',
  to_30: 'fill-warning',
  to_60: 'fill-warning',
  to_90: 'fill-danger',
  over_90: 'fill-danger',
};

function Ages({ overview: { ages, currency } }: { overview: OwedOverview }) {
  const late = ages.filter(({ age }) => age !== 'not_due');
  const lateMinor = late.reduce((sum, { leftMinor }) => sum + leftMinor, 0);
  const all = ages.reduce((sum, { leftMinor }) => sum + leftMinor, 0);
  const oldest = ages.find(({ age }) => age === 'over_90');
  return (
    <ChartPanel
      title="How late it is"
      takeaway={
        lateMinor === 0
          ? `None of the ${pounds(all, currency)} still owed is late.`
          : `${pounds(lateMinor, currency)} of ${pounds(all, currency)} is late${
              oldest === undefined || oldest.leftMinor === 0
                ? '.'
                : `, ${pounds(oldest.leftMinor, currency)} of it by more than 90 days.`
            }`
      }
      summary={ages
        .map(({ age, leftMinor }) => `${owedAges[age]}: ${pounds(leftMinor, currency)}.`)
        .join(' ')}
      footnote={`Money owed in ${currency}. Each date counts by itself, so one record can be in two rows.`}
      numbers={
        <DataTable
          caption="What is still owed, by how late it is"
          captionHidden
          columns={[
            { key: 'age', header: 'How late', rowHeader: true, cell: ({ age }) => owedAges[age] },
            {
              key: 'left',
              header: 'Still owed',
              align: 'end',
              cell: ({ leftMinor }) => pounds(leftMinor, currency),
            },
            { key: 'owed', header: 'Records', align: 'end', cell: ({ owed }) => owed },
          ]}
          rows={ages}
          rowKey={({ age }) => age}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Still owed', fill: 'fill-accent' }]}
        max={Math.max(1, ...ages.map(({ leftMinor }) => leftMinor))}
        rows={ages.map(({ age, leftMinor }) => ({
          key: age,
          label: owedAges[age],
          values: [{ value: leftMinor, text: pounds(leftMinor, currency), fill: ageFills[age] }],
        }))}
      />
    </ChartPanel>
  );
}

function Months({ overview: { months, currency } }: { overview: OwedOverview }) {
  const received = months.reduce((sum, month) => sum + month.receivedMinor, 0);
  const due = months.reduce((sum, month) => sum + month.dueMinor, 0);
  return (
    <ChartPanel
      title="Received and due by month"
      takeaway={`${pounds(received, currency)} came in over the last 12 months. ${pounds(due, currency)} is due in the next 6.`}
      footnote={`Money in ${currency}. Late money is not on this chart, because its month has gone.`}
      numbers={
        <DataTable
          caption="What came in and what is due in each month"
          captionHidden
          columns={[
            {
              key: 'month',
              header: 'Month',
              rowHeader: true,
              cell: ({ month }) => monthName(month),
            },
            {
              key: 'received',
              header: 'Received',
              align: 'end',
              cell: ({ receivedMinor }) => pounds(receivedMinor, currency),
            },
            {
              key: 'due',
              header: 'Due',
              align: 'end',
              cell: ({ dueMinor }) => pounds(dueMinor, currency),
            },
          ]}
          rows={months}
          rowKey={({ month }) => month}
        />
      }
    >
      <MonthColumns
        title="Each month's money"
        series={[
          { key: 'received', label: 'Received', tone: 'success' },
          { key: 'due', label: 'Due', tone: 'info' },
        ]}
        columns={months.map(({ month, receivedMinor, dueMinor }) => ({
          month,
          values: { received: receivedMinor, due: dueMinor },
        }))}
        format={(minor) => pounds(minor, currency)}
        formatMonth={monthTick}
        nameMonth={monthName}
      />
    </ChartPanel>
  );
}

function Figures({ overview }: { overview: OwedOverview }) {
  const { totals, received, counts, currency } = overview;
  const across = (read: (total: (typeof totals)[number]) => number) =>
    amountsIn(
      totals.map((total) => ({ currency: total.currency, amountMinor: read(total) })),
      currency,
    );
  return (
    <Stats
      label="Money owed"
      items={[
        {
          label: 'Still owed',
          value: across((total) => total.leftMinor),
          detail: count(counts.open, 'record'),
        },
        {
          label: 'Late',
          value: across((total) => total.lateMinor),
          detail: counts.late === 0 ? 'Nothing is late' : count(counts.late, 'record'),
        },
        {
          label: 'Due in the next 30 days',
          value: across((total) => total.dueSoonMinor),
        },
        {
          label: 'Received in the last 12 months',
          value: amountsIn(received, currency),
        },
      ]}
    />
  );
}

function Owed({
  loaded: { overview, list: found, kinds },
  list,
}: {
  loaded: Loaded;
  list: PagedList;
}) {
  const canManage = useCan('finance.owed.manage');
  const canApprove = useCan('finance.write_offs.approve');
  if (found.total === 0 && list.key === '' && overview.counts.open === 0) {
    return (
      <EmptyState
        title="Nothing is owed to you"
        headingLevel="h2"
        action={
          canManage ? (
            <LinkButton to={NEW_OWED_PATH} variant="primary">
              Record money owed
            </LinkButton>
          ) : undefined
        }
      >
        <p>
          Record it here when a grantee agrees to send back what they did not spend, when you paid
          too much, or when a grant is to be paid back over time. You can then see what is late,
          send reminders and record what comes in.
        </p>
        <p>
          <Link to={`${OWED_PATH}?show=all`}>See what was paid back or closed</Link>
        </p>
      </EmptyState>
    );
  }
  return (
    <>
      <Figures overview={overview} />
      <StepList steps={stepsFor(overview, canApprove)} />
      <Panel title="Every record">
        <PagedToolbar
          list={list}
          search="Name or reference"
          filters={[
            {
              name: 'show',
              label: 'Show',
              options: Object.entries(owedShows).map(([value, label]) => ({ value, label })),
            },
            {
              name: 'kind',
              label: 'Kind',
              options: [
                { value: '', label: 'Any kind' },
                ...kinds.map((kind: OwedKind) => ({ value: kind.key, label: kind.label })),
              ],
            },
          ]}
          found={`${count(found.total, 'record')}${
            found.left.length === 0
              ? ''
              : `, ${amountsIn(found.left, overview.currency)} still owed`
          }`}
        />
        <DataTable
          caption="Money owed, the latest first"
          captionHidden
          columns={columns}
          rows={found.owed}
          rowKey={(owed) => owed.id}
          empty={<p className="text-body text-muted">Nothing matches.</p>}
        />
        <Pager
          list={list}
          page={found.page}
          pageSize={found.pageSize}
          total={found.total}
          label="Pages of money owed"
        />
      </Panel>
      {overview.counts.open > 0 && (
        <div className="grid items-start gap-stack 2xl:grid-cols-[2fr_3fr]">
          <Ages overview={overview} />
          <Months overview={overview} />
        </div>
      )}
    </>
  );
}

export default function OwedPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadOwedList, list.key);
  const canManage = useCan('finance.owed.manage');
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Money to come back: unspent grants, overpayments and grants that are paid back. It is tracked and chased here, and nothing is ever added to it. Your accounts package stays the book of record."
        breadcrumbs={[{ label: 'Payments', to: PAYMENTS_PATH }, { label: TITLE }]}
        actions={
          <>
            <LinkButton to={OWED_SETTINGS_PATH}>Kinds and reminders</LinkButton>
            {canManage && (
              <LinkButton to={NEW_OWED_PATH} variant="primary">
                Record money owed
              </LinkButton>
            )}
          </>
        }
      >
        <PaymentsSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading money owed" retry={retry}>
        {(loaded) => <Owed loaded={loaded} list={list} />}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
