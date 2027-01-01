// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Notice,
  PageHeader,
  RadioGroup,
  Select,
  Textarea,
  useLeaveGuard,
  useCan,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { dashboardSharing, MAX_DASHBOARD_TILES } from '../../contracts/index.ts';
import type {
  Dashboard,
  DashboardChart,
  DashboardSharing,
  DashboardTeams,
  ReportDefinitionList,
} from '../../contracts/index.ts';
import {
  changeDashboard,
  loadDashboard,
  loadDashboardTeams,
  loadReports,
  makeDashboard,
} from '../api.ts';
import { insightPath } from '../paths.ts';
import { draftTargetOf, NO_TARGET, targetOf, TargetFields } from './TargetFields.tsx';
import type { DraftTarget } from './TargetFields.tsx';
import { chartLabels, sharingLabels } from './words.ts';

const FIELDS = ['name', 'description', 'sharedWith', 'teamId', 'tiles'] as const;

type Report = ReportDefinitionList['reports'][number];
type Team = DashboardTeams['teams'][number];

interface DraftTile {
  reportId: string;
  reportName: string;
  chart: DashboardChart;
  target: DraftTarget;
}

interface Draft {
  name: string;
  description: string;
  sharedWith: DashboardSharing;
  teamId: string;
  tiles: DraftTile[];
}

const draftOf = (dashboard: Dashboard | null): Draft =>
  dashboard === null
    ? { name: '', description: '', sharedWith: 'owner', teamId: '', tiles: [] }
    : {
        name: dashboard.name,
        description: dashboard.description ?? '',
        sharedWith: dashboard.sharedWith,
        teamId: dashboard.teamId ?? '',
        tiles: dashboard.tiles.map(({ reportId, reportName, chart, target }) => ({
          reportId,
          reportName,
          chart,
          target: draftTargetOf(target),
        })),
      };

/** What a report is first shown as: a chart where it compares groups, a headline where it is one number. */
const firstChart = ({ charts }: Report): DashboardChart =>
  (['heat', 'bar', 'figure'] as const).find((chart) => charts.includes(chart)) ?? 'table';

/** Moves the tile at `from` by `step` places, keeping the rest in order. */
function moved(tiles: readonly DraftTile[], from: number, step: number): DraftTile[] {
  const to = from + step;
  if (to < 0 || to >= tiles.length) return [...tiles];
  const next = [...tiles];
  const [tile] = next.splice(from, 1);
  if (tile !== undefined) next.splice(to, 0, tile);
  return next;
}

function TileList({
  tiles,
  reports,
  onChange,
}: {
  tiles: readonly DraftTile[];
  reports: readonly Report[];
  onChange: (tiles: DraftTile[]) => void;
}) {
  if (tiles.length === 0) {
    return <p className="text-body text-muted">No reports yet. Add one below.</p>;
  }
  return (
    <ol aria-label="Reports on the dashboard" className="flex flex-col gap-2">
      {tiles.map((tile, index) => {
        const place = `${tile.reportName}, place ${String(index + 1)}`;
        const offered = reports.find(({ id }) => id === tile.reportId)?.charts ?? [];
        // A chart its report no longer fits stays until somebody picks another.
        const charts = offered.includes(tile.chart) ? offered : [tile.chart, ...offered];
        const change = (part: Partial<DraftTile>) => {
          onChange(tiles.map((each, at) => (at === index ? { ...each, ...part } : each)));
        };
        return (
          <li
            key={`${tile.reportId}-${String(index)}`}
            className="flex flex-col gap-3 rounded-lg border border-divider bg-surface p-3"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="min-w-40 flex-1 font-medium text-ink">{tile.reportName}</span>
              <div className="w-44">
                <Select
                  aria-label={`Show ${tile.reportName} as`}
                  value={tile.chart}
                  onChange={(event) => {
                    const chart = charts.find((value) => value === event.target.value);
                    if (chart !== undefined) change({ chart });
                  }}
                >
                  {charts.map((chart) => (
                    <option key={chart} value={chart}>
                      {chartLabels[chart]}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                aria-disabled={index === 0 || undefined}
                aria-label={`Move up: ${place}`}
                onClick={() => {
                  onChange(moved(tiles, index, -1));
                }}
              >
                Move up
              </Button>
              <Button
                aria-disabled={index === tiles.length - 1 || undefined}
                aria-label={`Move down: ${place}`}
                onClick={() => {
                  onChange(moved(tiles, index, 1));
                }}
              >
                Move down
              </Button>
              <Button
                aria-label={`Take off: ${place}`}
                onClick={() => {
                  onChange(tiles.filter((_, at) => at !== index));
                }}
              >
                Take off
              </Button>
            </div>
            {tile.chart === 'figure' && (
              <TargetFields
                index={index}
                name={tile.reportName}
                target={tile.target}
                onChange={(target) => {
                  change({ target });
                }}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Form({
  before,
  reports,
  teams,
}: {
  before: Dashboard | null;
  reports: readonly Report[];
  teams: readonly Team[];
}) {
  const initial = draftOf(before);
  const [draft, setDraft] = useState<Draft>(initial);
  const [adding, setAdding] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const navigate = useNavigate();
  const set = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  useLeaveGuard(savedId === null && JSON.stringify(draft) !== JSON.stringify(initial));
  useEffect(() => {
    if (savedId !== null) navigate(insightPath('dashboard', { id: savedId }));
  }, [savedId, navigate]);

  const opened = useOpened(before);
  const form = useSubmit(FIELDS, async () => {
    const body = {
      name: draft.name,
      description: draft.description.trim() === '' ? null : draft.description,
      sharedWith: draft.sharedWith,
      teamId: draft.sharedWith === 'team' && draft.teamId !== '' ? draft.teamId : null,
      tiles: draft.tiles.map(({ reportId, chart, target }, index) => ({
        reportId,
        chart,
        target: chart === 'figure' ? targetOf(target, index) : null,
      })),
    };
    const saved =
      before === null
        ? await makeDashboard(body)
        : await opened((options) => changeDashboard(before.id, body, options));
    setSavedId(saved.id);
  });

  // Only a warehouse report in use can be a tile; an equality monitoring
  // report's figures pass the disclosure control one run at a time.
  const choices = reports.filter(
    ({ kind, archivedAt }) => kind === 'warehouse' && archivedAt === null,
  );
  const full = draft.tiles.length >= MAX_DASHBOARD_TILES;

  function add() {
    const report = choices.find(({ id }) => id === adding);
    if (report === undefined || full) return;
    set({
      tiles: [
        ...draft.tiles,
        {
          reportId: report.id,
          reportName: report.name,
          chart: firstChart(report),
          target: NO_TARGET,
        },
      ],
    });
    setAdding('');
  }

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField label="Name" id="name" error={form.errorFor('name')}>
        <Input
          name="name"
          value={draft.name}
          onChange={(event) => {
            set({ name: event.target.value });
          }}
        />
      </FormField>
      <FormField label="Description" id="description" optional error={form.errorFor('description')}>
        <Textarea
          name="description"
          rows={2}
          value={draft.description}
          onChange={(event) => {
            set({ description: event.target.value });
          }}
        />
      </FormField>
      <RadioGroup
        legend="Who sees it"
        name="sharedWith"
        id="sharedWith"
        hint="Everyone it is shared with sees the same reports. Only you can change it."
        error={form.errorFor('sharedWith')}
        value={draft.sharedWith}
        onValueChange={(value) => {
          const sharing = dashboardSharing.find((each) => each === value);
          if (sharing !== undefined) set({ sharedWith: sharing });
        }}
        options={dashboardSharing
          .filter((sharing) => sharing !== 'team' || teams.length > 0)
          .map((sharing) => ({ value: sharing, label: sharingLabels[sharing] }))}
      />
      {draft.sharedWith === 'team' && (
        <FormField label="Team" id="teamId" error={form.errorFor('teamId')}>
          <Select
            name="teamId"
            value={draft.teamId}
            onChange={(event) => {
              set({ teamId: event.target.value });
            }}
          >
            <option value="">Choose a team</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <fieldset id="tiles" className="flex flex-col gap-3">
        <legend className="mb-2 text-lg font-semibold tracking-tight text-ink">Reports</legend>
        <p className="text-body text-muted">
          {`They show in this order, up to ${String(MAX_DASHBOARD_TILES)}. What a report can be shown as depends on what it is grouped by: a headline figure takes no groups or one period of time, a chart one or more groups, and a heat map two.`}
        </p>
        {form.errorFor('tiles') !== undefined && (
          <p className="text-body font-medium text-danger">{form.errorFor('tiles')}</p>
        )}
        <TileList
          tiles={draft.tiles}
          reports={reports}
          onChange={(tiles) => {
            set({ tiles });
          }}
        />
        {choices.length === 0 ? (
          <Notice tone="neutral" title="There is no report to add">
            Make a warehouse report first, then put it on a dashboard.
          </Notice>
        ) : full ? (
          <p className="text-body text-muted">
            This dashboard is full. Take a report off to add another.
          </p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <FormField label="Add a report" id="adding">
              <Select
                value={adding}
                onChange={(event) => {
                  setAdding(event.target.value);
                }}
              >
                <option value="">Choose a report</option>
                {choices.map((report) => (
                  <option key={report.id} value={report.id}>
                    {report.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <Button
              aria-disabled={adding === '' || undefined}
              onClick={() => {
                add();
              }}
            >
              Add report
            </Button>
          </div>
        )}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {before === null ? 'Create dashboard' : 'Save changes'}
        </Button>
        <Button
          onClick={() => {
            navigate(
              before === null
                ? insightPath('dashboards')
                : insightPath('dashboard', { id: before.id }),
            );
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

const loadChoices = () => Promise.all([loadReports(), loadDashboardTeams()]);
const loadEditing = (dashboardId: string) =>
  Promise.all([loadDashboard(dashboardId), loadReports(), loadDashboardTeams()]);

function Creating() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading reports and teams" retry={retry}>
      {([{ reports }, { teams }]) => <Form before={null} reports={reports} teams={teams} />}
    </WhenLoaded>
  );
}

function Editing({ dashboardId }: { dashboardId: string }) {
  const { state, retry } = useLoad(loadEditing, dashboardId);
  return (
    <WhenLoaded state={state} label="Loading the dashboard" retry={retry}>
      {([dashboard, { reports }, { teams }]) =>
        dashboard.mine ? (
          <Form before={dashboard} reports={reports} teams={teams} />
        ) : (
          <Notice tone="neutral" title="Only the person who made this dashboard can change it">
            You can still{' '}
            <Link to={insightPath('dashboard', { id: dashboard.id })}>open the dashboard</Link> and
            see its figures.
          </Notice>
        )
      }
    </WhenLoaded>
  );
}

export default function DashboardFormPage({ dashboardId }: { dashboardId?: string }) {
  const canManage = useCan('insight.reports.manage');
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={dashboardId === undefined ? 'Create dashboard' : 'Change dashboard'}
        breadcrumbs={[
          { label: 'Dashboards', to: insightPath('dashboards') },
          { label: dashboardId === undefined ? 'Create dashboard' : 'Change dashboard' },
        ]}
      />
      {!canManage ? (
        <Notice tone="neutral" icon="lock" title="You cannot set up dashboards">
          Ask an administrator at your organisation to give you the role that sets up reports.
        </Notice>
      ) : dashboardId === undefined ? (
        <Creating />
      ) : (
        <Editing dashboardId={dashboardId} />
      )}
    </div>
  );
}
