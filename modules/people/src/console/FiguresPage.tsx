// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A year of recruiting: how many applied, how far they got, how long jobs
// took to fill and why people were turned down. Counts only; nothing here is
// about one person. Equality answers are counted in Reporting, never here.

import {
  Button,
  ChartPanel,
  DataTable,
  Funnel,
  HorizontalBars,
  Link,
  MonthColumns,
  PageHeader,
  Panel,
  Stats,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  anId,
  count,
  counted,
  FilterSelect,
  longMonth,
  monthsAfter,
  None,
  percent,
  shortMonth,
  useFilters,
} from '@pixel-scientists/ui/tool';

import { formatDay, formatInstantDay } from '../contracts/index.ts';
import type { Figures, VacancySummary } from '../contracts/index.ts';
import { loadFigures, loadVacancyOptions } from './loaders.ts';
import { Gate } from './Page.tsx';
import { vacancyPath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';

const known = { to: (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value), vacancy: anId };

/** What reaching each part of it is called, in the past tense. */
const reachedWords = {
  sift: 'Applied',
  interview: 'Reached interview',
  offer: 'Were offered the job',
  hired: 'Were hired',
} as const;

const sum = (figures: Figures, of: (month: Figures['months'][number]) => number) =>
  figures.months.reduce((total, month) => total + of(month), 0);

function Charts({ figures }: { figures: Figures }) {
  const timeZone = useTenantTimeZone();
  const { months, reached, heard, reasons, vacancies } = figures;
  const applied = sum(figures, (month) => month.applied);
  const hired = sum(figures, (month) => month.hired);
  const busiest = months.toSorted((a, b) => b.applied - a.applied)[0];
  const got = new Map(reached.map(({ kind, candidates }) => [kind, candidates]));
  const steps = (['sift', 'interview', 'offer', 'hired'] as const).map((kind) => ({
    key: kind,
    label: reachedWords[kind],
    count: got.get(kind) ?? 0,
  }));
  return (
    <div className="flex flex-col gap-stack">
      <Stats
        label={`Between ${formatDay(figures.from)} and ${formatDay(figures.to)}`}
        items={[
          { label: 'Applied', value: count(applied) },
          { label: 'Jobs advertised', value: count(sum(figures, (month) => month.opened)) },
          { label: 'Hired', value: count(hired) },
          {
            label: 'Days to fill a job',
            value:
              figures.medianDaysToFill === null ? 'None filled' : count(figures.medianDaysToFill),
            detail:
              figures.filled === 0
                ? undefined
                : `Half of ${counted(figures.filled, 'job', 'jobs')} took this long or less`,
          },
          {
            label: 'Offers accepted',
            value: percent(figures.offersAccepted, figures.offersAnswered, 'None answered'),
            detail:
              figures.offersAnswered === 0
                ? undefined
                : `${count(figures.offersAccepted)} of ${count(figures.offersAnswered)}`,
          },
        ]}
      />
      <ChartPanel
        title="People applying each month"
        takeaway={
          busiest === undefined || busiest.applied === 0
            ? 'Nobody applied in these twelve months.'
            : `${longMonth(busiest.month)} was the busiest month, with ${counted(busiest.applied, 'application', 'applications')}.`
        }
        numbers={
          <DataTable
            caption="Recruitment each month"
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
                key: 'opened',
                header: 'Jobs advertised',
                align: 'end',
                cell: (row) => count(row.opened),
              },
              { key: 'hired', header: 'Hired', align: 'end', cell: (row) => count(row.hired) },
              {
                key: 'declined',
                header: 'Offers declined',
                align: 'end',
                cell: (row) => count(row.declined),
              },
            ]}
            rows={months}
            rowKey={(row) => row.month}
          />
        }
      >
        <MonthColumns
          title="Applications each month"
          series={[{ key: 'applied', label: 'Applied', tone: 'success' }]}
          columns={months.map((month) => ({
            month: month.month,
            values: { applied: month.applied },
          }))}
          format={count}
          formatMonth={shortMonth}
          nameMonth={longMonth}
        />
      </ChartPanel>
      {applied > 0 && (
        <Panel title="How far people got">
          <div className="flex flex-col gap-3">
            <p className="max-w-prose text-body text-muted">
              Of everyone who applied in these twelve months. Some may still be going.
            </p>
            <Funnel steps={steps} />
          </div>
        </Panel>
      )}
      <div className="grid gap-stack lg:grid-cols-2">
        <Panel title="Where people heard of the job">
          {heard.length === 0 ? (
            <p className="text-body text-muted">Nobody applied in these twelve months.</p>
          ) : (
            <HorizontalBars
              series={[{ name: 'Applied', fill: 'fill-accent' }]}
              max={Math.max(1, ...heard.map((row) => row.applied))}
              noteHeading="Hired"
              rows={heard.map((row) => ({
                key: row.source ?? 'none',
                label: row.source ?? 'Not said',
                note: count(row.hired),
                values: [{ value: row.applied, text: count(row.applied) }],
              }))}
            />
          )}
        </Panel>
        <Panel title="Why people were not taken further">
          {reasons.length === 0 ? (
            <p className="text-body text-muted">No reasons recorded in these twelve months.</p>
          ) : (
            <HorizontalBars
              series={[{ name: 'Candidates', fill: 'fill-accent' }]}
              max={Math.max(1, ...reasons.map((row) => row.candidates))}
              rows={reasons.map((row) => ({
                key: row.reason,
                label: row.reason,
                values: [{ value: row.candidates, text: count(row.candidates) }],
              }))}
            />
          )}
        </Panel>
      </div>
      {vacancies.length > 0 && (
        <Panel title="Each job">
          <DataTable
            caption="Jobs advertised in these twelve months"
            captionHidden
            columns={[
              {
                key: 'title',
                header: 'Job',
                rowHeader: true,
                cell: (row) => (
                  <span className="block max-w-80 min-w-32 wrap-anywhere whitespace-normal">
                    <Link to={vacancyPath(row.id)}>{row.title}</Link>
                  </span>
                ),
              },
              {
                key: 'opened',
                header: 'Advertised',
                cell: (row) =>
                  row.openedAt === null ? (
                    <None words="Not advertised" />
                  ) : (
                    formatInstantDay(row.openedAt, timeZone)
                  ),
              },
              {
                key: 'applied',
                header: 'Applied',
                align: 'end',
                cell: (row) => count(row.applied),
              },
              {
                key: 'interviewed',
                header: 'Interviewed',
                align: 'end',
                cell: (row) => count(row.interviewed),
              },
              { key: 'hired', header: 'Hired', align: 'end', cell: (row) => count(row.hired) },
              {
                key: 'days',
                header: 'Days to fill',
                align: 'end',
                cell: (row) =>
                  row.daysToFill === null ? <None words="Not filled" /> : count(row.daysToFill),
              },
            ]}
            rows={vacancies}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
    </div>
  );
}

function Body({ vacancies }: { vacancies: readonly VacancySummary[] }) {
  const [filters, change] = useFilters(known);
  const { state, retry } = useLoad(loadFigures, JSON.stringify(filters));
  const end = state.status === 'ready' ? (state.value.months.at(-1)?.month ?? null) : null;
  return (
    <div className="flex flex-col gap-stack">
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          label="Job"
          all="Every job"
          value={filters.vacancy}
          options={vacancies.map(({ id, title }) => ({ value: id, label: title }))}
          onChange={(vacancy) => {
            change({ vacancy });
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
  const { state, retry } = useLoad(loadVacancyOptions);
  return (
    <WhenLoaded state={state} label="Loading the figures" retry={retry}>
      {({ items }) => <Body vacancies={items} />}
    </WhenLoaded>
  );
}

export default function FiguresPage() {
  return (
    <Gate permission="people.vacancies.read" title="Figures">
      <PageHeader
        title="Figures"
        description="Who applied, how far they got and how long jobs took to fill, over twelve months."
      >
        <SectionNav />
      </PageHeader>
      <Loaded />
    </Gate>
  );
}
