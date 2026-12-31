// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A framework's results across the portfolio (#190): headline figures and
// the next thing to look at, then each outcome with its indicators beside
// their targets, for every programme or one. Choosing an indicator shows it
// over time, by programme and by the grants behind it.

import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  PageHeader,
  Panel,
  RunningTotalChart,
  Select,
  Stats,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Framework, FrameworkRollup, IndicatorRollup } from '../contracts/index.ts';
import { saveText } from './download.ts';
import { loadIndicatorGrants, loadRollup, loadRollupPage } from './loaders.ts';
import type { RollupPageData } from './loaders.ts';
import { Gate, None, RowButton, useParam } from './Page.tsx';
import { frameworkPath, IMPACT_PATH, projectPath, submissionPath } from './paths.ts';
import { programmeName, rollupCsv, rollupFileName } from './rollup-csv.ts';
import {
  aggregationWords,
  countedWords,
  formatDay,
  formatFigure,
  progressPercent,
} from './words.ts';

type Indicator = Framework['indicators'][string];

/** A bar to 100%, beside the words that say the same. */
function Progress({ percent, counted }: { percent: number | null; counted: string | null }) {
  const said = counted !== null && (
    <span className="ml-auto block max-w-64 text-sm break-words whitespace-normal text-muted">
      {counted}
    </span>
  );
  if (percent === null) return said === false ? <None /> : said;
  return (
    <>
      <span className="flex items-center justify-end gap-2">
        <span
          aria-hidden="true"
          className="forced-outline h-2 w-20 overflow-hidden rounded-full bg-divider"
        >
          <span
            className={
              percent >= 100
                ? 'forced-mark block h-full bg-success'
                : 'forced-mark block h-full bg-accent'
            }
            style={{ width: `${String(Math.min(percent, 100))}%` }}
          />
        </span>
        <span className="tabular-nums">{percent}%</span>
      </span>
      {said}
    </>
  );
}

/** The one thing to look at first: an indicator with nothing yet, else the furthest behind. */
function nextLook(framework: Framework, rollup: FrameworkRollup): string | null {
  const name = (entry: IndicatorRollup) => framework.indicators[entry.indicatorId]?.name ?? '';
  const empty = rollup.indicators.filter((entry) => entry.resultCount === 0);
  const [first] = empty;
  if (first !== undefined) {
    return empty.length === 1
      ? `${name(first)} has no results yet.`
      : `${String(empty.length)} indicators have no results yet, starting with ${name(first)}.`;
  }
  const behind = rollup.indicators
    .map((entry) => {
      const indicator = framework.indicators[entry.indicatorId];
      return indicator === undefined
        ? null
        : { entry, percent: progressPercent(entry, indicator.direction) };
    })
    .filter((row) => row !== null && row.percent !== null && row.percent < 100)
    .sort((a, b) => (a?.percent ?? 0) - (b?.percent ?? 0));
  const [furthest] = behind;
  return furthest === undefined || furthest === null
    ? null
    : `${name(furthest.entry)} is furthest from its target, at ${String(furthest.percent)}% of the way.`;
}

interface IndicatorRow {
  id: string;
  indicator: Indicator;
  rollup: IndicatorRollup;
}

function OutcomePanel({
  title,
  description,
  rows,
  chosen,
  choose,
}: {
  title: string;
  description: string;
  rows: IndicatorRow[];
  chosen: string;
  choose: (indicatorId: string) => void;
}) {
  const columns: Column<IndicatorRow>[] = [
    {
      key: 'indicator',
      header: 'Indicator',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
          {row.indicator.name}
        </span>
      ),
    },
    {
      key: 'value',
      header: 'Result',
      align: 'end',
      cell: ({ indicator, rollup }) =>
        rollup.value === null ? <None /> : formatFigure(indicator, rollup.value),
    },
    {
      key: 'target',
      header: 'Target',
      align: 'end',
      cell: ({ indicator, rollup }) =>
        rollup.target === null ? 'No target set' : formatFigure(indicator, rollup.target),
    },
    {
      key: 'progress',
      header: 'Progress',
      align: 'end',
      cell: ({ indicator, rollup }) => (
        <Progress
          percent={progressPercent(rollup, indicator.direction)}
          counted={countedWords(rollup, indicator)}
        />
      ),
    },
    {
      key: 'grants',
      header: 'Grants reporting',
      align: 'end',
      cell: ({ rollup }) => rollup.grantCount,
    },
    {
      key: 'show',
      header: <span className="sr-only">Detail</span>,
      align: 'end',
      cell: (row) =>
        row.id === chosen ? (
          <span className="text-sm text-muted">Shown below</span>
        ) : (
          <RowButton
            label="Show over time"
            target={row.indicator.name}
            onClick={() => {
              choose(row.id);
            }}
          />
        ),
    },
  ];
  return (
    <Panel title={title}>
      {description !== '' && <p className="text-sm text-muted">{description}</p>}
      {rows.length === 0 ? (
        <p className="text-sm text-muted">This outcome has no indicators yet.</p>
      ) : (
        <DataTable
          caption={`Indicators of ${title}`}
          captionHidden
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
        />
      )}
    </Panel>
  );
}

/** Points to draw: a running total for an indicator that adds up, else each period's own figure. */
function seriesOf(
  indicator: Indicator,
  periods: IndicatorRollup['byPeriod'],
  pick: (period: IndicatorRollup['byPeriod'][number]) => number | null,
) {
  let total = 0;
  return periods.flatMap((period) => {
    const value = pick(period);
    if (value === null) return [];
    total += value;
    return [{ date: period.periodEnd, value: indicator.aggregation === 'sum' ? total : value }];
  });
}

function GrantsBehind({
  frameworkId,
  indicator,
  indicatorId,
  programmeId,
  rollup,
}: {
  frameworkId: string;
  indicator: Indicator;
  indicatorId: string;
  programmeId: string;
  rollup: FrameworkRollup;
}) {
  const canReadGrants = useCan('grants.applications.read');
  const canReadProjects = useCan('dca.records.read');
  const { state, retry } = useLoad(
    loadIndicatorGrants,
    [frameworkId, indicatorId, programmeId].join(' '),
  );
  return (
    <WhenLoaded state={state} label="Loading the grants" retry={retry}>
      {(loaded) => {
        type GrantRow = (typeof loaded.grants)[number];
        const columns: Column<GrantRow>[] = [
          {
            key: 'grant',
            header: 'Grant',
            rowHeader: true,
            cell: (row) => {
              const label = row.label ?? 'A grant';
              return canReadGrants ? (
                <Link to={submissionPath(row.applicationId)}>{label}</Link>
              ) : (
                label
              );
            },
          },
          ...(programmeId === ''
            ? [
                {
                  key: 'programme',
                  header: 'Programme',
                  cell: (row: GrantRow) => programmeName(rollup, row.programmeId),
                },
              ]
            : []),
          {
            key: 'value',
            header: 'Result',
            align: 'end',
            cell: (row) => (row.value === null ? <None /> : formatFigure(indicator, row.value)),
          },
          { key: 'count', header: 'Results', align: 'end', cell: (row) => row.resultCount },
          {
            key: 'latest',
            header: 'Latest result to',
            cell: (row) => formatDay(row.latestPeriodEnd),
          },
        ];
        type ProjectRow = (typeof loaded.projects)[number];
        const projectColumns: Column<ProjectRow>[] = [
          {
            key: 'project',
            header: 'Project',
            rowHeader: true,
            cell: (row) => {
              const name = row.name ?? 'A project';
              return canReadProjects ? <Link to={projectPath(row.projectId)}>{name}</Link> : name;
            },
          },
          {
            key: 'value',
            header: 'Result',
            align: 'end',
            cell: (row) => (row.value === null ? <None /> : formatFigure(indicator, row.value)),
          },
          { key: 'count', header: 'Results', align: 'end', cell: (row) => row.resultCount },
          {
            key: 'latest',
            header: 'Latest result to',
            cell: (row) => formatDay(row.latestPeriodEnd),
          },
        ];
        return (
          <div className="flex flex-col gap-2">
            <h3 className="font-semibold text-ink">Grants behind this figure</h3>
            {loaded.grants.length === 0 ? (
              <p className="text-sm text-muted">No grant has reported a result for it yet.</p>
            ) : (
              <DataTable
                caption={`Grants behind ${indicator.name}`}
                captionHidden
                columns={columns}
                rows={loaded.grants}
                rowKey={(row) => row.applicationId}
              />
            )}
            {loaded.more > 0 && (
              <p className="text-sm text-muted">
                And {loaded.more} more {loaded.more === 1 ? 'grant' : 'grants'} with smaller
                figures.
              </p>
            )}
            {loaded.projects.length > 0 && (
              <>
                <h3 className="mt-2 font-semibold text-ink">
                  Your own projects behind this figure
                </h3>
                <DataTable
                  caption={`Your own projects behind ${indicator.name}`}
                  captionHidden
                  columns={projectColumns}
                  rows={loaded.projects}
                  rowKey={(row) => row.projectId}
                />
              </>
            )}
            {loaded.moreProjects > 0 && (
              <p className="text-sm text-muted">
                And {loaded.moreProjects} more {loaded.moreProjects === 1 ? 'project' : 'projects'}{' '}
                with smaller figures.
              </p>
            )}
            {loaded.own.resultCount > 0 && loaded.own.value !== null && (
              <p className="text-sm text-muted">
                The funder&rsquo;s own measurements, which name no grant or project, come to{' '}
                {formatFigure(indicator, loaded.own.value)}.
              </p>
            )}
          </div>
        );
      }}
    </WhenLoaded>
  );
}

function IndicatorDetail({
  framework,
  rollup,
  entry,
  programmeId,
}: {
  framework: Framework;
  rollup: FrameworkRollup;
  entry: IndicatorRollup;
  programmeId: string;
}) {
  const indicator = framework.indicators[entry.indicatorId];
  if (indicator === undefined) return null;
  const format = (value: number) => formatFigure(indicator, value);
  const points = seriesOf(indicator, entry.byPeriod, (period) => period.value);
  const plan = seriesOf(indicator, entry.byPeriod, (period) => period.target);
  const adds = indicator.aggregation === 'sum';

  type PeriodRow = IndicatorRollup['byPeriod'][number];
  const periodColumns: Column<PeriodRow>[] = [
    {
      key: 'period',
      header: 'Period ending',
      rowHeader: true,
      cell: (row) => formatDay(row.periodEnd),
    },
    {
      key: 'value',
      header: 'Result',
      align: 'end',
      cell: (row) => (row.value === null ? <None /> : format(row.value)),
    },
    {
      key: 'target',
      header: 'Target',
      align: 'end',
      cell: (row) => (row.target === null ? <None /> : format(row.target)),
    },
    { key: 'count', header: 'Results', align: 'end', cell: (row) => row.resultCount },
  ];
  type ProgrammeRow = IndicatorRollup['byProgramme'][number];
  const programmeColumns: Column<ProgrammeRow>[] = [
    {
      key: 'programme',
      header: 'Programme',
      rowHeader: true,
      cell: (row) => programmeName(rollup, row.programmeId),
    },
    {
      key: 'value',
      header: 'Result',
      align: 'end',
      cell: (row) => (row.value === null ? <None /> : format(row.value)),
    },
    {
      key: 'target',
      header: 'Target',
      align: 'end',
      cell: (row) => (row.target === null ? 'No target set' : format(row.target)),
    },
    {
      key: 'progress',
      header: 'Progress',
      align: 'end',
      cell: (row) => (
        <Progress
          percent={progressPercent(row, indicator.direction)}
          counted={countedWords(row, indicator)}
        />
      ),
    },
    { key: 'grants', header: 'Grants reporting', align: 'end', cell: (row) => row.grantCount },
  ];

  return (
    <Panel title={`${indicator.name} over time`}>
      <p className="text-sm text-muted">
        How figures combine: {aggregationWords[indicator.aggregation].toLowerCase()}.
      </p>
      {points.length === 0 && plan.length === 0 ? (
        <p className="text-sm text-muted">No results or targets yet for this indicator.</p>
      ) : (
        <>
          <RunningTotalChart
            title={adds ? 'Running total by period' : 'Result by period'}
            points={points}
            pointsLabel={adds ? 'Total so far' : 'Result'}
            plan={plan}
            planLabel={adds ? 'Target so far' : 'Target'}
            format={format}
            formatDate={formatDay}
          />
          <DataTable
            caption={`${indicator.name} by period`}
            columns={periodColumns}
            rows={entry.byPeriod}
            rowKey={(row) => row.periodEnd}
          />
        </>
      )}
      {programmeId === '' && entry.byProgramme.length > 0 && (
        <DataTable
          caption={`${indicator.name} by programme`}
          columns={programmeColumns}
          rows={entry.byProgramme}
          rowKey={(row) => row.programmeId ?? 'own'}
        />
      )}
      <GrantsBehind
        frameworkId={framework.id}
        indicator={indicator}
        indicatorId={entry.indicatorId}
        programmeId={programmeId}
        rollup={rollup}
      />
    </Panel>
  );
}

function RollupView({ initial }: { initial: RollupPageData }) {
  const { framework, programmes } = initial;
  const [rollup, setRollup] = useState(initial.rollup);
  const [programmeId, setProgrammeId] = useState('');
  const [chosen, setChosen] = useState(initial.rollup.indicators[0]?.indicatorId ?? '');

  const byIndicator = new Map(rollup.indicators.map((entry) => [entry.indicatorId, entry]));
  const rowsOf = (outcomeId: string): IndicatorRow[] =>
    Object.entries(framework.indicators).flatMap(([id, indicator]) => {
      const entry = byIndicator.get(id);
      return indicator.outcomeId !== outcomeId || entry === undefined
        ? []
        : [{ id, indicator, rollup: entry }];
    });
  const withResults = rollup.indicators.filter((entry) => entry.resultCount > 0).length;
  const met = rollup.indicators.filter((entry) => {
    const indicator = framework.indicators[entry.indicatorId];
    const percent = indicator === undefined ? null : progressPercent(entry, indicator.direction);
    return percent !== null && percent >= 100;
  }).length;
  const withTargets = rollup.indicators.filter((entry) => entry.target !== null).length;
  const next = nextLook(framework, rollup);
  const detail = byIndicator.get(chosen);
  const scope = programmes.find(({ id }) => id === programmeId)?.title;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Impact', to: IMPACT_PATH },
          { label: framework.name, to: frameworkPath(framework.id) },
          { label: 'Across the portfolio' },
        ]}
        title="Results across the portfolio"
        description={`${framework.name}: every result recorded, rolled up by outcome and indicator${scope === undefined ? ' for all programmes' : ` for ${scope}`}.`}
        actions={
          rollup.indicators.length > 0 && (
            <Button
              onClick={() => {
                saveText(
                  rollupFileName(framework.name),
                  rollupCsv(framework, rollup, scope),
                  'text/csv',
                );
              }}
            >
              Download roll-up
            </Button>
          )
        }
      />
      {programmes.length > 0 && (
        <div className="max-w-sm">
          <FormField id="rollup-programme" label="Show results for">
            <Select
              value={programmeId}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setProgrammeId(value);
                void loadRollup(framework.id, value).then(setRollup);
              }}
            >
              <option value="">All programmes</option>
              {programmes.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
      )}
      <Stats
        label="The portfolio in figures"
        items={[
          {
            label: 'Indicators with results',
            value: `${String(withResults)} of ${String(rollup.indicators.length)}`,
          },
          {
            label: 'Targets met',
            value: String(met),
            detail: `of ${String(withTargets)} with a target`,
          },
          { label: 'Grants reporting', value: String(rollup.grantCount) },
          {
            label: 'Programmes',
            value: String(rollup.programmes.filter(({ id }) => id !== null).length),
          },
        ]}
      />
      {next !== null && (
        <p className="text-ink">
          <span className="font-semibold">Next:</span> {next}
        </p>
      )}
      {Object.keys(framework.outcomes).length === 0 ? (
        <EmptyState title="No outcomes yet" headingLevel="h2">
          <p>Add outcomes and indicators by editing the framework. Results roll up here.</p>
        </EmptyState>
      ) : (
        Object.entries(framework.outcomes).map(([outcomeId, outcome]) => (
          <OutcomePanel
            key={outcomeId}
            title={outcome.name}
            description={outcome.description}
            rows={rowsOf(outcomeId)}
            chosen={chosen}
            choose={setChosen}
          />
        ))
      )}
      {detail !== undefined && (
        <IndicatorDetail
          framework={framework}
          rollup={rollup}
          entry={detail}
          programmeId={programmeId}
        />
      )}
    </>
  );
}

function LoadedRollup({ frameworkId }: { frameworkId: string }) {
  const { state, retry } = useLoad(loadRollupPage, frameworkId);
  return (
    <WhenLoaded state={state} label="Loading the results" retry={retry}>
      {(loaded) => <RollupView initial={loaded} />}
    </WhenLoaded>
  );
}

/** A framework's results rolled up across grants and programmes. */
export default function RollupPage() {
  return (
    <Gate permission="impact.frameworks.read" title="Results across the portfolio">
      <LoadedRollup frameworkId={useParam('frameworkId')} />
    </Gate>
  );
}
