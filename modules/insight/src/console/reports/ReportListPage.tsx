// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  Link,
  PageHeader,
  Tag,
  useCan,
  useListView,
  useTenantTimeZone,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { csvDay } from '@pixel-scientists/domain/platform';
import type { ReactNode } from 'react';

import type { ReportDefinitionList } from '../../contracts/index.ts';
import { loadReports } from '../api.ts';
import { formatDate, reportKindLabels } from '../format.ts';
import { insightPath } from '../paths.ts';
import { LinkButton } from '../parts.tsx';
import { InsightSections } from '../InsightSections.tsx';

type Row = ReportDefinitionList['reports'][number];

const columns: readonly Column<Row>[] = [
  {
    key: 'name',
    header: 'Name',
    rowHeader: true,
    sortable: true,
    cell: (row) => (
      <Link to={insightPath('report', { id: row.id })} className="font-medium underline">
        {row.name}
      </Link>
    ),
  },
  { key: 'kind', header: 'Kind', cell: (row) => reportKindLabels[row.kind] },
  { key: 'version', header: 'Version', align: 'end', cell: (row) => row.version },
  {
    key: 'updated',
    header: 'Last changed',
    sortable: true,
    cell: (row) => formatDate(row.updatedAt),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => (row.archivedAt === null ? 'In use' : <Tag>Archived</Tag>),
  },
];

function ReportTable({ reports, empty }: { reports: readonly Row[]; empty: ReactNode }) {
  const kinds = [...new Set(reports.map((row) => row.kind))];
  const timeZone = useTenantTimeZone();
  const view = useListView({
    list: 'insight_reports',
    noun: { one: 'report', other: 'reports' },
    fileName: 'reports',
    rows: reports,
    search: { label: 'Name', text: (row) => row.name },
    filters: [
      {
        key: 'kind',
        label: 'Kind',
        all: 'Every kind',
        options: kinds.map((kind) => ({ value: kind, label: reportKindLabels[kind] })),
        matches: (row, value) => row.kind === value,
      },
      {
        key: 'status',
        label: 'Status',
        all: 'In use or archived',
        options: [
          { value: 'in_use', label: 'In use' },
          { value: 'archived', label: 'Archived' },
        ],
        matches: (row, value) => (row.archivedAt === null) === (value === 'in_use'),
      },
    ],
    sorts: { name: (row) => row.name, updated: (row) => row.updatedAt },
    csv: [
      { header: 'Name', value: (row) => row.name },
      { header: 'Kind', value: (row) => reportKindLabels[row.kind] },
      { header: 'Version', value: (row) => row.version },
      { header: 'Last changed', value: (row) => csvDay(row.updatedAt, timeZone) },
      { header: 'Status', value: (row) => (row.archivedAt === null ? 'In use' : 'Archived') },
    ],
  });
  return (
    <>
      {reports.length > 0 && view.toolbar}
      <DataTable
        caption="Reports"
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(row) => row.id}
        sort={view.sort}
        onSortChange={view.onSortChange}
        empty={view.narrowed ? <p className="text-body text-muted">No reports match.</p> : empty}
      />
      {view.pager}
    </>
  );
}

export default function ReportListPage() {
  const canManage = useCan('insight.reports.manage');
  const { state, retry } = useLoad(loadReports);
  const create = (
    <LinkButton to={insightPath('report-new')} variant="primary">
      Create report
    </LinkButton>
  );
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Reports"
        description="Open a report to see its figures. An equality monitoring report counts its figures only when you run it, and always hides small numbers."
        actions={canManage ? create : undefined}
      >
        <InsightSections current="reports" />
      </PageHeader>
      <WhenLoaded state={state} label="Loading reports" retry={retry}>
        {({ reports }) => (
          <ReportTable
            reports={reports}
            empty={
              <p>
                {canManage
                  ? 'There are no reports yet. Choose "Create report" to make the first.'
                  : 'There are no reports yet. Ask someone who sets up reports to make one.'}
              </p>
            }
          />
        )}
      </WhenLoaded>
    </div>
  );
}
