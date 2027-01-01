// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The systems a funder brings data from, by the funder's own names. A record
// keeps its reference under one, so a system in use is renamed, never removed.

import {
  importRoutes,
  MAX_IMPORT_SOURCES,
  type ImportSource,
} from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  DataTable,
  ErrorSummary,
  FormField,
  Input,
  Panel,
  useSubmit,
  SaidNotice,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';

import { callApi } from '../../api.ts';

const byName = (a: ImportSource, b: ImportSource) => a.name.localeCompare(b.name);

/** The form that names a new system, or gives one another name. */
function NameForm({
  editing,
  onSaved,
  onCancel,
}: {
  editing: ImportSource | null;
  onSaved: (source: ImportSource) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const opened = useOpened(editing && { updatedAt: editing.updatedAt ?? null });
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing !== null) field.current?.focus();
  }, [editing]);
  const form = useSubmit(['name'], async () => {
    const saved =
      editing === null
        ? await callApi(importRoutes.addImportSource, { body: { name } })
        : await opened((options) =>
            callApi(
              importRoutes.renameImportSource,
              { params: { sourceId: editing.id }, body: { name } },
              options,
            ),
          );
    setName('');
    onSaved(saved);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="name"
        label={editing === null ? 'Name of the system' : `New name for ${editing.name}`}
        hint={editing === null ? 'As your team knows it, such as Old grants database.' : undefined}
        error={form.errorFor('name')}
      >
        <Input
          ref={field}
          name="name"
          maxLength={60}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" aria-disabled={form.pending || undefined}>
          {editing === null ? 'Add system' : 'Save the name'}
        </Button>
        {editing !== null && (
          <Button variant="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

export function Systems({
  sources,
  onChange,
}: {
  sources: readonly ImportSource[];
  onChange: (next: ImportSource[]) => void;
}) {
  const [editing, setEditing] = useState<ImportSource | null>(null);
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  async function remove(source: ImportSource) {
    if (removing) return;
    setRemoving(true);
    setStatus('');
    setFailed(null);
    try {
      await callApi(importRoutes.removeImportSource, { params: { sourceId: source.id } });
      onChange(sources.filter(({ id }) => id !== source.id));
      setStatus(`${source.name} removed.`);
    } catch (error) {
      setFailed(asProblem(error)?.detail ?? 'The system was not removed. Try again.');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Panel title="Systems you bring data from">
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-body text-muted">
          Each record keeps its reference in the system it came from. That is how the next file
          finds it, whatever else has changed.
        </p>
        <DataTable
          caption="Named systems"
          captionHidden
          rows={sources}
          rowKey={({ id }) => id}
          empty={<p className="text-body text-muted">No system is named yet.</p>}
          columns={[
            { key: 'name', header: 'System', rowHeader: true, cell: ({ name }) => name },
            {
              key: 'used',
              header: 'In use',
              cell: ({ used }) => (used ? 'By a record, an import or a matching' : 'No'),
            },
            {
              key: 'actions',
              header: 'Actions',
              cell: (source) => (
                <div className="flex flex-wrap gap-2">
                  <Button
                    aria-label={`Rename ${source.name}`}
                    onClick={() => {
                      setStatus('');
                      setFailed(null);
                      setEditing(source);
                    }}
                  >
                    Rename
                  </Button>
                  {!source.used && (
                    <Button
                      aria-label={`Remove ${source.name}`}
                      aria-disabled={removing || undefined}
                      onClick={() => void remove(source)}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
        {failed !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {failed}
          </p>
        )}
        {editing === null && sources.length >= MAX_IMPORT_SOURCES ? (
          <p className="text-body text-muted">
            The list holds up to {MAX_IMPORT_SOURCES} systems. Remove one before you add another.
          </p>
        ) : (
          <NameForm
            key={editing?.id ?? 'new'}
            editing={editing}
            onCancel={() => {
              setEditing(null);
            }}
            onSaved={(saved) => {
              onChange([...sources.filter(({ id }) => id !== saved.id), saved].sort(byName));
              setStatus(editing === null ? `${saved.name} added.` : `Renamed to ${saved.name}.`);
              setEditing(null);
            }}
          />
        )}
        <SaidNotice>{status}</SaidNotice>
      </div>
    </Panel>
  );
}
