// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The files handed to the person who sent a request from the portal
// (migration 0467). A file is theirs to download the moment it is added, so
// adding one says whose it will be, and asks whoever adds it to have read it.

import { call, upload } from '@pixel-scientists/domain/api';
import { fileTypeExtensions } from '@pixel-scientists/domain/files';
import {
  Button,
  CheckboxGroup,
  DataTable,
  FormDialog,
  FormField,
  Panel,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { ConfirmDialog, refuseFields } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addRequestFile,
  listRequestFiles,
  MAX_REQUEST_FILES,
  removeRequestFile,
  REQUEST_FILE_DAYS,
  requestFileTypes,
} from '../../contracts/index.ts';
import type { RequestFile, RightsRequest } from '../../contracts/index.ts';
import { useRead, useZone } from '../hooks.ts';
import { Reading } from '../parts.tsx';
import { requestFilePath } from '../paths.ts';
import { formatDate, formatMoment } from '../words.ts';

const loadFiles = (requestId: string) =>
  call(listRequestFiles, { params: { requestId } }).then(({ files }) => files);

/** The picker offers the types the server keeps; it checks each file again by its bytes. */
const accept = requestFileTypes.flatMap((type) => fileTypeExtensions[type]).join(',');

const size = (bytes: number): string =>
  bytes < 1_000_000
    ? `${String(Math.max(1, Math.round(bytes / 1000)))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;

function AddDialog({
  requestId,
  who,
  onAdded,
  onClose,
}: {
  requestId: string;
  who: string;
  onAdded: (file: RequestFile) => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [checked, setChecked] = useState(false);
  const form = useSubmit(['file', 'checked'], async () => {
    if (file === null || !checked) {
      refuseFields([
        ...(file === null ? [{ field: 'file', message: 'Choose the file to hand over.' }] : []),
        ...(checked
          ? []
          : [{ field: 'checked', message: 'Read the file first, then tick the box.' }]),
      ]);
      return;
    }
    onAdded(await upload(addRequestFile, { params: { requestId } }, file));
  });
  return (
    <FormDialog
      title={`Hand ${who} a file`}
      description={`A Word document, PDF, spreadsheet or picture, up to 10 MB. We email them that a file is waiting, and they can download it for ${String(REQUEST_FILE_DAYS)} days once they confirm it is them.`}
      submit={form.pending ? 'Handing it over…' : 'Hand it over'}
      form={form}
      onClose={onClose}
    >
      <FormField id="file" label="File" error={form.errorFor('file') ?? form.errorFor('body')}>
        <input
          id="file"
          type="file"
          accept={accept}
          className="text-body text-ink"
          onChange={(event) => {
            setFile(event.currentTarget.files?.[0] ?? null);
          }}
        />
      </FormField>
      <CheckboxGroup
        id="checked"
        legend="Before you hand it over"
        options={[
          {
            value: 'yes',
            label: `I have read this file. It is about ${who}, and holds nothing about anybody else that they should not see.`,
          },
        ]}
        name="checked"
        values={checked ? ['yes'] : []}
        onValuesChange={(values) => {
          setChecked(values.length > 0);
        }}
        error={form.errorFor('checked')}
      />
    </FormDialog>
  );
}

const isIdentified = ({ identityCheck }: RightsRequest): boolean =>
  ['verified', 'not_needed'].includes(identityCheck);

function Files({
  request,
  person,
  files,
  adding,
  onAdding,
  onChange,
}: {
  request: RightsRequest;
  person: string | null;
  files: readonly RequestFile[];
  adding: boolean;
  onAdding: (adding: boolean) => void;
  onChange: (files: RequestFile[]) => void;
}) {
  const zone = useZone();
  const [removing, setRemoving] = useState<RequestFile | null>(null);
  const [said, setSaid] = useState('');
  const who = person ?? 'this person';
  const open = request.clock.state !== 'closed';
  const identified = isIdentified(request);
  const columns: readonly Column<RequestFile>[] = [
    {
      key: 'name',
      header: 'File',
      rowHeader: true,
      cell: (file) => (
        <span className="block min-w-40 whitespace-normal">
          <a
            className="text-accent underline underline-offset-2 [overflow-wrap:anywhere] hover:no-underline"
            href={requestFilePath(request.id, file.id)}
          >
            {file.name}
          </a>
          <span className="block text-sm font-normal text-muted">{size(file.bytes)}</span>
        </span>
      ),
    },
    { key: 'added', header: 'Handed over', cell: (file) => formatMoment(file.uploadedAt, zone) },
    {
      key: 'opened',
      header: 'They downloaded it',
      cell: (file) => (file.openedAt === null ? 'Not yet' : formatMoment(file.openedAt, zone)),
    },
    { key: 'until', header: 'There until', cell: (file) => formatDate(file.until) },
    {
      key: 'remove',
      header: 'Change',
      cell: (file) => (
        <Button
          variant="dangerOutline"
          onClick={() => {
            setRemoving(file);
          }}
        >
          Take back <span className="sr-only">{file.name}</span>
        </Button>
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      {files.length === 0 ? (
        <p className="text-body text-muted">
          {open
            ? 'Nothing yet. Once you have checked what you will send, hand it over here instead of emailing it. They confirm it is them before they download it.'
            : 'Nothing was handed over here.'}
        </p>
      ) : (
        <DataTable
          caption={`Files handed to ${who}`}
          captionHidden
          columns={columns}
          rows={[...files]}
          rowKey={({ id }) => id}
        />
      )}
      {open && !identified && (
        <p className="text-body text-ink">
          Check who they are and record it on this request before you hand them a file.
        </p>
      )}
      <p role="status" className="text-body font-medium text-ink empty:hidden">
        {said}
      </p>
      {adding && (
        <AddDialog
          requestId={request.id}
          who={who}
          onClose={() => {
            onAdding(false);
            setSaid('');
          }}
          onAdded={(file) => {
            onAdding(false);
            setSaid(`${file.name} is there for ${who} to download.`);
            onChange([...files, file]);
          }}
        />
      )}
      {removing !== null && (
        <ConfirmDialog
          title="Take this file back?"
          description={
            removing.openedAt === null
              ? `${removing.name} is deleted, and ${who} can no longer download it. They have not downloaded it yet.`
              : `${removing.name} is deleted, and ${who} can no longer download it. They already have a copy, from ${formatMoment(removing.openedAt, zone)}. If it held somebody else's data, record a breach.`
          }
          submit="Take it back"
          tone="danger"
          onClose={() => {
            setRemoving(null);
          }}
          action={async () => {
            await call(removeRequestFile, {
              params: { requestId: request.id, fileId: removing.id },
            });
            setRemoving(null);
            setSaid(`${removing.name} is deleted.`);
            onChange(files.filter(({ id }) => id !== removing.id));
          }}
        />
      )}
    </div>
  );
}

/** What the funder has handed over for the person to download on the portal. */
export function FilesPanel({ request, person }: { request: RightsRequest; person: string | null }) {
  const { state, reload, set } = useRead(loadFiles, request.id);
  const [adding, setAdding] = useState(false);
  const room = state.status === 'ready' && state.value.length < MAX_REQUEST_FILES;
  return (
    <Panel
      title="Files for them to download"
      actions={
        room &&
        request.clock.state !== 'closed' &&
        isIdentified(request) && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Hand over a file
          </Button>
        )
      }
    >
      <Reading state={state} label="Loading files" retry={reload} inline>
        {(files) => (
          <Files
            request={request}
            person={person}
            files={files}
            adding={adding}
            onAdding={setAdding}
            onChange={set}
          />
        )}
      </Reading>
    </Panel>
  );
}
