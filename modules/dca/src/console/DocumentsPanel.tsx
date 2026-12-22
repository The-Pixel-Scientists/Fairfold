// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  FormDialog,
  FormField,
  formatTime,
  Panel,
  useAction,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { fileTypeExtensions, fileTypes } from '@pixel-scientists/domain/files';
import { useState } from 'react';

import { dcaMessages } from '../contracts/index.ts';
import type { ProjectDocument } from '../contracts/index.ts';
import { ConfirmButton } from './ConfirmButton.tsx';
import { refuse, TextField } from './fields.tsx';
import { addDocument, documentHref, removeDocument, uploadFile } from './loaders.ts';
import { Nothing } from './parts.tsx';

/** The picker offers the types the server keeps; it checks each file again by its bytes. */
const accept = fileTypes.flatMap((type) => fileTypeExtensions[type]).join(',');

/** A file's name without its ending, to offer as a title. */
const titleFrom = (name: string): string => name.replace(/\.[a-z0-9]{1,5}$/i, '');

const size = (bytes: number): string =>
  bytes < 1_000_000
    ? `${String(Math.max(1, Math.round(bytes / 1000)))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;

interface Place {
  projectId: string;
  purchaseId?: string;
  contractId?: string;
}

function AddDialog({
  place,
  onClose,
  onAdded,
}: {
  place: Place;
  onClose: () => void;
  onAdded: (documents: ProjectDocument[]) => void;
}) {
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const form = useSubmit(['file', 'title'], async () => {
    if (file === null) refuse('file', 'Choose a file to add.');
    const stored = await uploadFile(file);
    const { documents } = await addDocument(place.projectId, {
      fileId: stored.id,
      title: title.trim() === '' ? refuse('title', dcaMessages.documentTitle) : title,
      purchaseId: place.purchaseId ?? null,
      contractId: place.contractId ?? null,
    });
    onAdded(documents);
  });
  return (
    <FormDialog
      title="Add a document"
      description="A PDF, a Word or Excel file, an OpenDocument file, or a JPEG or PNG image, up to 10 MB. It is checked for viruses before it is kept."
      submit={form.pending ? 'Adding…' : 'Add document'}
      form={form}
      onClose={onClose}
    >
      <FormField id="file" label="File" error={form.errorFor('file')}>
        <input
          id="file"
          type="file"
          accept={accept}
          className="text-body text-ink"
          onChange={(event) => {
            const chosen = event.currentTarget.files?.[0] ?? null;
            setFile(chosen);
            if (chosen !== null && title === '') setTitle(titleFrom(chosen.name));
          }}
        />
      </FormField>
      <TextField form={form} id="title" label="Title" value={title} onChange={setTitle} />
    </FormDialog>
  );
}

/** The documents kept with a project, or with one of its purchases or contracts. */
export function DocumentsPanel({
  place,
  documents: loaded,
  editable,
}: {
  place: Place;
  documents: readonly ProjectDocument[];
  /** False once the project is closed. */
  editable: boolean;
}) {
  const [documents, setDocuments] = useState(loaded);
  const [adding, setAdding] = useState(false);
  const canManage = useCan('dca.projects.manage') && editable;
  const action = useAction();
  const columns: readonly Column<ProjectDocument>[] = [
    {
      key: 'title',
      header: 'Document',
      rowHeader: true,
      cell: (document) => (
        <span className="block min-w-48 whitespace-normal">
          <a
            className="text-ink underline decoration-current/45 underline-offset-[0.22em]"
            href={documentHref(place.projectId, document.id)}
          >
            {document.title}
          </a>
          <span className="block text-sm font-normal text-muted">
            {document.fileName}, {size(document.bytes)}
          </span>
        </span>
      ),
    },
    {
      key: 'added',
      header: 'Added',
      cell: (document) => (
        <>
          {formatTime(document.addedAt)}
          <span className="block text-sm text-muted">
            {document.addedBy ?? 'Someone who has left'}
          </span>
        </>
      ),
    },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (document: ProjectDocument) => (
              <ConfirmButton
                label="Take out"
                about={document.title}
                title="Take out this document?"
                detail={`${document.title} is deleted. The history keeps a note that it was here.`}
                submit="Take out document"
                action={() => removeDocument(place.projectId, document.id)}
                onDone={(left) => {
                  setDocuments(left.documents);
                  action.say(`${document.title} taken out.`);
                }}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Documents"
      actions={
        canManage && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add a document
          </Button>
        )
      }
    >
      {action.said}
      <DataTable
        caption="Documents, newest first"
        captionHidden
        columns={columns}
        rows={documents}
        rowKey={(document) => document.id}
        empty={<Nothing>No documents yet.</Nothing>}
      />
      {adding && (
        <AddDialog
          place={place}
          onClose={() => {
            setAdding(false);
          }}
          onAdded={(kept) => {
            setAdding(false);
            setDocuments(kept);
            action.say('Document added.');
          }}
        />
      )}
    </Panel>
  );
}
