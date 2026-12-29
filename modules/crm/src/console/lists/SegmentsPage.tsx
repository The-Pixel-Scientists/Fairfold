// SPDX-License-Identifier: AGPL-3.0-or-later

import { EmptyState, Link, PageHeader, Tag, useCan, useNavigate } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { Needs } from '../Needs.tsx';
import { usePaged } from '../paged.ts';
import { PagedTable } from '../PagedTable.tsx';
import { segmentPath } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import { loadSegments } from './api.ts';
import { SegmentBuilder } from './SegmentBuilder.tsx';

type Summary = Awaited<ReturnType<typeof loadSegments>>['items'][number];

function Segments() {
  const paged = usePaged(loadSegments, null);
  const canManage = useCan('crm.segments.manage');
  const navigate = useNavigate();
  const columns: readonly Column<Summary>[] = [
    {
      key: 'name',
      header: 'Name',
      rowHeader: true,
      cell: (segment) => (
        <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
          <Link to={segmentPath(segment.id)}>{segment.name}</Link>
        </span>
      ),
    },
    { key: 'version', header: 'Version', align: 'end', cell: (segment) => String(segment.version) },
    {
      key: 'status',
      header: 'Status',
      cell: (segment) => (
        <Tag tone={segment.archivedAt === null ? 'success' : 'neutral'}>
          {segment.archivedAt === null ? 'In use' : 'Archived'}
        </Tag>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Segments"
        description="A segment is a saved filter. Its members are worked out each time you open it, so they stay current. CRM sends nothing to a segment; a mailing can go to one, and only to people who agreed."
      >
        <SectionNav />
      </PageHeader>
      <PagedTable
        paged={paged}
        label="Loading segments"
        caption="Segments"
        columns={columns}
        rowKey={(segment) => segment.id}
        empty={
          <EmptyState title="No segments yet">
            <p>
              {canManage
                ? 'Build a segment below to save a filter you use often.'
                : 'Segments that staff save appear here.'}
            </p>
          </EmptyState>
        }
      />
      {canManage && (
        <SegmentBuilder
          onSaved={({ id }) => {
            navigate(segmentPath(id));
          }}
        />
      )}
    </div>
  );
}

/** The funder's saved segments, and a builder for members who manage them. */
export default function SegmentsPage() {
  return (
    <Needs permission="crm.records.read">
      <Segments />
    </Needs>
  );
}
