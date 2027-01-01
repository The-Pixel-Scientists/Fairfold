// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Adding a document, adding a newer version of one, and changing what one is
// called or when it runs out. The file is uploaded and scanned as soon as it
// is chosen, and becomes part of the profile only when the form is saved.

import { call } from '@pixel-scientists/domain/api';
import type { FileView } from '@pixel-scientists/domain/files';
import {
  Checkbox,
  DateInput,
  FormField,
  Input,
  Select,
  Textarea,
  useSubmit,
} from '@pixel-scientists/ui';
import { AddFile, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addDocument,
  addDocumentVersion,
  passportMessages,
  setVersionExpiry,
  updateDocument,
} from '../contracts/index.ts';
import type { DocumentKind, ProfileDocument } from '../contracts/index.ts';
import { sendProfileFile } from './loaders.ts';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { refuse } from './refuse.ts';
import { count } from './words.ts';

interface DialogProps {
  onClose: () => void;
}

const lasting = (kind: DocumentKind | undefined) =>
  kind === undefined || kind.lastsMonths === null
    ? 'Leave it empty if it has no last day.'
    : `Leave it empty to have it run out ${count(kind.lastsMonths, 'month')} after it was approved, as this kind usually does.`;

function KindChoice({
  kinds,
  value,
  onChange,
  error,
}: {
  kinds: readonly DocumentKind[];
  value: string;
  onChange: (kindId: string) => void;
  error: string | undefined;
}) {
  const guidance = kinds.find(({ id }) => id === value)?.guidance ?? null;
  return (
    <FormField
      id="kindId"
      label="Kind of document"
      {...(guidance === null ? {} : { hint: guidance })}
      error={error}
    >
      <Select
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        <option value="" disabled>
          Choose one
        </option>
        {kinds
          .filter(({ id, archived }) => !archived || id === value)
          .map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
      </Select>
    </FormField>
  );
}

/** A version's file and dates, for a new document and for a newer version of one. */
function useVersion() {
  const [file, setFile] = useState<FileView | null>(null);
  const [approvedOn, setApprovedOn] = useState<string | null>(null);
  const [expiresOn, setExpiresOn] = useState<string | null>(null);
  const [neverExpires, setNeverExpires] = useState(false);
  const [note, setNote] = useState('');
  return {
    file,
    body: () => {
      if (file === null) refuse([{ field: 'fileId', message: passportMessages.file }]);
      return {
        fileId: file.id,
        approvedOn,
        expiresOn: neverExpires ? null : expiresOn,
        neverExpires,
        note,
      };
    },
    fields: (errorFor: (field: string) => string | undefined, kind: DocumentKind | undefined) => (
      <>
        <div id="fileId" tabIndex={-1} className="flex flex-col gap-1">
          {file !== null && (
            <p role="status" className="text-body text-ink">
              Added: {file.name}
            </p>
          )}
          <AddFile
            label={file === null ? 'File' : 'Use a different file'}
            hint="A PDF, Word, Excel or image file, up to 10 MB."
            send={sendProfileFile}
            onAdded={setFile}
          />
          {errorFor('fileId') !== undefined && (
            <p className="text-body font-medium text-danger">{errorFor('fileId')}</p>
          )}
        </div>
        <DateInput
          legend="When it was approved (optional)"
          id="approvedOn"
          hint="The day your board agreed it, or the date on it."
          error={errorFor('approvedOn')}
          value={approvedOn}
          onChange={setApprovedOn}
        />
        <Checkbox
          label="It never runs out"
          checked={neverExpires}
          onCheckedChange={setNeverExpires}
        />
        {!neverExpires && (
          <DateInput
            legend="Last day it is good for (optional)"
            id="expiresOn"
            hint={lasting(kind)}
            error={errorFor('expiresOn')}
            value={expiresOn}
            onChange={setExpiresOn}
          />
        )}
        <FormField
          id="note"
          label="Note"
          hint="For your own organisation. Funders never see it."
          optional
          error={errorFor('note')}
        >
          <Textarea
            rows={2}
            value={note}
            onChange={(event) => {
              setNote(event.currentTarget.value);
            }}
          />
        </FormField>
      </>
    ),
  };
}

const VERSION_FIELDS = ['fileId', 'approvedOn', 'expiresOn', 'note'];

export function NewDocumentDialog({
  kinds,
  kindId: first = '',
  onClose,
  onAdded,
}: DialogProps & {
  kinds: readonly DocumentKind[];
  kindId?: string;
  onAdded: (document: ProfileDocument) => void;
}) {
  const nameOf = (id: string) => kinds.find((kind) => kind.id === id)?.name ?? '';
  const [kindId, setKindId] = useState(first);
  const [title, setTitle] = useState(nameOf(first));
  const version = useVersion();
  const form = useSubmit(
    ['kindId', 'title', ...VERSION_FIELDS],
    naming(topField, async () => {
      if (kindId === '') refuse([{ field: 'kindId', message: passportMessages.kind }]);
      onAdded(await call(addDocument, { body: { kindId, title, ...version.body() } }));
    }),
  );
  return (
    <FormDialog title="Add a document" submit="Save document" form={form} onClose={onClose}>
      <KindChoice
        kinds={kinds}
        value={kindId}
        onChange={(id) => {
          // The kind's name is a good title until somebody types a better one.
          if (title === '' || title === nameOf(kindId)) setTitle(nameOf(id));
          setKindId(id);
        }}
        error={form.errorFor('kindId')}
      />
      <FormField
        id="title"
        label="Title"
        hint="What funders see it called."
        error={form.errorFor('title')}
      >
        <Input
          value={title}
          autoComplete="off"
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
        />
      </FormField>
      {version.fields(
        form.errorFor,
        kinds.find(({ id }) => id === kindId),
      )}
    </FormDialog>
  );
}

export function NewVersionDialog({
  document,
  kinds,
  onClose,
  onSaved,
}: DialogProps & {
  document: ProfileDocument;
  kinds: readonly DocumentKind[];
  onSaved: (words: string) => void;
}) {
  const version = useVersion();
  const form = useSubmit(
    VERSION_FIELDS,
    naming(topField, async () => {
      await call(addDocumentVersion, {
        params: { documentId: document.id },
        body: version.body(),
      });
      onSaved('Newer version added. It is the one funders get from now on.');
    }),
  );
  return (
    <FormDialog
      title={`Add a newer version of ${document.title}`}
      description="Earlier versions stay here, and funders who have one keep it."
      submit="Save version"
      form={form}
      onClose={onClose}
    >
      {version.fields(
        form.errorFor,
        kinds.find(({ id }) => id === document.kindId),
      )}
    </FormDialog>
  );
}

export function EditDocumentDialog({
  document,
  kinds,
  onClose,
  onSaved,
}: DialogProps & {
  document: ProfileDocument;
  kinds: readonly DocumentKind[];
  onSaved: (words: string) => void;
}) {
  const [kindId, setKindId] = useState(document.kindId);
  const [title, setTitle] = useState(document.title);
  const [expiresOn, setExpiresOn] = useState(document.expiresOn);
  const inUse = ({ versions }: ProfileDocument) =>
    versions.find(({ id }) => id === document.versionId);
  const opened = useOpened(document);
  const openedVersion = useOpened(inUse(document));
  const form = useSubmit(
    ['kindId', 'title', 'expiresOn'],
    naming(topField, async () => {
      const params = { documentId: document.id };
      // The day first: it is the part that can be refused.
      if (expiresOn !== document.expiresOn) {
        await openedVersion(async (options) =>
          inUse(
            await call(
              setVersionExpiry,
              { params: { ...params, versionId: document.versionId }, body: { expiresOn } },
              options,
            ),
          ),
        );
      }
      await opened((options) =>
        call(
          updateDocument,
          { params, body: { kindId, title, archived: document.archived } },
          options,
        ),
      );
      onSaved('Document saved.');
    }),
  );
  return (
    <FormDialog
      title={`Edit ${document.title}`}
      submit="Save document"
      form={form}
      onClose={onClose}
    >
      <KindChoice
        kinds={kinds}
        value={kindId}
        onChange={setKindId}
        error={form.errorFor('kindId')}
      />
      <FormField id="title" label="Title" error={form.errorFor('title')}>
        <Input
          value={title}
          autoComplete="off"
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
        />
      </FormField>
      <DateInput
        legend="Last day the version in use is good for (optional)"
        id="expiresOn"
        hint="Leave it empty if it has no last day."
        error={form.errorFor('expiresOn')}
        value={expiresOn}
        onChange={setExpiresOn}
      />
    </FormDialog>
  );
}
