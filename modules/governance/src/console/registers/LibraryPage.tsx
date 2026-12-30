// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The policies in force, for anyone on the team: those they are asked to
// read come first.

import { call } from '@pixel-scientists/domain/api';
import {
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Tag,
  useLoad,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { getPolicyLibrary } from '../../contracts/index.ts';
import type { LibraryPolicy } from '../../contracts/index.ts';
import { Gate, Section } from '../Page.tsx';
import { GOVERNANCE_PATH, libraryPath } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import { formatDay } from '../words.ts';
import { plural } from './parts.tsx';

export const loadLibrary = () => call(getPolicyLibrary, {});

/** The day a policy was read, where the organisation is. */
function ReadOn({ at }: { at: string }) {
  const tenantDay = useTenantDay();
  return <>{formatDay(tenantDay(at))}</>;
}

const columns: readonly Column<LibraryPolicy>[] = [
  {
    key: 'title',
    header: 'Policy',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-prose wrap-anywhere whitespace-normal">
        <Link to={libraryPath(row.id)}>{row.title}</Link>
        {row.summary !== '' && (
          <span className="block text-sm font-normal text-muted">{row.summary}</span>
        )}
      </span>
    ),
  },
  { key: 'category', header: 'Category', cell: (row) => row.category },
  { key: 'from', header: 'In force from', cell: (row) => formatDay(row.effectiveOn) },
  {
    key: 'read',
    header: 'You',
    cell: (row) =>
      row.readAt !== null ? (
        <Tag tone="success">
          Read <ReadOn at={row.readAt} />
        </Tag>
      ) : row.asked ? (
        <Tag tone="warning">To read</Tag>
      ) : (
        <span className="text-muted">Not asked to</span>
      ),
  },
];

function Library() {
  const { state, retry } = useLoad(loadLibrary);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: 'Policies to read' }]}
        title="Policies to read"
        description="The policies in force. Open one to read it, then say that you have."
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading the policies" retry={retry}>
        {({ policies }) => {
          const waiting = policies.filter((row) => row.asked && row.readAt === null);
          if (policies.length === 0) {
            return (
              <EmptyState title="No policies in force yet">
                <p>They appear here once someone records their approval.</p>
              </EmptyState>
            );
          }
          return (
            <>
              <Notice
                tone={waiting.length === 0 ? 'success' : 'warning'}
                title={
                  waiting.length === 0
                    ? 'You have read everything you are asked to'
                    : `${plural(waiting.length, 'policy', 'policies')} for you to read`
                }
              >
                {waiting.length === 0
                  ? 'You will be asked again when a new version comes into force.'
                  : 'They come first in the list.'}
              </Notice>
              <Section title="Every policy in force">
                <DataTable
                  caption="Policies in force, those for you to read first"
                  captionHidden
                  columns={columns}
                  rows={[...waiting, ...policies.filter((row) => !waiting.includes(row))]}
                  rowKey={(row) => row.id}
                />
              </Section>
            </>
          );
        }}
      </WhenLoaded>
    </>
  );
}

export default function LibraryPage() {
  return (
    <Gate permission="governance.policies.read" title="Policies to read">
      <Library />
    </Gate>
  );
}
