// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChartPanel,
  DailyColumns,
  DataTable,
  EmptyState,
  Funnel,
  HorizontalBars,
  Link,
  PageHeader,
  Stats,
  buttonClassName,
  kept,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, FunnelStep } from '@pixel-scientists/ui';
import { LANGUAGE, dateFormatOf, formatNumber } from '@pixel-scientists/domain/platform';

import type { RoundDashboard } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { programmePath, PROGRAMMES_PATH, roundPath } from '../programme/paths.ts';
import { useParam } from '../programme/Page.tsx';
import { submissionsPath } from '../submissions/paths.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import {
  dayIn,
  funnelOf,
  lastDaysShare,
  loadRoundDashboard,
  narrowestStep,
  percent,
  ONE_PLACE,
} from './dashboards.ts';
import { programmeDashboardPath } from './paths.ts';
import { pounds } from './drafts.ts';

const LAST_DAYS = 3;
const TOP_COUNTRIES = 10;

const shortDay = (day: string) =>
  dateFormatOf({
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00Z`));

interface StepRow {
  step: FunnelStep;
  kept: number | null;
  fellAway: number;
}

const stepColumns: readonly Column<StepRow>[] = [
  { key: 'step', header: 'Step', rowHeader: true, cell: (row) => row.step.label },
  { key: 'count', header: 'Applications', align: 'end', cell: (row) => row.step.count },
  {
    key: 'kept',
    header: 'Kept from the step before',
    align: 'end',
    cell: (row) => (row.kept === null ? '–' : `${String(Math.round(row.kept * 100))}%`),
  },
  {
    key: 'fell',
    header: 'Fell away',
    align: 'end',
    cell: (row) => (row.kept === null ? '–' : row.fellAway),
  },
];

interface DayRow {
  day: string;
  sent: number;
  total: number;
}

const dayColumns: readonly Column<DayRow>[] = [
  { key: 'date', header: 'Date', rowHeader: true, cell: (row) => formatDate(row.day) },
  { key: 'sent', header: 'Sent', align: 'end', cell: (row) => row.sent },
  { key: 'total', header: 'Total so far', align: 'end', cell: (row) => row.total },
];

const regionNames = new Intl.DisplayNames(LANGUAGE, { type: 'region' });
const countryName = (code: string) => regionNames.of(code) ?? code;

type CountryRow = RoundDashboard['countries'][number];

const countryColumns: readonly Column<CountryRow>[] = [
  { key: 'country', header: 'Country', rowHeader: true, cell: (row) => countryName(row.code) },
  { key: 'applications', header: 'Applications', align: 'end', cell: (row) => row.applications },
];

/** "1 grant", "3 grants". */
const counted = (count: number, one: string, other: string) =>
  `${String(count)} ${count === 1 ? one : other}`;
const grantCount = (count: number) => counted(count, 'grant', 'grants');

function Figures({ dashboard }: { dashboard: RoundDashboard }) {
  const { figures, round } = dashboard;
  const budget = round.budgetMinor;
  return (
    <Stats
      label="Round summary"
      items={[
        {
          label: 'Sent',
          value: figures.submitted,
          detail: `of ${String(figures.started)} started${figures.withdrawn > 0 ? `, ${String(figures.withdrawn)} withdrawn` : ''}`,
        },
        {
          label: 'Eligible',
          value: figures.eligible,
          detail: `${percent(figures.eligible, figures.submitted)} of those sent`,
        },
        {
          label: 'Asked for',
          value: pounds(figures.askedMinor, dashboard.currency),
          detail:
            budget > 0 && figures.askedMinor > 0
              ? `${formatNumber(figures.askedMinor / budget, ONE_PLACE)} times the ${pounds(budget, dashboard.currency)} budget, from ${counted(figures.asking, 'budget', 'budgets')}`
              : `${counted(figures.asking, 'application', 'applications')} gave a budget`,
        },
        {
          label: 'Awarded',
          value: pounds(figures.awardedMinor, dashboard.currency),
          detail:
            budget > 0
              ? `${percent(figures.awardedMinor, budget)} of the budget, ${grantCount(figures.awarded)}`
              : grantCount(figures.awarded),
        },
        {
          label: 'Decided',
          value: figures.decided,
          detail: `${String(Math.max(0, figures.submitted - figures.withdrawn - figures.decided))} still to decide`,
        },
      ]}
    />
  );
}

function FunnelPanel({ dashboard }: { dashboard: RoundDashboard }) {
  const steps = funnelOf(dashboard);
  const rows: StepRow[] = steps.map((step, index) => ({
    step,
    kept: kept(steps, index),
    fellAway: (steps[index - 1]?.count ?? step.count) - step.count,
  }));
  return (
    <ChartPanel
      className="xl:col-span-2"
      title="Where applications go"
      takeaway={narrowestStep(steps)}
      summary={`Funnel from ${String(dashboard.figures.started)} started to ${String(dashboard.figures.awarded)} awarded. ${steps
        .slice(1)
        .map((step) => `${step.label} ${String(step.count)}`)
        .join(', ')}.`}
      numbers={
        <DataTable
          caption="Applications at each step"
          captionHidden
          columns={stepColumns}
          rows={rows}
          rowKey={(row) => row.step.key}
        />
      }
    >
      <Funnel steps={steps} />
    </ChartPanel>
  );
}

function DaysPanel({ dashboard }: { dashboard: RoundDashboard }) {
  const { days, round } = dashboard;
  const closing = dayIn(new Date(round.closesAt), round.timezone);
  const { from, end, total, inLast } = lastDaysShare(days, closing, LAST_DAYS);
  const values = days.map((day) => day.sent);
  const peak = Math.max(0, ...values);
  const rows: DayRow[] = days.map((day, index) => ({
    day: day.day,
    sent: day.sent,
    total: days.slice(0, index + 1).reduce((sum, each) => sum + each.sent, 0),
  }));
  const middle = [0.25, 0.5, 0.75]
    .map((share) => Math.round(end * share))
    .filter((index) => index > 0 && index < end);
  return (
    <ChartPanel
      className="xl:col-span-3"
      title="Applications sent each day"
      takeaway={
        total === 0
          ? 'Nothing has been sent yet.'
          : `${percent(inLast, total)} arrived in the last ${String(LAST_DAYS)} days before closing.`
      }
      summary={`Columns for each day from ${formatDate(days[0]?.day ?? closing)} to ${formatDate(days.at(-1)?.day ?? closing)}. ${String(inLast)} of ${String(total)} arrived in the last ${String(LAST_DAYS)} days before the round closed on ${formatDate(closing)}.`}
      numbers={
        <DataTable
          caption="Applications sent on each day of the round"
          captionHidden
          columns={dayColumns}
          rows={rows}
          rowKey={(row) => row.day}
        />
      }
    >
      <DailyColumns
        values={values}
        max={Math.max(5, Math.ceil(peak / 5) * 5)}
        unit="sent a day"
        emphasisFrom={from}
        bracket={`${String(inLast)} of ${String(total)} in the last ${String(LAST_DAYS)} days`}
        ticks={[
          { index: 0, label: shortDay(days[0]?.day ?? closing), anchor: 'start' },
          ...middle.map((index) => ({
            index,
            label: shortDay(days[index]?.day ?? closing),
            optional: true,
          })),
          {
            index: end,
            label: `Closed ${shortDay(closing)}`,
            anchor: 'end' as const,
            strong: true,
          },
        ]}
      />
    </ChartPanel>
  );
}

function CountriesPanel({ dashboard }: { dashboard: RoundDashboard }) {
  const shown = dashboard.countries.slice(0, TOP_COUNTRIES);
  if (shown.length === 0) return null;
  const top = shown[0];
  const rest = dashboard.countries.length - shown.length;
  return (
    <ChartPanel
      title="Where the work is"
      takeaway={
        top === undefined
          ? ''
          : `${countryName(top.code)} is named on the most applications (${String(top.applications)} of ${String(dashboard.figures.submitted)}).`
      }
      summary={`Bars for the ${String(shown.length)} countries named on the most applications. ${shown
        .map((row) => `${countryName(row.code)} ${String(row.applications)}`)
        .join(', ')}.`}
      footnote={
        rest > 0
          ? `${String(rest)} more countries are named; "Show the numbers" lists them all.`
          : 'An application can name more than one country.'
      }
      numbers={
        <DataTable
          caption="Applications naming each country"
          captionHidden
          columns={countryColumns}
          rows={dashboard.countries}
          rowKey={(row) => row.code}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Applications', fill: 'fill-accent' }]}
        max={top?.applications ?? 1}
        rows={shown.map((row) => ({
          key: row.code,
          label: <span className="font-medium">{countryName(row.code)}</span>,
          values: [{ value: row.applications, text: String(row.applications) }],
        }))}
      />
    </ChartPanel>
  );
}

function DashboardView({ dashboard }: { dashboard: RoundDashboard }) {
  if (dashboard.figures.started === 0) {
    return (
      <EmptyState title="No applications yet" headingLevel="h2">
        <p>
          Figures appear once applicants start. The round opens on{' '}
          {formatDate(dayIn(new Date(dashboard.round.opensAt), dashboard.round.timezone))}.
        </p>
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-8">
      <Figures dashboard={dashboard} />
      <div className="grid gap-6 xl:grid-cols-5">
        <FunnelPanel dashboard={dashboard} />
        <DaysPanel dashboard={dashboard} />
      </div>
      <CountriesPanel dashboard={dashboard} />
      <p className="text-sm text-muted">
        Equality monitoring figures are in Insight, where small numbers are withheld so no one can
        be picked out.
      </p>
    </div>
  );
}

function RoundDashboardDetail({ roundId }: { roundId: string }) {
  const { state, retry } = useLoad(loadRoundDashboard, roundId);
  const loaded = state.status === 'ready' ? state.value : null;
  return (
    <>
      <PageHeader
        breadcrumbs={
          loaded
            ? [
                { label: 'Programmes', to: PROGRAMMES_PATH },
                {
                  label: loaded.round.programme.title,
                  to: programmePath(loaded.round.programme.id),
                },
                { label: loaded.round.title, to: roundPath(roundId) },
                { label: 'Dashboard' },
              ]
            : undefined
        }
        title={loaded === null ? 'Round dashboard' : `${loaded.round.title}: dashboard`}
        description="How the round is going, from first starts to awards, on today's records."
        actions={
          loaded && (
            <>
              <Link
                to={programmeDashboardPath(loaded.round.programme.id)}
                className={buttonClassName('secondary')}
              >
                Compare rounds
              </Link>
              <Link
                to={submissionsPath(`?roundId=${roundId}`)}
                className={buttonClassName('secondary')}
              >
                Open the submissions
              </Link>
            </>
          )
        }
      />
      <WhenLoaded state={state} label="Loading the round's figures" retry={retry}>
        {(dashboard) => <DashboardView dashboard={dashboard} />}
      </WhenLoaded>
    </>
  );
}

/** A round in figures and charts: the funnel, applications by day and where the work is. */
export default function RoundDashboardPage() {
  const roundId = useParam('roundId');
  return (
    <ReadPage title="Round dashboard">
      <RoundDashboardDetail roundId={roundId} />
    </ReadPage>
  );
}
