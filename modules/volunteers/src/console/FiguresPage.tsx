// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Twelve months of volunteering: time given, people starting and leaving,
// places filled and who stays. Counts and sums only; nothing here is about
// one person, and nobody is ranked.

import {
  Button,
  ChartPanel,
  DataTable,
  HorizontalBars,
  Meter,
  MonthColumns,
  PageHeader,
  Panel,
  Stats,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { formatDay, wholeHours } from '../contracts/index.ts';
import type { Figures, RoleSummary } from '../contracts/index.ts';
import { anId, FilterSelect, useFilters } from './filters.tsx';
import { loadFigures, loadRoles } from './loaders.ts';
import { Gate } from './Page.tsx';
import { SectionNav } from './SectionNav.tsx';
import { count, counted, longMonth, shortMonth } from './words.ts';

const known = { to: (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value), role: anId };

/** The month some months after another, both `YYYY-MM`. */
export function monthsAfter(month: string, by: number): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

const percent = (part: number, whole: number) =>
  whole === 0 ? 'No one yet' : `${String(Math.round((part / whole) * 100))}%`;

const sum = (figures: Figures, of: (month: Figures['months'][number]) => number) =>
  figures.months.reduce((total, month) => total + of(month), 0);

function Charts({ figures }: { figures: Figures }) {
  const { months, retention, medianStayMonths, roles, leavingReasons } = figures;
  const minutes = sum(figures, (month) => month.minutes);
  const places = sum(figures, (month) => month.shiftPlaces);
  const filled = sum(figures, (month) => month.shiftPlacesFilled);
  const started = sum(figures, (month) => month.started);
  const left = sum(figures, (month) => month.left);
  const last = months.at(-1);
  const busiest = months.toSorted((a, b) => b.minutes - a.minutes)[0];
  const longest = Math.max(1, ...roles.map((role) => role.minutes));
  const mostReasons = Math.max(1, ...leavingReasons.map(({ people }) => people));
  return (
    <div className="flex flex-col gap-stack">
      <Stats
        label={`Between ${formatDay(figures.from)} and ${formatDay(figures.to)}`}
        items={[
          { label: 'Time given', value: wholeHours(minutes), detail: 'Confirmed' },
          {
            label: 'In a role at the end',
            value: count(last?.active ?? 0),
            detail: 'Counting anyone taking a break',
          },
          { label: 'Started', value: count(started) },
          { label: 'Left', value: count(left) },
          {
            label: 'Shift places filled',
            value: places === 0 ? 'No shifts' : percent(filled, places),
            detail: places === 0 ? undefined : `${count(places - filled)} went unfilled`,
          },
          {
            label: 'Still here a year on',
            value: percent(retention.still, retention.then),
            detail:
              retention.then === 0
                ? 'No one was active a year before'
                : `${count(retention.still)} of ${count(retention.then)}`,
          },
        ]}
      />
      <ChartPanel
        title="Time given each month"
        takeaway={
          busiest === undefined || busiest.minutes === 0
            ? 'No confirmed hours in these twelve months.'
            : `${longMonth(busiest.month)} was the busiest month, with ${wholeHours(busiest.minutes)}.`
        }
        numbers={
          <DataTable
            caption="Time given each month"
            captionHidden
            columns={[
              {
                key: 'month',
                header: 'Month',
                rowHeader: true,
                cell: (row) => longMonth(row.month),
              },
              {
                key: 'time',
                header: 'Time given',
                align: 'end',
                cell: (row) => wholeHours(row.minutes),
              },
              {
                key: 'people',
                header: 'People who gave it',
                align: 'end',
                cell: (row) => count(row.gaveTime),
              },
            ]}
            rows={months}
            rowKey={(row) => row.month}
          />
        }
      >
        <MonthColumns
          title="Confirmed time each month"
          series={[{ key: 'minutes', label: 'Confirmed time', tone: 'success' }]}
          columns={months.map((month) => ({
            month: month.month,
            values: { minutes: month.minutes },
          }))}
          format={wholeHours}
          formatMonth={shortMonth}
          nameMonth={longMonth}
        />
      </ChartPanel>
      <ChartPanel
        title="People starting and leaving"
        takeaway={`${counted(started, 'person', 'people')} started and ${counted(left, 'person', 'people')} left. ${counted(
          sum(figures, (month) => month.applied),
          'application',
          'applications',
        )} came in.`}
        numbers={
          <DataTable
            caption="People each month"
            captionHidden
            columns={[
              {
                key: 'month',
                header: 'Month',
                rowHeader: true,
                cell: (row) => longMonth(row.month),
              },
              {
                key: 'applied',
                header: 'Applied',
                align: 'end',
                cell: (row) => count(row.applied),
              },
              {
                key: 'started',
                header: 'Started',
                align: 'end',
                cell: (row) => count(row.started),
              },
              { key: 'left', header: 'Left', align: 'end', cell: (row) => count(row.left) },
              {
                key: 'active',
                header: 'Active at the end',
                align: 'end',
                cell: (row) => count(row.active),
              },
            ]}
            rows={months}
            rowKey={(row) => row.month}
          />
        }
      >
        <MonthColumns
          title="People starting and leaving each month"
          series={[
            { key: 'started', label: 'Started', tone: 'success' },
            { key: 'left', label: 'Left', tone: 'muted' },
          ]}
          columns={months.map((month) => ({
            month: month.month,
            values: { started: month.started, left: month.left },
          }))}
          format={count}
          formatMonth={shortMonth}
          nameMonth={longMonth}
        />
      </ChartPanel>
      <ChartPanel
        title="Places on shifts"
        takeaway={
          places === 0
            ? 'No shifts were planned in these twelve months.'
            : `${count(filled)} of ${count(places)} places were filled.`
        }
        numbers={
          <DataTable
            caption="Places on shifts each month"
            captionHidden
            columns={[
              {
                key: 'month',
                header: 'Month',
                rowHeader: true,
                cell: (row) => longMonth(row.month),
              },
              {
                key: 'filled',
                header: 'Filled',
                align: 'end',
                cell: (row) => count(row.shiftPlacesFilled),
              },
              {
                key: 'unfilled',
                header: 'Unfilled',
                align: 'end',
                cell: (row) => count(row.shiftPlaces - row.shiftPlacesFilled),
              },
            ]}
            rows={months}
            rowKey={(row) => row.month}
          />
        }
      >
        <MonthColumns
          title="Places filled and unfilled each month"
          series={[
            { key: 'filled', label: 'Filled', tone: 'success' },
            { key: 'unfilled', label: 'Unfilled', tone: 'warning' },
          ]}
          columns={months.map((month) => ({
            month: month.month,
            values: {
              filled: month.shiftPlacesFilled,
              unfilled: month.shiftPlaces - month.shiftPlacesFilled,
            },
          }))}
          format={count}
          formatMonth={shortMonth}
          nameMonth={longMonth}
        />
      </ChartPanel>
      <div className="grid gap-stack lg:grid-cols-2">
        <Panel title="Who stays">
          <div className="flex flex-col gap-4">
            <Meter
              label="In a role a year before, and still in one"
              value={retention.still}
              max={Math.max(retention.then, 1)}
              valueText={`${count(retention.still)} of ${count(retention.then)}`}
              tone="success"
            />
            <p className="text-body text-ink">
              {medianStayMonths === null
                ? 'No one left in these twelve months.'
                : `Half of those who left had stayed ${counted(medianStayMonths, 'month', 'months')} or longer.`}
            </p>
          </div>
        </Panel>
        <Panel title="Why people left">
          {leavingReasons.length === 0 ? (
            <p className="text-body text-muted">No one left in these twelve months.</p>
          ) : (
            <HorizontalBars
              series={[{ name: 'People', fill: 'fill-accent' }]}
              max={mostReasons}
              rows={leavingReasons.map(({ reason, people }) => ({
                key: reason ?? 'none',
                label: reason ?? 'Not said',
                values: [{ value: people, text: count(people) }],
              }))}
            />
          )}
        </Panel>
      </div>
      {roles.length > 0 && (
        <Panel title="Time given in each role">
          <HorizontalBars
            series={[{ name: 'Time given', fill: 'fill-accent' }]}
            max={longest}
            noteHeading="In the role at the end"
            rows={roles.map((role) => ({
              key: role.id,
              label: role.title,
              note: counted(role.active, 'person', 'people'),
              values: [{ value: role.minutes, text: wholeHours(role.minutes) }],
            }))}
          />
        </Panel>
      )}
    </div>
  );
}

function Body({ roles }: { roles: readonly RoleSummary[] }) {
  const [filters, change] = useFilters(known);
  const { state, retry } = useLoad(loadFigures, JSON.stringify(filters));
  const end = state.status === 'ready' ? (state.value.months.at(-1)?.month ?? null) : null;
  return (
    <div className="flex flex-col gap-stack">
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          label="Role"
          all="Every role"
          value={filters.role}
          options={roles.map(({ id, title }) => ({ value: id, label: title }))}
          onChange={(role) => {
            change({ role });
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
  const { state, retry } = useLoad(loadRoles);
  return (
    <WhenLoaded state={state} label="Loading the figures" retry={retry}>
      {({ roles }) => <Body roles={roles} />}
    </WhenLoaded>
  );
}

export default function FiguresPage() {
  return (
    <Gate permission="volunteers.records.read" title="Figures">
      <PageHeader
        title="Figures"
        description="Time given, who starts, who stays and which shifts go short, over twelve months."
      >
        <SectionNav />
      </PageHeader>
      <Loaded />
    </Gate>
  );
}
