// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  Link,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import { getDocumentHistory, updateDocument } from '../contracts/index.ts';
import type { DocumentKind, DocumentVersion, ProfileDocument } from '../contracts/index.ts';
import { EditDocumentDialog, NewVersionDialog } from './DocumentDialogs.tsx';
import { loadDocument } from './loaders.ts';
import { ConfirmDialog, Gate, None, Said, useParam } from './Page.tsx';
import { DOCUMENTS_PATH, PASSPORT_PATH, sharePath, versionFileHref } from './paths.ts';
import { documentStateWords, formatDay } from './words.ts';

type Going = ProfileDocument['sharedWith'][number];

const versionColumns = (documentId: string): readonly Column<DocumentVersion>[] => [
  { key: 'number', header: 'Version', rowHeader: true, cell: (row) => row.number },
  {
    key: 'file',
    header: 'File',
    cell: (row) =>
      row.file === null ? (
        <None words="File erased" />
      ) : (
        <span className="block max-w-80 min-w-40 wrap-anywhere whitespace-normal">
          <a
            href={versionFileHref(documentId, row.id)}
            className="break-words text-link underline underline-offset-4"
          >
            {row.file.name}
          </a>
        </span>
      ),
  },
  {
    key: 'approved',
    header: 'Approved',
    cell: (row) =>
      row.approvedOn === null ? <None words="Not given" /> : formatDay(row.approvedOn),
  },
  {
    key: 'expires',
    header: 'Good until',
    cell: (row) =>
      row.expiresOn === null ? <None words="No last day" /> : formatDay(row.expiresOn),
  },
  {
    key: 'added',
    header: 'Added',
    cell: (row) => `${formatDay(row.addedAt)}${row.addedBy === null ? '' : ` by ${row.addedBy}`}`,
  },
  {
    key: 'note',
    header: 'Note',
    cell: (row) =>
      row.note === null ? (
        <None words="No note" />
      ) : (
        <span className="block max-w-80 min-w-40 wrap-anywhere whitespace-normal">{row.note}</span>
      ),
  },
];

const goingColumns: readonly Column<Going>[] = [
  {
    key: 'funder',
    header: 'Funder',
    rowHeader: true,
    cell: (row) => <Link to={sharePath(row.shareId)}>{row.funder}</Link>,
  },
  { key: 'version', header: 'Version', align: 'end', cell: (row) => row.number },
  { key: 'at', header: 'Shared', cell: (row) => formatDay(row.at) },
];

function History({ documentId }: { documentId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getDocumentHistory, { params: { documentId }, query }),
    [documentId],
  );
  return <RecordHistory load={load} what="this document" />;
}

function ArchiveDialog({
  document,
  onClose,
  onSaved,
}: {
  document: ProfileDocument;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const { id, kindId, title, archived } = document;
  const opened = useOpened(document);
  return (
    <ConfirmDialog
      title={archived ? `Bring back ${title}?` : `Stop using ${title}?`}
      description={
        archived
          ? 'It can go in a share again, and you are reminded before it runs out.'
          : 'It can no longer go in a share, and nobody is reminded about it. Funders who have it keep it, and you can bring it back.'
      }
      submit={archived ? 'Bring back' : 'Stop using it'}
      action={async () => {
        await opened((options) =>
          call(
            updateDocument,
            { params: { documentId: id }, body: { kindId, title, archived: !archived } },
            options,
          ),
        );
        onSaved(archived ? 'Back in use.' : 'No longer in use.');
      }}
      onClose={onClose}
    />
  );
}

function Document({
  document,
  kinds,
  onSaved,
}: {
  document: ProfileDocument;
  kinds: readonly DocumentKind[];
  onSaved: (words: string) => void;
}) {
  const manage = useCan('passport.profile.manage');
  const [open, setOpen] = useState<'version' | 'edit' | 'archive' | null>(null);
  const close = () => {
    setOpen(null);
  };
  const saved = (words: string) => {
    close();
    onSaved(words);
  };
  const { archived, state, expiresOn } = document;
  const status = documentStateWords[state];
  return (
    <>
      {!archived && state !== 'current' && expiresOn !== null && (
        <Notice
          tone={state === 'run_out' ? 'danger' : 'warning'}
          title={
            state === 'run_out'
              ? `This ran out on ${formatDay(expiresOn)}`
              : `This runs out on ${formatDay(expiresOn)}`
          }
        >
          Add a newer version once you have one. Funders who already have this version keep it.
        </Notice>
      )}
      <Panel
        title="About this document"
        actions={
          manage && (
            <>
              {!archived && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setOpen('version');
                  }}
                >
                  Add a newer version
                </Button>
              )}
              <Button
                onClick={() => {
                  setOpen('edit');
                }}
              >
                Edit
              </Button>
              <Button
                onClick={() => {
                  setOpen('archive');
                }}
              >
                {archived ? 'Bring back' : 'Stop using'}
              </Button>
            </>
          )
        }
      >
        <SummaryList
          items={[
            { term: 'Kind', value: document.kindName },
            {
              term: 'Status',
              value: archived ? (
                <Tag>No longer in use</Tag>
              ) : (
                <Tag tone={status.tone}>{status.label}</Tag>
              ),
            },
            {
              term: 'Good until',
              value: expiresOn === null ? 'No last day' : formatDay(expiresOn),
            },
          ]}
        />
      </Panel>
      <Panel title="Versions">
        <DataTable
          caption="Every version, newest first"
          captionHidden
          columns={versionColumns(document.id)}
          rows={document.versions}
          rowKey={(row) => row.id}
        />
      </Panel>
      <Panel title="Who has it">
        <DataTable
          caption="Funders this has gone to"
          captionHidden
          columns={goingColumns}
          rows={document.sharedWith}
          rowKey={(row) => row.shareId}
          empty="It has not gone to any funder."
        />
      </Panel>
      <History documentId={document.id} />
      {open === 'version' && (
        <NewVersionDialog document={document} kinds={kinds} onClose={close} onSaved={saved} />
      )}
      {open === 'edit' && (
        <EditDocumentDialog document={document} kinds={kinds} onClose={close} onSaved={saved} />
      )}
      {open === 'archive' && <ArchiveDialog document={document} onClose={close} onSaved={saved} />}
    </>
  );
}

function Page() {
  const documentId = useParam('documentId');
  const { state, retry } = useLoad(loadDocument, documentId);
  const [notice, setNotice] = useState('');
  const title = state.status === 'ready' ? state.value.document.title : 'Document';
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Documents', to: DOCUMENTS_PATH },
          { label: title },
        ]}
      />
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading the document" retry={retry}>
        {({ document, kinds }) => (
          <Document
            document={document}
            kinds={kinds}
            onSaved={(words) => {
              setNotice(words);
              retry();
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function DocumentPage() {
  return (
    <Gate permission="passport.profile.read" title="Document">
      <Page />
    </Gate>
  );
}
