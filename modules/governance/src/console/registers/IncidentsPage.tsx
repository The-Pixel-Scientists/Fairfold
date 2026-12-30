// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The incident register (#394), for those allowed to see it: what is still
// open, how many there have been each month, and what kinds they were.

import {
  Button,
  ChartPanel,
  DataTable,
  EmptyState,
  HorizontalBars,
  Link,
  MonthColumns,
  PageHeader,
  Stats,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useSearch,
  WhenLoaded,
  ClearList,
  useAnnounceFound,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { useState } from 'react';

import { incidentNeeds, incidentQuerySchema, SEVERITIES } from '../../contracts/index.ts';
import type {
  IncidentList,
  IncidentQuery,
  IncidentRow,
  RegisterChoices,
  RegisterSettings,
} from '../../contracts/index.ts';
import { Gate } from '../Page.tsx';
import { addressOf, GOVERNANCE_PATH, incidentPath, INCIDENTS_PATH } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import { formatDay } from '../words.ts';
import { IncidentDialog } from './IncidentForms.tsx';
import { loadIncidentChoices, loadIncidents } from './loaders.ts';
import { Filters, Needs, Pager, plural } from './parts.tsx';
import { monthName, shortMonth } from './words.ts';

const severityTones: Readonly<Record<number, TagTone>> = {
  1: 'neutral',
  2: 'info',
  3: 'warning',
  4: 'danger',
};

export const SeverityTag = ({ level, settings }: { level: number; settings: RegisterSettings }) => (
  <Tag tone={severityTones[level] ?? 'neutral'}>{settings.severityWords[level - 1] ?? level}</Tag>
);

const columns = (settings: RegisterSettings): readonly Column<IncidentRow>[] => [
  {
    key: 'incident',
    header: 'Incident',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
        <Link to={incidentPath(row.id)}>{row.title}</Link>
        <span className="block text-sm font-normal text-muted">{row.kind}</span>
      </span>
    ),
  },
  {
    key: 'severity',
    header: 'How serious',
    cell: (row) => <SeverityTag level={row.severity} settings={settings} />,
  },
  { key: 'happened', header: 'Happened', cell: (row) => formatDay(row.happenedOn) },
  {
    key: 'owner',
    header: 'Dealing with it',
    cell: (row) => row.owner?.name ?? <span className="text-muted">Nobody</span>,
  },
  { key: 'tasks', header: 'Open actions', align: 'end', cell: (row) => row.openTasks },
  {
    key: 'state',
    header: 'State',
    cell: (row) =>
      row.closedOn === null ? <Tag tone="info">Open</Tag> : <Tag tone="success">Closed</Tag>,
  },
];

function Charts({ list }: { list: IncidentList }) {
  const { year, yearBefore } = list.figures;
  const change = year - yearBefore;
  return (
    <div className="grid gap-stack xl:grid-cols-2">
      <ChartPanel
        title="Incidents each month"
        takeaway={
          change === 0
            ? `${plural(year, 'incident')} in the last twelve months, the same as the twelve before.`
            : `${plural(year, 'incident')} in the last twelve months, ${String(Math.abs(change))} ${change > 0 ? 'more' : 'fewer'} than the twelve before.`
        }
        footnote="By the month it happened. Serious means the top two levels of four."
        numbers={
          <DataTable
            caption="Incidents each month"
            captionHidden
            columns={[
              {
                key: 'month',
                header: 'Month',
                rowHeader: true,
                cell: (row: IncidentList['months'][number]) => monthName(row.month),
              },
              { key: 'serious', header: 'Serious', align: 'end', cell: (row) => row.serious },
              { key: 'count', header: 'All', align: 'end', cell: (row) => row.count },
            ]}
            rows={list.months}
            rowKey={(row) => row.month}
          />
        }
      >
        <MonthColumns
          title="Incidents"
          series={[
            { key: 'serious', label: 'Serious', tone: 'warning' },
            { key: 'other', label: 'Less serious', tone: 'info' },
          ]}
          columns={list.months.map(({ month, count, serious }) => ({
            month,
            values: { serious, other: count - serious },
          }))}
          format={(value) => String(Math.round(value * 10) / 10)}
          formatMonth={shortMonth}
          nameMonth={monthName}
        />
      </ChartPanel>
      {list.kinds.length > 0 && (
        <ChartPanel
          title="What kinds they were"
          takeaway={`${list.kinds[0]?.kind ?? ''} came up most often in the last twelve months.`}
          numbers={
            <DataTable
              caption="Incidents of each kind in the last twelve months"
              captionHidden
              columns={[
                {
                  key: 'kind',
                  header: 'Kind',
                  rowHeader: true,
                  cell: (row: IncidentList['kinds'][number]) => row.kind,
                },
                { key: 'count', header: 'Incidents', align: 'end', cell: (row) => row.count },
              ]}
              rows={list.kinds}
              rowKey={(row) => row.kind}
            />
          }
        >
          <HorizontalBars
            series={[{ name: 'Incidents', fill: 'fill-accent' }]}
            max={Math.max(1, ...list.kinds.map(({ count }) => count))}
            rows={list.kinds.slice(0, 10).map(({ kind, count }) => ({
              key: kind,
              label: kind,
              values: [{ value: count, text: String(count) }],
            }))}
          />
        </ChartPanel>
      )}
    </div>
  );
}

function Register({ list, query }: { list: IncidentList; query: IncidentQuery }) {
  const navigate = useNavigate();
  const { figures, settings } = list;
  const href = (change: IncidentQuery) => addressOf(INCIDENTS_PATH, change);
  return (
    <>
      <Stats
        label="Incidents at a glance"
        items={[
          { label: 'Open', value: figures.open, detail: `${String(figures.closed)} closed` },
          { label: 'Serious and open', value: figures.serious },
          {
            label: 'Last twelve months',
            value: figures.year,
            detail: `${String(figures.yearBefore)} in the twelve before`,
          },
          {
            label: 'Days to close',
            value: figures.daysToClose ?? 'None closed',
            detail: 'On average, over twelve months',
          },
        ]}
      />
      <Needs
        items={[
          {
            key: 'serious',
            count: figures.serious,
            title: `${plural(figures.serious, 'serious incident')} still open`,
            detail: 'Check whether your regulator or insurer needs to be told.',
            to: href({ need: 'serious' }),
          },
          {
            key: 'no_owner',
            count: figures.noOwner,
            title: `${plural(figures.noOwner, 'incident')} nobody is dealing with`,
            detail: 'Give each one to someone.',
            to: href({ need: 'no_owner' }),
          },
          {
            key: 'no_lessons',
            count: figures.noLessons,
            title: `${plural(figures.noLessons, 'closed incident')} with nothing learned recorded`,
            detail: 'Open it again to say what you would do differently, if anything.',
            to: href({ need: 'no_lessons', state: 'closed' }),
            tone: 'info',
          },
        ]}
      />
      <Charts list={list} />
      <section aria-labelledby="incident-list" className="flex flex-col gap-4">
        <h2 id="incident-list" className="text-lg font-semibold tracking-tight text-ink">
          Every incident
        </h2>
        <Filters
          path={INCIDENTS_PATH}
          query={query}
          searchLabel="Search incidents"
          choices={[
            {
              key: 'state',
              label: 'Show',
              all: 'Open and closed',
              options: [
                ['open', 'Open'],
                ['closed', 'Closed'],
              ],
            },
            {
              key: 'severity',
              label: 'How serious',
              all: 'Any',
              options: SEVERITIES.map(
                (level) => [String(level), settings.severityWords[level - 1] ?? ''] as const,
              ),
            },
            {
              key: 'kind',
              label: 'Kind',
              all: 'Every kind',
              options: list.allKinds.map((word) => [word, word] as const),
            },
            {
              key: 'need',
              label: 'Needs doing',
              all: 'Anything or nothing',
              options: Object.entries(incidentNeeds),
            },
          ]}
        />
        {list.incidents.length === 0 ? (
          <EmptyState title="No incidents match" headingLevel="h3">
            <ClearList
              search
              onClear={() => {
                navigate(INCIDENTS_PATH);
              }}
            />
          </EmptyState>
        ) : (
          <>
            <p className="text-body text-muted">{plural(list.total, 'incident')}</p>
            <DataTable
              caption="Incidents, latest first"
              captionHidden
              columns={columns(settings)}
              rows={list.incidents}
              rowKey={(row) => row.id}
            />
            <Pager path={INCIDENTS_PATH} query={query} list={list} what="incidents" />
          </>
        )}
      </section>
    </>
  );
}

function Incidents() {
  const search = useSearch(incidentQuerySchema);
  const query = search.success ? search.data : {};
  const { state, retry } = useLoad(loadIncidents, new URLSearchParams(query).toString());
  const found = state.status === 'ready' ? state.value : null;
  useAnnounceFound(
    found,
    JSON.stringify({ ...query, page: undefined }),
    found &&
      (found.incidents.length === 0 ? 'No incidents match' : plural(found.total, 'incident')),
  );
  const manage = useCan('governance.incidents.manage');
  const navigate = useNavigate();
  const [adding, setAdding] = useState<RegisterChoices | null>(null);
  const [problem, setProblem] = useState('');
  const start = () => {
    setProblem('');
    loadIncidentChoices().then(setAdding, () => {
      setProblem('The form did not open. Check your connection and try again.');
    });
  };
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: 'Incidents' }]}
        title="Incidents"
        description="What went wrong, who was told, what was done and what was learned. Opening an incident is recorded in the audit log."
        actions={
          manage && (
            <Button variant="primary" onClick={start}>
              Record an incident
            </Button>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      <WhenLoaded state={state} label="Loading the incidents" retry={retry}>
        {(list) => (
          <>
            {list.figures.open + list.figures.closed === 0 ? (
              <EmptyState title="No incidents recorded">
                <p>
                  Record one as soon as you hear about it, even if you know little. You can add the
                  rest later.
                </p>
              </EmptyState>
            ) : (
              <Register list={list} query={query} />
            )}
            {adding !== null && (
              <IncidentDialog
                settings={list.settings}
                today={list.today}
                choices={adding}
                onClose={() => {
                  setAdding(null);
                }}
                onSaved={(incident) => {
                  navigate(incidentPath(incident.id));
                }}
              />
            )}
          </>
        )}
      </WhenLoaded>
    </>
  );
}

export default function IncidentsPage() {
  return (
    <Gate permission="governance.incidents.read" title="Incidents">
      <Incidents />
    </Gate>
  );
}
