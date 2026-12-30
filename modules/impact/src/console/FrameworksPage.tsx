// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Tag,
  useCan,
  useListView,
  useTenantTimeZone,
  useLoad,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { csvDay } from '@pixel-scientists/domain/platform';
import { useCallback, useState } from 'react';

import type { FrameworkList, FrameworkSummary } from '../contracts/index.ts';
import { loadFramework, loadFrameworks, loadSummary } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import { frameworkPath, NEW_FRAMEWORK_PATH } from './paths.ts';
import { ProgressSection } from './Progress.tsx';
import { ReportedSection } from './ReportedSection.tsx';
import { formatDay } from './words.ts';

type Row = FrameworkList['frameworks'][number];

/** The day a framework last changed, where the organisation is. */
function ChangedOn({ at }: { at: string }) {
  const tenantDay = useTenantDay();
  return <>{formatDay(tenantDay(at))}</>;
}

const columns: readonly Column<Row>[] = [
  {
    key: 'name',
    header: 'Framework',
    rowHeader: true,
    sortable: true,
    cell: (row) => (
      <span className="flex min-w-48 max-w-96 flex-col wrap-anywhere whitespace-normal">
        <Link to={frameworkPath(row.id)}>{row.name}</Link>
        {row.description !== '' && (
          <span className="text-sm font-normal text-muted">{row.description}</span>
        )}
      </span>
    ),
  },
  { key: 'outcomes', header: 'Outcomes', align: 'end', cell: (row) => row.outcomeCount },
  { key: 'indicators', header: 'Indicators', align: 'end', cell: (row) => row.indicatorCount },
  {
    key: 'status',
    header: 'Status',
    cell: (row) =>
      row.archivedAt === null ? <Tag tone="info">Active</Tag> : <Tag tone="neutral">Archived</Tag>,
  },
  {
    key: 'updated',
    header: 'Last changed',
    sortable: true,
    cell: (row) => <ChangedOn at={row.updatedAt} />,
  },
];

const statusOf = (row: Row) => (row.archivedAt === null ? 'Active' : 'Archived');

function FrameworkTable({ frameworks }: { frameworks: readonly Row[] }) {
  const timeZone = useTenantTimeZone();
  const view = useListView({
    list: 'impact_frameworks',
    noun: { one: 'framework', other: 'frameworks' },
    fileName: 'outcomes-frameworks',
    rows: frameworks,
    search: { label: 'Framework', text: (row) => `${row.name} ${row.description}` },
    filters: [
      {
        key: 'status',
        label: 'Status',
        all: 'Active or archived',
        options: [
          { value: 'active', label: 'Active' },
          { value: 'archived', label: 'Archived' },
        ],
        matches: (row, value) => (row.archivedAt === null) === (value === 'active'),
      },
    ],
    sorts: { name: (row) => row.name, updated: (row) => row.updatedAt },
    csv: [
      { header: 'Framework', value: (row) => row.name },
      { header: 'Description', value: (row) => row.description },
      { header: 'Outcomes', value: (row) => row.outcomeCount },
      { header: 'Indicators', value: (row) => row.indicatorCount },
      { header: 'Status', value: statusOf },
      { header: 'Last changed', value: (row) => csvDay(row.updatedAt, timeZone) },
    ],
  });
  return (
    <>
      {view.toolbar}
      <DataTable
        caption="Outcomes frameworks"
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(row) => row.id}
        sort={view.sort}
        onSortChange={view.onSortChange}
        empty={<p className="text-body text-muted">No frameworks match.</p>}
      />
      {view.pager}
    </>
  );
}

/** The framework and how it stands, for the top of the landing page. */
async function loadLead(frameworkId: string) {
  const [framework, summary] = await Promise.all([
    loadFramework(frameworkId),
    loadSummary(frameworkId),
  ]);
  return { framework, summary };
}

/**
 * The landing page leads with the framework last changed: progress against
 * its targets, and grantees' figures waiting to be accepted (#243).
 */
function Lead({ frameworkId }: { frameworkId: string }) {
  const { state, retry } = useLoad(loadLead, frameworkId);
  const canRecord = useCan('impact.results.manage');
  const [summary, setSummary] = useState<FrameworkSummary | null>(null);
  const accepted = useCallback(async () => {
    setSummary(await loadSummary(frameworkId));
  }, [frameworkId]);
  return (
    <WhenLoaded state={state} label="Loading progress" retry={retry}>
      {({ framework, summary: first }) => (
        <div className="flex flex-col gap-stack">
          <p className="text-body wrap-anywhere text-muted">
            Progress on <Link to={frameworkPath(framework.id)}>{framework.name}</Link>, the
            framework changed most recently.
          </p>
          <ProgressSection framework={framework} summary={summary ?? first} />
          <ReportedSection framework={framework} canChange={canRecord} accepted={accepted} />
        </div>
      )}
    </WhenLoaded>
  );
}

const leadOf = (frameworks: readonly Row[]): Row | undefined =>
  frameworks
    .filter((row) => row.archivedAt === null)
    .toSorted((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))[0];

function Frameworks() {
  const { state, retry } = useLoad(loadFrameworks);
  const manage = useCan('impact.frameworks.manage');
  return (
    <>
      <PageHeader
        title="Impact"
        description="An outcomes framework lists the changes you want your grants to make and the indicators that show them. Open one to set targets and record results."
        actions={
          manage && (
            <LinkButton to={NEW_FRAMEWORK_PATH} variant="primary">
              New framework
            </LinkButton>
          )
        }
      />
      <WhenLoaded state={state} label="Loading frameworks" retry={retry}>
        {({ frameworks }) =>
          frameworks.length === 0 ? (
            <EmptyState
              title="No outcomes frameworks yet"
              action={manage && <LinkButton to={NEW_FRAMEWORK_PATH}>Create a framework</LinkButton>}
            >
              <p>
                {manage
                  ? 'A framework lists the outcomes you want to see, such as people feeling less isolated, with an indicator for each. Create one, then set targets and record results against it.'
                  : 'Nothing has been set up yet. Ask someone who can set up outcomes to create a framework.'}
              </p>
            </EmptyState>
          ) : (
            <>
              {leadOf(frameworks) !== undefined && (
                <Lead frameworkId={leadOf(frameworks)?.id ?? ''} />
              )}
              <section aria-labelledby="impact-frameworks" className="flex flex-col gap-4">
                <h2
                  id="impact-frameworks"
                  className="text-lg font-semibold tracking-tight text-ink"
                >
                  All frameworks
                </h2>
                <FrameworkTable frameworks={frameworks} />
              </section>
            </>
          )
        }
      </WhenLoaded>
    </>
  );
}

/** The funder's outcomes frameworks, archived ones last. */
export default function FrameworksPage() {
  return (
    <Gate permission="impact.frameworks.read" title="Impact">
      <Frameworks />
    </Gate>
  );
}
