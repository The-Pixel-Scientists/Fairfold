// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files kept on a case. Each is scanned as it arrives, and opening one is
// recorded.

import { apiBasePath, call, upload } from '@pixel-scientists/domain/api';
import type { FileView } from '@pixel-scientists/domain/files';
import {
  asProblem,
  Button,
  DataTable,
  EmptyState,
  FormField,
  useFormFieldControl,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  addCaseDocument,
  isLive,
  removeCaseDocument,
  uploadCaseFile,
} from '../../contracts/index.ts';
import type { CaseDocument } from '../../contracts/index.ts';
import { lastField, naming, refuse } from '../forms.ts';
import { ConfirmDialog, FormDialog, nameOf, RowButton, SelectBox, TextBox } from '../Page.tsx';
import { formatMoment, labelOf, offered } from '../words.ts';
import type { PartProps } from './CasePage.tsx';

const NOT_SENT = 'The file was not added. Check your connection and try again.';

const fileHref = (caseId: string, documentId: string) =>
  `${apiBasePath}/console/cases/${caseId}/documents/${documentId}/file`;

function AddDialog({ record, choices, onChanged, onClose }: PartProps & { onClose: () => void }) {
  const [file, setFile] = useState<FileView | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('');
  const form = useSubmit(
    ['fileId', 'title', 'kind'],
    naming(lastField, async () => {
      if (file === null) {
        refuse([
          {
            field: 'body.fileId',
            message: sending ? 'Wait for the file to finish.' : 'Choose a file.',
          },
        ]);
        return;
      }
      onChanged(
        await call(addCaseDocument, {
          params: { caseId: record.id },
          body: { fileId: file.id, title, kind },
        }),
      );
      onClose();
    }),
  );
  async function add(chosen: File) {
    setProblem(undefined);
    setFile(null);
    setSending(true);
    try {
      const stored = await upload(uploadCaseFile, { params: { caseId: record.id } }, chosen);
      setFile(stored);
      setTitle((now) => (now === '' ? stored.name.replace(/\.[^.]+$/, '') : now));
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? NOT_SENT);
    } finally {
      setSending(false);
    }
  }
  return (
    <FormDialog title="Add a document" submit="Add document" form={form} onClose={onClose}>
      <FormField
        id="fileId"
        label="File"
        hint={
          sending
            ? 'Uploading, and checking it for viruses.'
            : file === null
              ? 'A PDF, a picture or an Office file, up to 10 MB.'
              : `${file.name} is ready to add.`
        }
        error={problem ?? form.errorFor('fileId')}
      >
        <FileBox
          disabled={sending}
          onFile={(chosen) => {
            void add(chosen);
          }}
        />
      </FormField>
      <TextBox
        id="title"
        label="Name"
        value={title}
        error={form.errorFor('title')}
        onChange={setTitle}
      />
      <SelectBox
        id="kind"
        label="Kind"
        value={kind}
        none="Choose one"
        options={offered(choices.lists, 'documentKinds').map(({ code, label }) => ({
          value: code,
          label,
        }))}
        error={form.errorFor('kind')}
        onChange={setKind}
      />
    </FormDialog>
  );
}

function FileBox({ disabled, onFile }: { disabled: boolean; onFile: (file: File) => void }) {
  const control = useFormFieldControl();
  return (
    <input
      {...control}
      type="file"
      disabled={disabled}
      className="text-body text-ink"
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        if (file !== undefined) onFile(file);
      }}
    />
  );
}

export function Documents(part: PartProps) {
  const { record, choices, reload } = part;
  const zone = useTenantTimeZone();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CaseDocument | null>(null);
  const add = record.can.work && isLive(record.state) && (
    <Button
      variant="primary"
      onClick={() => {
        setAdding(true);
      }}
    >
      Add a document
    </Button>
  );
  const columns: readonly Column<CaseDocument>[] = [
    {
      key: 'title',
      header: 'Document',
      rowHeader: true,
      cell: (row) =>
        row.file === null ? (
          <span className="flex flex-col whitespace-normal">
            {row.title}
            <span className="text-sm font-normal text-muted">
              The file has gone, or is held back by a virus check
            </span>
          </span>
        ) : (
          <a
            href={fileHref(record.id, row.id)}
            className="block min-w-40 whitespace-normal text-accent underline underline-offset-2 hover:no-underline"
          >
            {row.title}
          </a>
        ),
    },
    {
      key: 'kind',
      header: 'Kind',
      cell: (row) => labelOf(choices.lists, 'documentKinds', row.kind),
    },
    { key: 'by', header: 'Added by', cell: (row) => nameOf(row.addedBy) },
    { key: 'at', header: 'Added', cell: (row) => formatMoment(row.addedAt, zone) },
    ...(record.can.work
      ? [
          {
            key: 'remove',
            header: 'Remove',
            cell: (row: CaseDocument) => (
              <RowButton
                label="Remove"
                target={row.title}
                removes
                onClick={() => {
                  setRemoving(row);
                }}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      {record.documents.length === 0 ? (
        <EmptyState title="No documents yet" action={add}>
          <p>Add a consent form, a letter or a report, so it is not in someone’s inbox.</p>
        </EmptyState>
      ) : (
        <>
          {add && <div>{add}</div>}
          <DataTable
            caption="Documents on this case, newest first"
            captionHidden
            columns={columns}
            rows={record.documents}
            rowKey={(row) => row.id}
          />
        </>
      )}
      {adding && (
        <AddDialog
          {...part}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
      {removing !== null && (
        <ConfirmDialog
          title={`Remove ${removing.title}?`}
          description="The file is deleted and cannot be brought back. That it was here, and who removed it, stays in the history."
          submit="Remove it"
          action={async () => {
            await call(removeCaseDocument, {
              params: { caseId: record.id, documentId: removing.id },
            });
            await reload();
            setRemoving(null);
          }}
          onClose={() => {
            setRemoving(null);
          }}
        />
      )}
    </div>
  );
}
