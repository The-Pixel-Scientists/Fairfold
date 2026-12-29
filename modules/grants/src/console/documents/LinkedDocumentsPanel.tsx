// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a programme's, grant's or organisation's page: links to the documents
// the funder keeps in its own store (SharePoint, Google Drive, a records
// system), and the files loaded from its earlier system. A member who may
// manage documents adds and removes links here. Nothing shows for a record
// with neither when the member could not add one.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  FormField,
  Input,
  Panel,
  Tag,
  useCan,
  useLoad,
  useTenantDay,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { addDocumentLink, removeDocumentLink } from '../../contracts/index.ts';
import type { DocumentList } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { historicFileHref, loadDocuments, recordFromKey, sizeText } from './words.ts';

export interface LinkedDocumentsProps {
  /** The record, as `programme:<id>`, `submission:<id>` or `organisation:<id>`. */
  readonly recordKey: string;
}

function AddLink({
  recordKey,
  hosts,
  onAdded,
  onCancel,
}: {
  recordKey: string;
  hosts: readonly string[];
  onAdded: (list: DocumentList) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [problems, setProblems] = useState<{ url?: string; label?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const id = recordKey.replace(':', '-');
  return (
    <form
      className="flex flex-col gap-4 rounded-md border border-divider p-4"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setProblems({});
        call(addDocumentLink, { body: { record: recordFromKey(recordKey), url, label } })
          .then((list) => {
            onAdded(list);
          })
          .catch((error: unknown) => {
            const problem = asProblem(error);
            const field = (name: string) =>
              problem?.errors.find((item) => item.field.endsWith(name))?.message;
            setProblems({
              url: field('url'),
              label: field('label'),
              form:
                field('url') === undefined && field('label') === undefined
                  ? (problem?.detail ?? 'The link could not be added. Try again.')
                  : undefined,
            });
            setBusy(false);
          });
      }}
    >
      {problems.form !== undefined && (
        <p role="alert" className="text-body text-danger">
          {problems.form}
        </p>
      )}
      <FormField
        id={`${id}-label`}
        label="What the document is"
        hint="Such as Signed grant agreement or Board paper, March 2025."
        error={problems.label}
      >
        <Input
          value={label}
          maxLength={200}
          onChange={(event) => {
            setLabel(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id={`${id}-url`}
        label="Address"
        hint={
          hosts.length === 0
            ? 'Paste the https:// link from your document store.'
            : `Paste the https:// link. Your organisation takes links on ${hosts.join(', ')}.`
        }
        error={problems.url}
      >
        <Input
          type="url"
          value={url}
          maxLength={2000}
          onChange={(event) => {
            setUrl(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={busy}>
          Add the link
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function DocumentsBody({
  recordKey,
  list,
  canManage,
  onChange,
}: {
  recordKey: string;
  list: DocumentList;
  canManage: boolean;
  onChange: (list: DocumentList) => void;
}) {
  const tenantDay = useTenantDay();
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState('');
  const empty = list.links.length === 0 && list.files.length === 0;
  return (
    <div className="flex flex-col gap-4">
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      {empty && !adding && (
        <p className="text-body text-muted">
          No documents yet. Link to a document in your own store, so it opens from here.
        </p>
      )}
      {list.links.length > 0 && (
        <ul className="flex flex-col divide-y divide-divider" aria-label="Linked documents">
          {list.links.map((link) => (
            <li key={link.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <span className="flex min-w-0 flex-col gap-0.5">
                <a
                  href={link.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="break-words"
                >
                  {link.label}
                </a>
                <span className="text-sm text-muted">
                  {link.host}, added {formatDate(tenantDay(link.addedAt))}
                  {link.addedBy.name !== null && ` by ${link.addedBy.name}`}
                </span>
              </span>
              {canManage && (
                <Button
                  aria-label={`Remove the link ${link.label}`}
                  onClick={() => {
                    setProblem('');
                    call(removeDocumentLink, { params: { linkId: link.id } })
                      .then(() => {
                        onChange({
                          ...list,
                          links: list.links.filter((item) => item.id !== link.id),
                        });
                      })
                      .catch((error: unknown) => {
                        setProblem(
                          asProblem(error)?.detail ?? 'The link could not be removed. Try again.',
                        );
                      });
                  }}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.files.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-ink">From your earlier system</h3>
          <ul className="flex flex-col divide-y divide-divider" aria-label="Historic files">
            {list.files.map((file) => (
              <li key={file.id} className="flex flex-col gap-0.5 py-2">
                <a href={historicFileHref(file.id)} className="break-words">
                  {file.label ?? file.fileName}
                </a>
                <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
                  {file.documentOn !== null && <span>{formatDate(file.documentOn)}</span>}
                  {file.label !== null && <span className="break-all">{file.fileName}</span>}
                  <span>{sizeText(file.sizeBytes)}</span>
                  <Tag tone="neutral">{file.importTitle}</Tag>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {canManage &&
        (adding ? (
          <AddLink
            recordKey={recordKey}
            hosts={list.hosts}
            onAdded={(next) => {
              onChange(next);
              setAdding(false);
            }}
            onCancel={() => {
              setAdding(false);
            }}
          />
        ) : (
          <div>
            <Button
              onClick={() => {
                setAdding(true);
              }}
            >
              Link a document
            </Button>
          </div>
        ))}
    </div>
  );
}

/** Linked documents and historic files for one record. */
export function LinkedDocumentsPanel({ recordKey }: LinkedDocumentsProps) {
  const canManage = useCan('grants.documents.manage');
  const { state } = useLoad(loadDocuments, recordKey);
  const [changed, setChanged] = useState<{ key: string; list: DocumentList } | null>(null);
  if (state.status !== 'ready') return null;
  const list = changed?.key === recordKey ? changed.list : state.value;
  if (!canManage && list.links.length === 0 && list.files.length === 0) return null;
  return (
    <Panel title="Documents">
      <DocumentsBody
        recordKey={recordKey}
        list={list}
        canManage={canManage}
        onChange={(next) => {
          setChanged({ key: recordKey, list: next });
        }}
      />
    </Panel>
  );
}
