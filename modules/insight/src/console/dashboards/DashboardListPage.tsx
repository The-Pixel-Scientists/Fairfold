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

import type { DashboardList } from '../../contracts/index.ts';
import { loadDashboards } from '../api.ts';
import { formatDate } from '../format.ts';
import { insightPath } from '../paths.ts';
import { LinkButton } from '../parts.tsx';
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

export default function DashboardListPage() {
  const canManage = useCan('insight.reports.manage');
  const { state, retry } = useLoad(loadDashboards);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Dashboards"
        description="A dashboard runs a set of reports together each time it opens, so its figures are always current."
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
        {({ dashboards, truncated }) => (
          <>
            {truncated === true && (
              <Notice tone="warning" title="This list is cut short">
                Only the first {dashboards.length} dashboards by name are listed. The rest are kept,
                and open from their own links.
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
                    ? 'There are no dashboards yet. Choose "Create dashboard" to put your reports on one page.'
                    : 'There are no dashboards shared with you yet.'}
                </p>
              }
            />
          </>
        )}
      </WhenLoaded>
    </div>
  );
}
