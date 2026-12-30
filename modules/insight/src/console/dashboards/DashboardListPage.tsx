// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  Link,
  Notice,
  PageHeader,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { DashboardList, ReadyMadeList } from '../../contracts/index.ts';
import { loadDashboards, loadReadyMadeList } from '../api.ts';
import { formatDate, moduleName } from '../format.ts';
import { insightPath } from '../paths.ts';
import { LinkButton, Section } from '../parts.tsx';
import { sharedWith } from './words.ts';
import { InsightSections } from '../InsightSections.tsx';

type Row = DashboardList['dashboards'][number];

const columns: readonly Column<Row>[] = [
  {
    key: 'name',
    header: 'Name',
    rowHeader: true,
    cell: (row) => (
      <Link to={insightPath('dashboard', { id: row.id })} className="font-medium underline">
        {row.name}
      </Link>
    ),
  },
  { key: 'shared', header: 'Who sees it', cell: (row) => sharedWith(row, row.mine) },
  { key: 'tiles', header: 'Reports', align: 'end', cell: (row) => row.tiles },
  { key: 'updated', header: 'Last changed', cell: (row) => formatDate(row.updatedAt) },
];

const loadBoth = () => Promise.all([loadDashboards(), loadReadyMadeList()]);

/** One for each tool that is on, in the menu's order. */
function ReadyMade({ dashboards }: { dashboards: ReadyMadeList['dashboards'] }) {
  return (
    <ul role="list" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {dashboards.map(({ tool, description }) => (
        <li
          key={tool}
          className="flex flex-col gap-1 rounded-lg border border-divider bg-surface p-4"
        >
          <Link
            to={insightPath('ready-made', { module: tool })}
            className="self-start font-medium underline underline-offset-4"
          >
            {moduleName(tool)}
          </Link>
          <p className="text-sm text-muted">{description}</p>
        </li>
      ))}
    </ul>
  );
}

export default function DashboardListPage() {
  const canManage = useCan('insight.reports.manage');
  const { state, retry } = useLoad(loadBoth);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Dashboards"
        description="A dashboard works its figures out each time it opens, so they are always current. Start from a ready-made one, or build your own."
        actions={
          canManage ? (
            <LinkButton to={insightPath('dashboard-new')} variant="primary">
              Create dashboard
            </LinkButton>
          ) : undefined
        }
      >
        <InsightSections current="dashboards" />
      </PageHeader>
      <WhenLoaded state={state} label="Loading dashboards" retry={retry}>
        {([{ dashboards, truncated }, readyMade]) => (
          <>
            <Section title="Yours and shared with you">
              {truncated === true && (
                <Notice tone="warning" title="This list is cut short">
                  Only the first {dashboards.length} dashboards by name are listed. The rest are
                  kept, and open from their own links.
                </Notice>
              )}
              <DataTable
                caption="Dashboards"
                captionHidden
                columns={columns}
                rows={dashboards}
                rowKey={(row) => row.id}
                empty={
                  <p>
                    {canManage
                      ? 'You have no dashboards of your own yet. Open a ready-made one below and copy it, or choose "Create dashboard".'
                      : 'There are no dashboards shared with you yet. The ready-made ones are below.'}
                  </p>
                }
              />
            </Section>
            {readyMade.dashboards.length > 0 && (
              <Section title="Ready-made, one for each tool">
                <ReadyMade dashboards={readyMade.dashboards} />
              </Section>
            )}
          </>
        )}
      </WhenLoaded>
    </div>
  );
}
