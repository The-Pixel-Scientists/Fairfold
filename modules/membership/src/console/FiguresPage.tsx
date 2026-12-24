// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Membership over twelve months: how many belong, who came and went, who
// renewed, and what was asked for and paid. Counts only, about nobody.

import {
  Button,
  ChartPanel,
  DataTable,
  HorizontalBars,
  MonthColumns,
  PageHeader,
  Panel,
  Stats,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  anId,
  count,
  counted,
  FilterSelect,
  longMonth,
  money,
  monthsAfter,
  named,
  percent,
  shortMonth,
  useFilters,
} from '@pixel-scientists/ui/tool';

import { formatDay } from '../contracts/index.ts';
import type { Figures, MemberChoices } from '../contracts/index.ts';
import { loadChoices, loadFigures } from './loaders.ts';
import { Gate } from './Page.tsx';
import { SectionNav } from './SectionNav.tsx';

const known = { to: (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value), grade: anId };

const sum = (figures: Figures, of: (month: Figures['months'][number]) => number) =>
  figures.months.reduce((total, month) => total + of(month), 0);

/** "12 more than a year before", for a count that went from one to the other. */
function change(from: number, to: number): string {
  if (from === to) return 'The same as twelve months before';
  return `${count(Math.abs(to - from))} ${to > from ? 'more' : 'fewer'} than twelve months before`;
}

function Charts({ figures }: { figures: Figures }) {
  const { months, currency, grades, reasons, events, development } = figures;
  const amount = (minor: number) => money(minor, currency);
  const joined = sum(figures, (month) => month.joined);
  const gone = sum(figures, (month) => month.left + month.lapsed);
  const asked = sum(figures, (month) => month.askedMinor);
  const paid = sum(figures, (month) => month.paidMinor);
  const now = grades.reduce((total, grade) => total + grade.now, 0);
  const yearAgo = grades.reduce((total, grade) => total + grade.yearAgo, 0);
  const numbers = (
    <DataTable
      caption="Membership each month"
      captionHidden
      columns={[
        { key: 'month', header: 'Month', rowHeader: true, cell: (row) => longMonth(row.month) },
        {
          key: 'members',
          header: 'Members at the end',
          align: 'end',
          cell: (row) => count(row.members),
        },
        { key: 'joined', header: 'Joined', align: 'end', cell: (row) => count(row.joined) },
        { key: 'left', header: 'Left', align: 'end', cell: (row) => count(row.left) },
        { key: 'lapsed', header: 'Lapsed', align: 'end', cell: (row) => count(row.lapsed) },
      ]}
      rows={months}
      rowKey={(row) => row.month}
    />
  );
  return (
    <div className="flex flex-col gap-stack">
      <Stats
        label={`Between ${formatDay(figures.from)} and ${formatDay(figures.to)}`}
        items={[
          { label: 'Members', value: count(now), detail: change(yearAgo, now) },
          { label: 'Joined', value: count(joined) },
          { label: 'Left or lapsed', value: count(gone) },
          {
            label: 'Renewed',
            value: percent(figures.renewed, figures.ended, 'None due'),
            detail:
              figures.ended === 0
                ? undefined
                : `${count(figures.renewed)} of ${counted(figures.ended, 'term', 'terms')} that ended`,
          },
          { label: 'Paid', value: amount(paid), detail: `${amount(asked)} asked for` },
        ]}
      />
      <ChartPanel
        title="Members at the end of each month"
        takeaway={`${
          now === yearAgo
            ? `There are ${count(now)}, as there were twelve months before.`
            : `There ${now === 1 ? 'is' : 'are'} ${count(now)}, ${change(yearAgo, now).toLowerCase()}.`
        } Someone whose term has run out is not counted until they renew.`}
        numbers={numbers}
      >
        <MonthColumns
          title="Members at the end of each month"
          series={[{ key: 'members', label: 'Members', tone: 'info' }]}
          columns={months.map(({ month, members }) => ({ month, values: { members } }))}
          format={count}
          formatMonth={shortMonth}
          nameMonth={longMonth}
        />
      </ChartPanel>
      <ChartPanel
        title="Joining and going"
        takeaway={`${count(joined)} joined, and ${count(gone)} left or lapsed.`}
        numbers={numbers}
      >
        <MonthColumns
          title="Members who joined, and who left or lapsed, each month"
          series={[
            { key: 'joined', label: 'Joined', tone: 'success' },
            { key: 'gone', label: 'Left or lapsed', tone: 'warning' },
          ]}
          columns={months.map((month) => ({
            month: month.month,
            values: { joined: month.joined, gone: month.left + month.lapsed },
          }))}
          format={count}
          formatMonth={shortMonth}
          nameMonth={longMonth}
        />
      </ChartPanel>
      <ChartPanel
        title="Asked for and paid"
        takeaway={`${amount(paid)} was paid. ${amount(figures.owedMinor)} is owed today, and ${amount(figures.writtenOffMinor)} was written off.`}
        numbers={
          <DataTable
            caption="Money each month"
            captionHidden
            columns={[
              {
                key: 'month',
                header: 'Month',
                rowHeader: true,
                cell: (row) => longMonth(row.month),
              },
              {
                key: 'asked',
                header: 'Asked for',
                align: 'end',
                cell: (row) => amount(row.askedMinor),
              },
              { key: 'paid', header: 'Paid', align: 'end', cell: (row) => amount(row.paidMinor) },
            ]}
            rows={months}
            rowKey={(row) => row.month}
          />
        }
      >
        <MonthColumns
          title="Money paid each month"
          series={[{ key: 'paid', label: 'Paid', tone: 'success' }]}
          columns={months.map(({ month, paidMinor }) => ({
            month,
            values: { paid: Math.max(0, paidMinor) },
          }))}
          format={amount}
          formatMonth={shortMonth}
          nameMonth={longMonth}
        />
      </ChartPanel>
      <div className="grid gap-stack lg:grid-cols-2">
        <Panel title="Members in each grade">
          {grades.length === 0 ? (
            <p className="text-body text-muted">Nobody is a member yet.</p>
          ) : (
            <HorizontalBars
              series={[{ name: 'Members now', fill: 'fill-accent' }]}
              max={Math.max(1, ...grades.map((row) => row.now))}
              noteHeading="A year before"
              rows={grades.map((row) => ({
                key: row.grade,
                label: row.grade,
                note: count(row.yearAgo),
                values: [{ value: row.now, text: count(row.now) }],
              }))}
            />
          )}
        </Panel>
        <Panel title="Why members left">
          {reasons.length === 0 ? (
            <p className="text-body text-muted">No reasons recorded in these twelve months.</p>
          ) : (
            <HorizontalBars
              series={[{ name: 'Members', fill: 'fill-accent' }]}
              max={Math.max(1, ...reasons.map((row) => row.members))}
              rows={reasons.map((row) => ({
                key: row.reason,
                label: row.reason,
                values: [{ value: row.members, text: count(row.members) }],
              }))}
            />
          )}
        </Panel>
      </div>
      <Stats
        label="What members did"
        items={[
          { label: 'Events held', value: count(events.held) },
          { label: 'Places taken by members', value: count(events.places) },
          {
            label: 'Came',
            value: percent(events.came, events.places, 'No places'),
            detail:
              events.places === 0 ? undefined : `${count(events.came)} of ${count(events.places)}`,
          },
          {
            label: 'Reached their development target',
            value: percent(development.met, development.withTarget, 'No targets'),
            detail:
              development.withTarget === 0
                ? undefined
                : `${count(development.met)} of ${count(development.withTarget)}, this year so far`,
          },
        ]}
      />
    </div>
  );
}

function Body({ choices }: { choices: MemberChoices }) {
  const [filters, change] = useFilters(known);
  const { state, retry } = useLoad(loadFigures, JSON.stringify(filters));
  const end = state.status === 'ready' ? (state.value.months.at(-1)?.month ?? null) : null;
  return (
    <div className="flex flex-col gap-stack">
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          label="Grade"
          all="Every grade"
          value={filters.grade}
          options={named(choices.grades)}
          onChange={(grade) => {
            change({ grade });
          }}
        />
        <Button
          aria-disabled={end === null || undefined}
          onClick={() => {
            if (end !== null) change({ to: monthsAfter(end, -12) });
          }}
        >
          The year before
        </Button>
        {filters.to !== undefined && (
          <Button
            onClick={() => {
              change({ to: '' });
            }}
          >
            The last twelve months
          </Button>
        )}
      </div>
      <WhenLoaded state={state} label="Loading the figures" retry={retry}>
        {(figures) => <Charts figures={figures} />}
      </WhenLoaded>
    </div>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the figures" retry={retry}>
      {(choices) => <Body choices={choices} />}
    </WhenLoaded>
  );
}

export default function FiguresPage() {
  return (
    <Gate permission="membership.records.read" title="Figures">
      <PageHeader
        title="Figures"
        description="Who joined, stayed and went over twelve months, and what they paid."
      >
        <SectionNav />
      </PageHeader>
      <Loaded />
    </Gate>
  );
}
