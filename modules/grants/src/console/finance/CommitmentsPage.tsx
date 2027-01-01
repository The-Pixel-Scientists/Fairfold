// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  MonthColumns,
  Notice,
  PageHeader,
  Panel,
  Select,
  Stats,
  Tag,
  useAnnounce,
  useAnnounceResult,
  useLoad,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import type { CommitmentMonth, CommitmentSchedule } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { loadProgrammes } from '../submissions/loaders.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { pounds } from './drafts.ts';
import { loadCommitmentMonth, loadCommitments } from './loaders.ts';
import { grantPath } from './paths.ts';

type Row = CommitmentSchedule['months'][number];
type Instalment = CommitmentMonth['instalments'][number];

const monthFormat = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const shortMonth = dateFormatOf({ month: 'short', timeZone: 'UTC' });

/** `2027-04` as "April 2027". */
export const monthName = (month: string) => monthFormat.format(new Date(`${month}-01T00:00Z`));

/** `2027-04` as "Apr", with the year where it turns: "Jan 28". */
export const tickName = (month: string) => {
  const name = shortMonth.format(new Date(`${month}-01T00:00Z`));
  return month.endsWith('-01') ? `${name} ${month.slice(2, 4)}` : name;
};

/** `months` months before `month`: 12 before `2027-04` is `2026-04`. */
export function monthsBefore(month: string, months: number): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  const index = year * 12 + (number - 1) - months;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** The spans of time the page offers: how far back it starts and how many months it shows. */
export const periods = {
  next12: { label: 'The next 12 months', back: 0, months: 12 },
  around: { label: 'The last 12 months and the next 12', back: 12, months: 24 },
  next36: { label: 'The next 3 years', back: 0, months: 36 },
} as const;

export type Period = keyof typeof periods;

const isPeriod = (value: string): value is Period => value in periods;

/**
 * The query a period and programme make, as one string so the page reloads
 * only when it changes. The next twelve months are the API's own default, so
 * that period asks with no months at all.
 */
export function scheduleKey(thisMonth: string, period: Period, programme: string): string {
  const { back, months } = periods[period];
  return [back === 0 ? '' : monthsBefore(thisMonth, back), String(months), programme].join('|');
}

const loadSchedule = (key: string) => {
  const [from = '', months = '12', programme = ''] = key.split('|');
  return loadCommitments({
    ...(from === '' ? {} : { from }),
    ...(months === '12' ? {} : { months }),
    ...(programme === '' ? {} : { programme }),
  });
};

const loadMonth = (key: string) => {
  const [month = '', from = '', programme = ''] = key.split('|');
  return loadCommitmentMonth({
    month,
    from,
    ...(programme === '' ? {} : { programme }),
  });
};

const stateWords: Record<Instalment['state'], { label: string; tone: TagTone }> = {
  scheduled: { label: 'Scheduled', tone: 'neutral' },
  waiting: { label: 'Sent to be paid', tone: 'info' },
  in_run: { label: 'In a payment run', tone: 'info' },
  paid: { label: 'Paid', tone: 'success' },
};

const due = (row: Omit<Row, 'month'>) => row.liabilityMinor + row.contingentMinor;

function monthColumns(currency: string, open: (month: string) => void): readonly Column<Row>[] {
  return [
    { key: 'month', header: 'Month', rowHeader: true, cell: (row) => monthName(row.month) },
    { key: 'paid', header: 'Paid', align: 'end', cell: (row) => pounds(row.paidMinor, currency) },
    {
      key: 'liability',
      header: 'Liabilities',
      align: 'end',
      cell: (row) => pounds(row.liabilityMinor, currency),
    },
    {
      key: 'contingent',
      header: 'Contingent',
      align: 'end',
      cell: (row) => pounds(row.contingentMinor, currency),
    },
    {
      key: 'total',
      header: 'Still to pay',
      align: 'end',
      cell: (row) => pounds(due(row), currency),
    },
    { key: 'payments', header: 'Payments', align: 'end', cell: (row) => row.payments },
    {
      key: 'open',
      header: 'Detail',
      cell: (row) =>
        row.paidMinor + due(row) === 0 ? null : (
          <Button
            variant="secondary"

            aria-label={`Show ${monthName(row.month)}`}
            onClick={() => {
              open(row.month);
            }}
          >
            Show
          </Button>
        ),
    },
  ];
}

const instalmentColumnsIn = (currency: string): readonly Column<Instalment>[] => [
  {
    key: 'grantee',
    header: 'Grantee',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-40 max-w-64 wrap-anywhere whitespace-normal">
        <Link to={grantPath(row.submissionId)}>
          {row.organisation.name === '' ? 'Unnamed organisation' : row.organisation.name}
        </Link>
        <span className="block text-sm text-muted">
          {row.programme.name}, {row.round.name}
        </span>
      </span>
    ),
  },
  { key: 'due', header: 'Due', cell: (row) => formatDate(row.dueOn) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (row) => pounds(row.amountMinor, currency),
  },
  {
    key: 'basis',
    header: 'Basis',
    cell: (row) =>
      row.basis === 'liability' ? (
        'Liability'
      ) : (
        <span className="block min-w-40 max-w-64 wrap-anywhere whitespace-normal">
          Contingent
          <span className="block text-sm text-muted">{row.condition}</span>
        </span>
      ),
  },
  {
    key: 'state',
    header: 'Where it stands',
    cell: (row) => (
      <span className="flex flex-col gap-1">
        <Tag tone={stateWords[row.state].tone}>{stateWords[row.state].label}</Tag>
        {row.paidOn !== null && (
          <span className="text-sm text-muted">{formatDate(row.paidOn)}</span>
        )}
      </span>
    ),
  },
];

/** "3 instalments worth £12,000." */
function worthOf({ instalments, currency }: CommitmentMonth): string {
  if (instalments.length === 0) return 'nothing is due or was paid.';
  const total = instalments.reduce((sum, row) => sum + row.amountMinor, 0);
  const count = `${String(instalments.length)} ${instalments.length === 1 ? 'instalment' : 'instalments'}`;
  return `${count} worth ${pounds(total, currency)}.`;
}

function MonthDetail({
  monthKey,
  month,
  close,
}: {
  monthKey: string;
  month: string;
  close: () => void;
}) {
  const { state, retry } = useLoad(loadMonth, monthKey);
  const detail = state.status === 'ready' ? state.value : null;
  const announce = useAnnounce();
  const summary = detail && `Payments in ${monthName(month)}: ${worthOf(detail)}`;
  // The panel opens away from the button that asked for it, so what is in it is said.
  useEffect(() => {
    if (summary !== null) announce(summary);
  }, [announce, summary]);
  return (
    <Panel
      title={`Payments in ${monthName(month)}`}
      actions={
        <Button variant="secondary" onClick={close}>
          Close
        </Button>
      }
    >
      <WhenLoaded state={state} label={`Loading ${monthName(month)}`} retry={retry}>
        {(detail) =>
          detail.instalments.length === 0 ? (
            <EmptyState title="Nothing in this month" headingLevel="h3">
              No instalment is due or was paid in it.
            </EmptyState>
          ) : (
            <>
              <p className="text-body text-muted">
                {worthOf(detail)} Unpaid instalments that fell due earlier count in the first month
                shown.
              </p>
              <DataTable
                caption={`Instalments in ${monthName(month)}`}
                columns={instalmentColumnsIn(detail.currency)}
                rows={detail.instalments}
                rowKey={(row) => row.id}
              />
            </>
          )
        }
      </WhenLoaded>
    </Panel>
  );
}

/** What is awarded and in no payment yet, which no figure here counts (#1077). */
function Unscheduled({ schedule: { unscheduled, currency } }: { schedule: CommitmentSchedule }) {
  if (unscheduled.awards === 0) return null;
  return (
    <p className="text-body text-muted">
      Not counted here: {pounds(unscheduled.amountMinor, currency)} with no payment scheduled for it
      yet, on {unscheduled.awards === 1 ? '1 award' : `${String(unscheduled.awards)} awards`}.
    </p>
  );
}

function Schedule({
  schedule,
  period,
  programme,
}: {
  schedule: CommitmentSchedule;
  period: Period;
  programme: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  // The button that opened the month, in the chart or the table, to go back to when it is closed.
  const [opener, setOpener] = useState<Element | null>(null);
  const show = (month: string) => {
    setOpener(document.activeElement);
    setOpen(month);
  };
  const total = (pick: (row: Omit<Row, 'month' | 'paidMinor'>) => number) =>
    schedule.months.reduce((sum, row) => sum + pick(row), 0) + pick(schedule.later);
  const first = schedule.months[0]?.month ?? schedule.thisMonth;
  const paid = schedule.months.reduce((sum, row) => sum + row.paidMinor, 0);
  const carried = schedule.carriedForward;
  const showsHistory = periods[period].back > 0;
  if (total((row) => row.payments) === 0 && paid === 0 && schedule.missingRates.length === 0) {
    return (
      <EmptyState title="Nothing is committed yet">
        <Unscheduled schedule={schedule} />
        <p>
          A payment counts here from the moment it is scheduled on an awarded grant until it is
          paid. Open a grant and add its payments to see what you owe, month by month.
        </p>
      </EmptyState>
    );
  }

  return (
    <>
      <Stats
        label="Payments not yet made"
        items={[
          {
            label: 'Liabilities',
            value: pounds(
              total((row) => row.liabilityMinor),
              schedule.currency,
            ),
          },
          {
            label: 'Contingent',
            value: pounds(
              total((row) => row.contingentMinor),
              schedule.currency,
            ),
          },
          {
            label: 'Due after these months',
            value: pounds(
              schedule.later.liabilityMinor + schedule.later.contingentMinor,
              schedule.currency,
            ),
          },
          {
            label: `Carried past ${formatDate(carried.yearEnd)}`,
            value: pounds(carried.liabilityMinor + carried.contingentMinor, schedule.currency),
          },
          ...(showsHistory
            ? [{ label: 'Paid in these months', value: pounds(paid, schedule.currency) }]
            : []),
        ]}
      />
      <Unscheduled schedule={schedule} />
      <Panel>
        <MonthColumns
          title={showsHistory ? 'Paid and still to pay, by month' : 'Still to pay, by month'}
          series={[
            ...(showsHistory ? [{ key: 'paid', label: 'Paid', tone: 'success' as const }] : []),
            { key: 'liability', label: 'Liabilities', tone: 'info' },
            { key: 'contingent', label: 'Contingent', tone: 'warning' },
          ]}
          columns={schedule.months.map((row) => ({
            month: row.month,
            values: {
              paid: showsHistory ? row.paidMinor : 0,
              liability: row.liabilityMinor,
              contingent: row.contingentMinor,
            },
          }))}
          format={(amountMinor) => pounds(amountMinor, schedule.currency)}
          formatMonth={tickName}
          nameMonth={monthName}
          now={showsHistory ? schedule.thisMonth : undefined}
          selected={open}
          onSelect={show}
          selectLabel="Show the payments in"
        />
        <p className="text-sm text-muted">
          Pick a month to see the grants and instalments behind it. The table below holds the same
          figures.
        </p>
      </Panel>
      {open !== null && (
        <MonthDetail
          monthKey={[open, first, programme].join('|')}
          month={open}
          close={() => {
            setOpen(null);
            if (opener instanceof HTMLElement) opener.focus();
          }}
        />
      )}
      {schedule.missingRates.length > 0 && (
        <Notice tone="warning" title="Some payments are left out">
          No exchange rate is recorded yet for {schedule.missingRates.join(', ')}, so payments in{' '}
          {schedule.missingRates.length === 1 ? 'it' : 'them'} are not counted in these{' '}
          {schedule.currency} figures. Record a rate in Settings, Currencies.
        </Notice>
      )}
      <DataTable
        caption="Commitments by month"
        columns={monthColumns(schedule.currency, show)}
        rows={schedule.months}
        rowKey={(row) => row.month}
      />
    </>
  );
}

function Commitments() {
  // This month where the organisation is: in UTC the new month starts an hour late all summer.
  const thisMonth = useTenantDay()(new Date()).slice(0, 7);
  const [period, setPeriod] = useState<Period>('next12');
  const [programme, setProgramme] = useState('');
  const programmes = useLoad(loadProgrammes);
  const { state, retry } = useLoad(loadSchedule, scheduleKey(thisMonth, period, programme));
  const schedule = state.status === 'ready' ? state.value : null;
  const chosen =
    programmes.state.status === 'ready'
      ? programmes.state.value.find(({ id }) => id === programme)?.title
      : undefined;
  useAnnounceResult(
    schedule,
    schedule && `Commitments for ${chosen ?? 'every programme'}. ${periods[period].label}.`,
  );
  return (
    <>
      <PageHeader
        title="Commitments"
        description="Every scheduled payment not yet made, month by month: liabilities you are bound to pay, and contingent payments that depend on a condition. A payment past its due date counts in the first month shown."
      />
      <div className="flex flex-wrap items-end gap-4">
        <FormField id="commitments-period" label="Months shown" className="w-72">
          <Select
            value={period}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (isPeriod(value)) setPeriod(value);
            }}
          >
            {Object.entries(periods).map(([key, { label }]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        {programmes.state.status === 'ready' && programmes.state.value.length > 0 && (
          <FormField id="commitments-programme" label="Programme" className="w-64">
            <Select
              value={programme}
              onChange={(event) => {
                setProgramme(event.currentTarget.value);
              }}
            >
              <option value="">Every programme</option>
              {programmes.state.value.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.title}
                </option>
              ))}
            </Select>
          </FormField>
        )}
      </div>
      <WhenLoaded state={state} label="Loading the commitments" retry={retry}>
        {(schedule) => (
          <Schedule
            key={`${period}|${programme}`}
            schedule={schedule}
            period={period}
            programme={programme}
          />
        )}
      </WhenLoaded>
    </>
  );
}

/** The commitment schedule for the finance team. */
export default function CommitmentsPage() {
  return (
    <ReadPage title="Commitments" what="commitments">
      <Commitments />
    </ReadPage>
  );
}
