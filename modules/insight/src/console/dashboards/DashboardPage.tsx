// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  asProblem,
  Button,
  Dialog,
  Link,
  Notice,
  PageHeader,
  SummaryList,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Dashboard } from '../../contracts/index.ts';
import { deleteDashboard, loadDashboard, loadReport, runWarehouseReport } from '../api.ts';
import { formatDate } from '../format.ts';
import { insightPath } from '../paths.ts';
import { LinkButton } from '../parts.tsx';
import { barsOf, Chart, LeftOut, WarehouseResult } from '../reports/ReportResult.tsx';
import { sharedWith } from './words.ts';
import { InsightSections } from '../InsightSections.tsx';

const UNEXPECTED = 'Something went wrong. Try again.';

type Tile = Dashboard['tiles'][number];

/** Runs one report as the dashboard opens: its definition names the columns, its run gives the figures. */
const runTile = (reportId: string) =>
  Promise.all([loadReport(reportId), runWarehouseReport(reportId)]);

function Figures({ tile }: { tile: Tile }) {
  const { state, retry } = useLoad(runTile, tile.reportId);
  return (
    <WhenLoaded state={state} label={`Running ${tile.reportName}`} retry={retry}>
      {([report, result]) => {
        const bars = tile.chart === 'bar' ? barsOf(report, result) : null;
        return bars !== null && bars.length > 0 ? (
          <div className="flex flex-col gap-4">
            <Chart report={report} result={result} bars={bars} />
            <LeftOut result={result} />
          </div>
        ) : (
          <WarehouseResult report={report} result={result} chart={false} captionHidden />
        );
      }}
    </WhenLoaded>
  );
}

function TileCard({ tile }: { tile: Tile }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-divider bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight text-ink">{tile.reportName}</h2>
        <Link
          to={insightPath('report', { id: tile.reportId })}
          className="text-sm font-medium underline underline-offset-4"
        >
          Open the report<span className="sr-only">: {tile.reportName}</span>
        </Link>
      </div>
      {tile.archived ? (
        <Notice tone="neutral" title="This report is archived">
          An archived report no longer runs. Take it off the dashboard, or swap in a new one.
        </Notice>
      ) : (
        <Figures tile={tile} />
      )}
    </section>
  );
}

function Content({ dashboard }: { dashboard: Dashboard }) {
  const navigate = useNavigate();
  const manage = useCan('insight.reports.manage');
  // Someone who made it may have lost the role that lets them change it.
  const mayChange = dashboard.mine && manage;
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function remove() {
    try {
      await deleteDashboard(dashboard.id);
      navigate(insightPath('dashboards'));
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? UNEXPECTED);
    }
  }

  const bars = dashboard.tiles.filter(({ chart }) => chart === 'bar').length;
  const tables = dashboard.tiles.length - bars;
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={dashboard.name}
        {...(dashboard.description === null ? {} : { description: dashboard.description })}
        breadcrumbs={[
          { label: 'Dashboards', to: insightPath('dashboards') },
          { label: dashboard.name },
        ]}
        actions={
          mayChange ? (
            <>
              <LinkButton
                to={insightPath('dashboard-edit', { id: dashboard.id })}
                variant="primary"
              >
                Change dashboard
              </LinkButton>
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setProblem(null);
                  setRemoving(true);
                }}
              >
                Remove dashboard
              </Button>
            </>
          ) : undefined
        }
      >
        <InsightSections current="dashboards" />
      </PageHeader>
      <SummaryList
        items={[
          { term: 'Who sees it', value: sharedWith(dashboard, dashboard.mine) },
          {
            term: 'Reports',
            value:
              dashboard.tiles.length === 0
                ? 'None yet'
                : [
                    bars > 0 ? `${String(bars)} ${bars === 1 ? 'bar chart' : 'bar charts'}` : '',
                    tables > 0 ? `${String(tables)} ${tables === 1 ? 'table' : 'tables'}` : '',
                  ]
                    .filter((part) => part !== '')
                    .join(' and '),
          },
          { term: 'Last changed', value: formatDate(dashboard.updatedAt) },
        ]}
      />
      {dashboard.tiles.length === 0 ? (
        <Notice tone="neutral" title="This dashboard has no reports yet">
          {mayChange
            ? 'Choose "Change dashboard" to add the reports you want to see together.'
            : dashboard.mine
              ? 'Adding some needs the role that sets up reports.'
              : 'The person who made it has not added any reports yet.'}
        </Notice>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {dashboard.tiles.map((tile, index) => (
            <TileCard key={`${tile.reportId}-${String(index)}`} tile={tile} />
          ))}
        </div>
      )}
      <Dialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove this dashboard?"
        description="Its reports stay, and so do their runs. Only the dashboard goes."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setRemoving(false);
              }}
            >
              Keep dashboard
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                void remove();
              }}
            >
              Remove dashboard
            </Button>
          </>
        }
      >
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
      </Dialog>
    </div>
  );
}

export default function DashboardPage({ dashboardId }: { dashboardId: string }) {
  const { state, retry } = useLoad(loadDashboard, dashboardId);
  return (
    <WhenLoaded state={state} label="Loading the dashboard" retry={retry}>
      {(dashboard) => <Content key={dashboard.id} dashboard={dashboard} />}
    </WhenLoaded>
  );
}
