// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  Dialog,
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
import { TileCard, TileFigures, Tiles, widthOf } from '../tiles/Tile.tsx';
import { sharedWith } from './words.ts';
import { InsightSections } from '../InsightSections.tsx';

const UNEXPECTED = 'Something went wrong. Try again.';

type Tile = Dashboard['tiles'][number];

/** Runs one report as the dashboard opens: its definition names the columns, its run gives the figures. */
const runTile = (reportId: string) =>
  Promise.all([loadReport(reportId), runWarehouseReport(reportId)]);

/** A copy's reports are named after its tool, which its page need not say again on every tile. */
const titleIn = (dashboard: string, report: string): string =>
  report.startsWith(`${dashboard}: `) ? report.slice(dashboard.length + 2) : report;

function SavedTile({ tile, dashboard }: { tile: Tile; dashboard: string }) {
  const { state, retry } = useLoad(runTile, tile.reportId);
  const report = state.status === 'ready' ? state.value[0] : null;
  return (
    <TileCard
      title={titleIn(dashboard, tile.reportName)}
      note={report?.description ?? null}
      width={widthOf(tile.chart, report)}
      to={insightPath('report', { id: tile.reportId })}
    >
      <WhenLoaded state={state} label={`Running ${tile.reportName}`} retry={retry}>
        {([loaded, result]) => (
          <TileFigures chart={tile.chart} report={loaded} figures={result} target={tile.target} />
        )}
      </WhenLoaded>
    </TileCard>
  );
}

/** An archived report no longer runs, so it is not asked to. */
function ArchivedTile({ tile, dashboard }: { tile: Tile; dashboard: string }) {
  return (
    <TileCard title={titleIn(dashboard, tile.reportName)} width={widthOf(tile.chart, null)}>
      <Notice tone="neutral" title="This report is archived">
        An archived report no longer runs. Take it off the dashboard, or swap in a new one.
      </Notice>
    </TileCard>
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
            value: dashboard.tiles.length === 0 ? 'None yet' : formatNumber(dashboard.tiles.length),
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
        <Tiles>
          {dashboard.tiles.map((tile, index) => {
            const Each = tile.archived ? ArchivedTile : SavedTile;
            return (
              <Each
                key={`${tile.reportId}-${String(index)}`}
                tile={tile}
                dashboard={dashboard.name}
              />
            );
          })}
        </Tiles>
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
