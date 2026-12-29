// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Tag,
  useCan,
  useListView,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { documentStates } from '../contracts/index.ts';
import type { DocumentKind, DocumentSummary } from '../contracts/index.ts';
import { NewDocumentDialog } from './DocumentDialogs.tsx';
import { loadDocuments } from './loaders.ts';
import { Gate, LinkButton, None, RowButton } from './Page.tsx';
import { documentPath, PASSPORT_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { documentStateWords, formatDay } from './words.ts';

const day = (value: string | null, words: string) =>
  value === null ? <None words={words} /> : formatDay(value);

const columns: readonly Column<DocumentSummary>[] = [
  {
    key: 'title',
    header: 'Document',
    rowHeader: true,
    sortable: true,
    cell: (row) => (
      <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
        <Link to={documentPath(row.id)}>{row.title}</Link>
      </span>
    ),
  },
  {
    key: 'kind',
    header: 'Kind',
    sortable: true,
    cell: (row) => (
      <span className="block max-w-64 min-w-24 wrap-anywhere whitespace-normal">
        {row.kindName}
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Status',
    cell: (row) =>
      row.archived ? (
        <Tag>No longer in use</Tag>
      ) : (
        <Tag tone={documentStateWords[row.state].tone}>{documentStateWords[row.state].label}</Tag>
      ),
  },
  {
    key: 'approved',
    header: 'Approved',
    sortable: true,
    cell: (row) => day(row.approvedOn, 'Not given'),
  },
  {
    key: 'expires',
    header: 'Good until',
    sortable: true,
    cell: (row) => day(row.expiresOn, 'No last day'),
  },
  { key: 'version', header: 'Version', align: 'end', cell: (row) => row.number },
];

function Documents({
  documents,
  kinds,
}: {
  documents: readonly DocumentSummary[];
  kinds: readonly DocumentKind[];
}) {
  const navigate = useNavigate();
  const manage = useCan('passport.profile.manage');
  const [adding, setAdding] = useState<{ kindId?: string } | null>(null);
  const missing = kinds.filter(
    ({ id, needed, archived }) =>
      needed && !archived && !documents.some((held) => held.kindId === id && !held.archived),
  );
  const view = useListView({
    list: 'profile_documents',
    noun: { one: 'document', other: 'documents' },
    rows: documents,
    search: { label: 'Document', text: ({ title, kindName }) => `${title} ${kindName}` },
    filters: [
      {
        key: 'status',
        label: 'Status',
        all: 'Every status',
        options: [
          ...documentStates.map((state) => ({
            value: state,
            label: documentStateWords[state].label,
          })),
          { value: 'archived', label: 'No longer in use' },
        ],
        matches: (row, value) =>
          value === 'archived' ? row.archived : !row.archived && row.state === value,
      },
      {
        key: 'kind',
        label: 'Kind',
        all: 'Every kind',
        options: kinds.map(({ id, name }) => ({ value: id, label: name })),
        matches: (row, value) => row.kindId === value,
      },
    ],
    sorts: {
      title: (row) => row.title,
      kind: (row) => row.kindName,
      approved: (row) => row.approvedOn ?? '',
      expires: (row) => row.expiresOn ?? '9999',
    },
    csv: [
      { header: 'Document', value: (row) => row.title },
      { header: 'Kind', value: (row) => row.kindName },
      {
        header: 'Status',
        value: (row) => (row.archived ? 'No longer in use' : documentStateWords[row.state].label),
      },
      { header: 'Approved', value: (row) => row.approvedOn ?? '' },
      { header: 'Good until', value: (row) => row.expiresOn ?? '' },
      { header: 'Version', value: (row) => row.number },
    ],
  });
  return (
    <div className="flex flex-col gap-4">
      {missing.length > 0 && (
        <Notice tone="warning" title="Funders usually ask for these, and there are none here">
          <ul className="flex flex-wrap gap-x-6 gap-y-1">
            {missing.map(({ id, name }) => (
              <li key={id}>
                {name}
                {manage && (
                  <>
                    {' '}
                    <RowButton
                      about={name}
                      onClick={() => {
                        setAdding({ kindId: id });
                      }}
                    >
                      Add
                    </RowButton>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {manage && (
        <div>
          <Button
            variant="primary"
            onClick={() => {
              setAdding({});
            }}
          >
            Add a document
          </Button>
        </div>
      )}
      {documents.length === 0 ? (
        <EmptyState title="No documents yet">
          <p>
            Add your governing document, accounts and policies. Each keeps every version it has had,
            and you are reminded before one runs out.
          </p>
        </EmptyState>
      ) : (
        <>
          {view.toolbar}
          <DataTable
            caption="Documents"
            captionHidden
            columns={columns}
            rows={view.rows}
            rowKey={(row) => row.id}
            sort={view.sort}
            onSortChange={view.onSortChange}
            empty="No documents match. Try other words, or clear the filters."
          />
          {view.pager}
        </>
      )}
      {adding !== null && (
        <NewDocumentDialog
          kinds={kinds}
          {...adding}
          onClose={() => {
            setAdding(null);
          }}
          onAdded={({ id }) => {
            setAdding(null);
            navigate(documentPath(id));
          }}
        />
      )}
    </div>
  );
}

function Page() {
  const { state, retry } = useLoad(loadDocuments);
  return (
    <>
      <PageHeader
        title="Documents"
        description="Your policies, accounts and certificates, with when each runs out. A funder gets one only when you put it in a share."
        breadcrumbs={[{ label: 'Organisation Profile', to: PASSPORT_PATH }, { label: 'Documents' }]}
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading documents" retry={retry}>
        {({ profile, kinds }) =>
          profile.details === null ? (
            <EmptyState
              title="There is no profile yet"
              action={<LinkButton to={PASSPORT_PATH}>Go to the overview</LinkButton>}
            >
              <p>Start your organisation&apos;s profile first, then add its documents.</p>
            </EmptyState>
          ) : (
            <Documents documents={profile.documents} kinds={kinds} />
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function DocumentsPage() {
  return (
    <Gate permission="passport.profile.read" title="Documents">
      <Page />
    </Gate>
  );
}
