// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  Button,
  ChartPanel,
  ChoiceField,
  ConfirmButton,
  DataTable,
  FormDialog,
  FormField,
  HorizontalBars,
  Link,
  minorOf,
  Nothing,
  Notice,
  PageHeader,
  Panel,
  refuse,
  Select,
  Stats,
  TextField,
  useAction,
  useCan,
  useLoad,
  usePagedList,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { dcaMessages, sharedBases, sharedBasisLabels } from '../contracts/index.ts';
import type { ActivityReport, ReportFigures, SharedBasis, SharedCost } from '../contracts/index.ts';
import { addSharedCost, changeSharedCost, loadReport, removeSharedCost } from './loaders.ts';
import { ActivitiesScreen, ActivitySections } from './parts.tsx';
import { ACTIVITIES_PATH, SETTINGS_PATH, SUPPORT_PATH } from './paths.ts';
import { reportCsv } from './report-csv.ts';
import { count, formatDate, money, timeWords } from './words.ts';

const TITLE = 'Charitable activities';

/** Offers text to the browser to save as a file. The text stays in memory and goes nowhere else. */
function saveText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

const yearWords = (year: ActivityReport['year']): string =>
  `${formatDate(year.startsOn)} to ${formatDate(year.endsOn)}`;

interface Row {
  key: string;
  label: string;
  detail: string;
  now: ReportFigures;
  before: ReportFigures;
}

const columns = (currency: string): readonly Column<Row>[] => {
  const figure = (
    key: 'directMinor' | 'institutionsMinor' | 'individualsMinor' | 'supportMinor',
    header: string,
  ): Column<Row> => ({
    key,
    // Long headings wrap, so the year before still fits beside them.
    header: (
      <span className="inline-block max-w-28 min-w-24 wrap-anywhere whitespace-normal">
        {header}
      </span>
    ),
    align: 'end',
    cell: (row) => money(row.now[key], currency),
  });
  return [
    {
      key: 'activity',
      header: 'Charitable activity',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          {row.label}
          {row.detail !== '' && (
            <span className="block text-sm font-normal text-muted">{row.detail}</span>
          )}
        </span>
      ),
    },
    figure('directMinor', 'Own work'),
    figure('institutionsMinor', 'Grants to organisations'),
    figure('individualsMinor', 'Grants to people'),
    figure('supportMinor', 'Support costs'),
    {
      key: 'total',
      header: 'Total',
      align: 'end',
      cell: (row) => <strong>{money(row.now.totalMinor, currency)}</strong>,
    },
    {
      key: 'before',
      header: 'Year before',
      align: 'end',
      cell: (row) => money(row.before.totalMinor, currency),
    },
  ];
};

function SharedDialog({
  report,
  cost,
  onClose,
  onSaved,
}: {
  report: ActivityReport;
  cost: SharedCost | null;
  onClose: () => void;
  onSaved: (report: ActivityReport) => void;
}) {
  const [name, setName] = useState(cost?.name ?? '');
  const [amount, setAmount] = useState<unknown>(amountOf(cost?.amountMinor, report.currency));
  const [basis, setBasis] = useState<string>(cost?.basis ?? 'all');
  const opened = useOpened(cost);
  const form = useSubmit(['name', 'amountMinor', 'basis'], async () => {
    const body = {
      name,
      amountMinor: minorOf(amount) ?? refuse('amountMinor', dcaMessages.amount),
      basis: basis as SharedBasis,
    };
    onSaved(
      await (cost === null
        ? addSharedCost({ year: report.year.startsOn, ...body })
        : opened((options) => changeSharedCost(cost.id, body, options))),
    );
  });
  return (
    <FormDialog
      title={cost === null ? 'Add a shared cost' : 'Change a shared cost'}
      description={`For ${yearWords(report.year)}. Take the amount from your accounts.`}
      submit={cost === null ? 'Add cost' : 'Save cost'}
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="name"
        label="Name"
        hint="Such as Finance and payroll, or Governance."
        value={name}
        onChange={setName}
      />
      <AmountField
        form={form}
        id="amountMinor"
        label="Amount"
        value={amount}
        onChange={setAmount}
        currency={report.currency}
      />
      <ChoiceField
        form={form}
        id="basis"
        label="How to share it"
        hint="Your accounts say which basis you used, so choose the same one each year."
        value={basis}
        onChange={setBasis}
        options={sharedBases.map((each) => ({ value: each, label: sharedBasisLabels[each] }))}
      />
    </FormDialog>
  );
}

function SharedCosts({
  report,
  action,
  onSaved,
}: {
  report: ActivityReport;
  action: Action;
  onSaved: (report: ActivityReport) => void;
}) {
  const canManage = useCan('dca.settings.manage');
  const [open, setOpen] = useState<SharedCost | 'new' | null>(null);
  const sharedColumns: readonly Column<SharedCost>[] = [
    { key: 'name', header: 'Cost', rowHeader: true, cell: (cost) => cost.name },
    { key: 'basis', header: 'Shared', cell: (cost) => sharedBasisLabels[cost.basis] },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (cost) => money(cost.amountMinor, report.currency),
    },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (cost: SharedCost) => (
              <span className="flex flex-wrap gap-1">
                <Button
                  variant="quiet"
                  onClick={() => {
                    setOpen(cost);
                  }}
                >
                  Change<span className="sr-only"> {cost.name}</span>
                </Button>
                <ConfirmButton
                  label="Take out"
                  about={cost.name}
                  title="Take out this shared cost?"
                  detail={`${cost.name} leaves the report for this year.`}
                  submit="Take out cost"
                  action={() => removeSharedCost(cost.id)}
                  onDone={(saved) => {
                    onSaved(saved);
                    action.say(`${cost.name} taken out.`);
                  }}
                />
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Shared costs"
      actions={
        canManage && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a shared cost
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        What it costs to run the organisation, which no one project carries. Each is shared between
        the activities and shows there as support costs.
      </p>
      {report.unsharedMinor > 0 && (
        <Notice
          tone="warning"
          title={`${money(report.unsharedMinor, report.currency)} is shared with no activity`}
        >
          No activity has anything to share it by this year. Choose another way to share it, or
          leave it until the year has some work in it.
        </Notice>
      )}
      <DataTable
        caption="Costs shared between the activities"
        captionHidden
        columns={sharedColumns}
        rows={report.shared}
        rowKey={(cost) => cost.id}
        empty={<Nothing>No shared costs for this year yet.</Nothing>}
      />
      {open !== null && (
        <SharedDialog
          report={report}
          cost={open === 'new' ? null : open}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved);
            action.say('Shared costs saved.');
          }}
        />
      )}
    </Panel>
  );
}

function Report({ loaded }: { loaded: ActivityReport }) {
  const [report, setReport] = useState(loaded);
  const list = usePagedList();
  const action = useAction();
  const { currency, totals, unplaced } = report;
  const rows: Row[] = report.activities.map((activity) => ({
    key: activity.key ?? 'none',
    label: activity.label,
    detail: [
      activity.description,
      [
        activity.projects > 0 ? count(activity.projects, 'project') : null,
        activity.grants > 0 ? count(activity.grants, 'grant') : null,
      ]
        .filter(Boolean)
        .join(' and '),
    ]
      .filter((part) => part !== '')
      .join(' '),
    now: activity.now,
    before: activity.before,
  }));
  const grants = totals.now.institutionsMinor + totals.now.individualsMinor;
  const [largest] = report.activities.toSorted((a, b) => b.now.totalMinor - a.now.totalMinor);
  const change = totals.now.totalMinor - totals.before.totalMinor;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FormField id="report-year" label="Financial year" className="w-80 max-w-full">
          <Select
            value={report.year.startsOn}
            onChange={(event) => {
              list.change({ year: event.currentTarget.value });
            }}
          >
            {report.years.map((year) => (
              <option key={year.startsOn} value={year.startsOn}>
                {yearWords(year)}
              </option>
            ))}
          </Select>
        </FormField>
        <Button
          onClick={() => {
            saveText(
              `charitable-activities-${report.year.startsOn}-to-${report.year.endsOn}.csv`,
              reportCsv(report),
            );
          }}
        >
          Download as CSV
        </Button>
      </div>
      {action.said}
      <Stats
        label="The year in all"
        items={[
          {
            label: 'Spent on charitable activities',
            value: money(totals.now.totalMinor, currency),
            detail:
              change === 0
                ? 'The same as the year before'
                : `${money(Math.abs(change), currency)} ${change > 0 ? 'more' : 'less'} than the year before`,
          },
          { label: 'Own work', value: money(totals.now.directMinor, currency) },
          { label: 'Grants', value: money(grants, currency) },
          { label: 'Support costs', value: money(totals.now.supportMinor, currency) },
        ]}
      />
      {(unplaced.projects > 0 || unplaced.programmes > 0) && (
        <Notice
          tone="warning"
          title="Some of this year's money has no charitable activity"
          action={
            <span className="flex flex-wrap gap-4">
              {unplaced.projects > 0 && (
                <Link to={`${ACTIVITIES_PATH}?show=unreported`}>Place the projects</Link>
              )}
              {unplaced.programmes > 0 && <Link to={SETTINGS_PATH}>Place the programmes</Link>}
            </span>
          }
        >
          {[
            unplaced.projects > 0 ? count(unplaced.projects, 'project') : null,
            unplaced.programmes > 0 ? count(unplaced.programmes, 'grant programme') : null,
          ]
            .filter(Boolean)
            .join(' and ')}{' '}
          to place. The report shows them on a line of their own until then.
        </Notice>
      )}
      {largest !== undefined && totals.now.totalMinor > 0 && (
        <ChartPanel
          title="Own work beside grants"
          takeaway={`${largest.label} is the largest, at ${money(largest.now.totalMinor, currency)} of ${money(totals.now.totalMinor, currency)}.`}
          footnote="Support costs are in the table and left off this chart."
          numbers={
            <DataTable
              caption="Own work and grants for each activity"
              captionHidden
              columns={[
                {
                  key: 'activity',
                  header: 'Charitable activity',
                  rowHeader: true,
                  cell: (row: Row) => row.label,
                },
                {
                  key: 'own',
                  header: 'Own work',
                  align: 'end',
                  cell: (row: Row) => money(row.now.directMinor, currency),
                },
                {
                  key: 'grants',
                  header: 'Grants',
                  align: 'end',
                  cell: (row: Row) =>
                    money(row.now.institutionsMinor + row.now.individualsMinor, currency),
                },
              ]}
              rows={rows}
              rowKey={(row) => row.key}
            />
          }
        >
          <HorizontalBars
            series={[
              { name: 'Own work', fill: 'fill-accent' },
              { name: 'Grants', fill: 'fill-success' },
            ]}
            max={Math.max(
              1,
              ...rows.flatMap(({ now }) => [
                now.directMinor,
                now.institutionsMinor + now.individualsMinor,
              ]),
            )}
            rows={rows.map(({ key, label, now }) => {
              const given = now.institutionsMinor + now.individualsMinor;
              return {
                key,
                label,
                values: [
                  { value: now.directMinor, text: money(now.directMinor, currency) },
                  { value: given, text: money(given, currency) },
                ],
              };
            })}
          />
        </ChartPanel>
      )}
      <Panel title="What each activity cost">
        <DataTable
          caption={`What each charitable activity cost, ${yearWords(report.year)}`}
          captionHidden
          columns={columns(currency)}
          rows={
            rows.length === 0
              ? []
              : [
                  ...rows,
                  {
                    key: 'total',
                    label: 'Total',
                    detail: '',
                    now: totals.now,
                    before: totals.before,
                  },
                ]
          }
          rowKey={(row) => row.key}
          empty={<Nothing>Nothing was spent and no grants were made in this year.</Nothing>}
        />
        {report.leftOut.map((row) => (
          <p key={row.currency} className="text-body text-muted">
            Left out, because it is in {row.currency}: {money(row.directMinor, row.currency)} of own
            work and {money(row.grantsMinor, row.currency)} of grants. Add it at the rate your
            accounts use.
          </p>
        ))}
      </Panel>
      <SharedCosts report={report} action={action} onSaved={setReport} />
      <Panel title="Help given to grantees">
        <p className="text-body text-ink">
          {report.support.times === 0
            ? 'None recorded in this year.'
            : `Help was given ${count(report.support.times, 'time')} to ${count(report.support.grantees, 'grantee')}${
                report.support.minutes === 0
                  ? ''
                  : `, taking ${timeWords(report.support.minutes)} of staff time`
              }.`}{' '}
          <Link to={SUPPORT_PATH}>See the help given</Link>
        </p>
      </Panel>
      <Panel title="How the figures are made">
        <ul className="flex list-disc flex-col gap-2 pl-5 text-body text-ink">
          <li>
            Own work counts a cost on the day it was spent, and a contract's payment on the day it
            was paid. One that is due and not paid yet counts on the day it was due.
          </li>
          <li>
            A grant counts whole in the year it was awarded, at what it is worth now, split between
            organisations and people.
          </li>
          <li>
            Support costs are what projects spent under a support category, and each activity's part
            of the shared costs.
          </li>
          <li>
            These are the parts the charities SORP asks for when a charity reports by activity. They
            help whoever prepares your accounts, and your accounts package stays the book of record.
          </li>
        </ul>
      </Panel>
    </>
  );
}

/** What each charitable activity cost in a year: the charity's own work beside its grants. */
export default function ReportPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadReport, list.value('year'));
  return (
    <ActivitiesScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Activities', to: ACTIVITIES_PATH }, { label: TITLE }]}
        description="What each charitable activity cost in a financial year: work you did yourselves, the grants you made for the same purpose, and their share of the cost of running the organisation."
      >
        <ActivitySections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading the report" retry={retry}>
        {(report) => <Report key={report.year.startsOn} loaded={report} />}
      </WhenLoaded>
    </ActivitiesScreen>
  );
}
