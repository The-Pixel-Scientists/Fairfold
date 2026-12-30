// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The ids a record has elsewhere (ADR 0008, #216): a person's ORCID iD,
// linked to their page at orcid.org, and any id in another system, such as
// Salesforce or one the funder names itself (ADR 0067). Staff who manage records add and remove them; a person's
// ORCID iD is checked for its form and check digit before it is kept.
// Removing one asks first: an import finds its record again by this id, so
// without it the next import may add the record a second time.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  DataTable,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  Panel,
  Select,
  useCan,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { naming, topField } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addExternalReference,
  listExternalReferences,
  removeExternalReference,
} from '../contracts/index.ts';
import type { ExternalReference, ExternalSystem } from '../contracts/index.ts';
import { formatDay } from './words.ts';

export const systemWords: Record<ExternalSystem, string> = {
  orcid: 'ORCID iD',
  salesforce: 'Salesforce',
  twenty: 'Twenty',
  other: 'Another system',
};

const nameOf = ({ system, source }: Pick<ExternalReference, 'system' | 'source'>) =>
  source ?? systemWords[system];

/** What the select holds for one of the funder's own systems, so that no name can pass for a code. */
const OWN = 'own:';

const loadSources = async (partyId: string) =>
  (await call(listExternalReferences, { params: { partyId } })).sources;

const failed = (error: unknown) => asProblem(error)?.detail ?? 'Something went wrong. Try again.';

function AddForm({
  partyId,
  systems,
  onSaved,
  onCancel,
}: {
  partyId: string;
  systems: readonly ExternalSystem[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [picked, setPicked] = useState<string>(systems[0] ?? 'other');
  const source = picked.startsWith(OWN) ? picked.slice(OWN.length) : undefined;
  const system = source === undefined ? (picked as ExternalSystem) : 'other';
  // Without the list the form still takes an id from any other system.
  const { state } = useLoad(loadSources, partyId);
  const sources = state.status === 'ready' ? state.value : [];
  const [externalId, setExternalId] = useState('');
  const [url, setUrl] = useState('');
  const boxes: Readonly<Record<string, string>> = {
    externalId: `reference-id-${partyId}`,
    system: `reference-system-${partyId}`,
    source: `reference-system-${partyId}`,
    url: `reference-url-${partyId}`,
  };
  const boxOf = (field: string) => boxes[field] ?? field;
  const form = useSubmit(
    [boxOf('externalId'), boxOf('system'), boxOf('url')],
    naming(
      (field) => boxOf(topField(field)),
      async () => {
        await call(addExternalReference, {
          params: { partyId },
          body: {
            system,
            externalId,
            ...(source !== undefined && { source }),
            ...(system !== 'orcid' && url.trim() !== '' && { url: url.trim() }),
          },
        });
        onSaved();
      },
    ),
  );
  return (
    <form
      noValidate
      className="flex flex-col gap-4 rounded-md border border-divider bg-canvas p-4"
      onSubmit={form.onSubmit}
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id={boxOf('system')}
        label="Where the id comes from"
        error={form.errorFor(boxOf('system'))}
      >
        <Select
          value={picked}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
          }}
        >
          {systems
            .filter((each) => each !== 'other')
            .map((each) => (
              <option key={each} value={each}>
                {systemWords[each]}
              </option>
            ))}
          {sources.map((name) => (
            <option key={name} value={`${OWN}${name}`}>
              {name}
            </option>
          ))}
          <option value="other">{systemWords.other}</option>
        </Select>
      </FormField>
      <FormField
        id={boxOf('externalId')}
        error={form.errorFor(boxOf('externalId'))}
        label={system === 'orcid' ? 'ORCID iD' : 'Id'}
        hint={
          system === 'orcid'
            ? 'As orcid.org shows it, like 0000-0002-1825-0097. You can paste the whole address.'
            : 'As the other system shows it.'
        }
      >
        <Input
          value={externalId}
          onChange={(event) => {
            setExternalId(event.currentTarget.value);
          }}
        />
      </FormField>
      {system !== 'orcid' && (
        <FormField
          id={boxOf('url')}
          error={form.errorFor(boxOf('url'))}
          label="Link"
          optional
          hint="The record's address in the other system, starting https://."
        >
          <Input
            value={url}
            onChange={(event) => {
              setUrl(event.currentTarget.value);
            }}
          />
        </FormField>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" aria-disabled={form.pending || undefined}>
          Add the id
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export interface ExternalReferencesProps {
  partyId: string;
  kind: 'person' | 'organisation';
  references: readonly ExternalReference[];
  /**
   * Called with the words to say once a change is saved. The record's page
   * reads the record again, which draws this panel afresh, so the page is
   * what says them.
   */
  onChanged: (words: string) => void;
}

/** A record's ids elsewhere, with an ORCID iD first for a person. */
export function ExternalReferences({
  partyId,
  kind,
  references,
  onChanged,
}: ExternalReferencesProps) {
  const may = useCan('crm.records.manage');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ExternalReference | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const systems: readonly ExternalSystem[] =
    kind === 'person'
      ? ['orcid', 'salesforce', 'twenty', 'other']
      : ['salesforce', 'twenty', 'other'];
  const shown = [...references].sort(
    (a, b) => Number(b.system === 'orcid') - Number(a.system === 'orcid'),
  );
  const columns: Column<ExternalReference>[] = [
    {
      key: 'system',
      header: 'Where',
      rowHeader: true,
      cell: nameOf,
    },
    {
      key: 'id',
      header: 'Id',
      cell: (row) =>
        row.url === null ? (
          <span className="break-all">{row.externalId}</span>
        ) : (
          <a href={row.url} target="_blank" rel="noreferrer" className="break-all">
            {row.externalId} <span className="sr-only">(opens in a new tab)</span>
          </a>
        ),
    },
    { key: 'added', header: 'Added', cell: (row) => formatDay(row.addedAt) },
  ];
  if (may) {
    columns.push({
      key: 'remove',
      header: 'Change',
      cell: (row) => (
        <Button
          variant="dangerOutline"
          onClick={() => {
            setProblem(null);
            setRemoving(row);
          }}
        >
          Remove
          <span className="sr-only">
            {' '}
            {nameOf(row)} {row.externalId}
          </span>
        </Button>
      ),
    });
  }

  async function remove() {
    if (removing === null || pending) return;
    setPending(true);
    try {
      await call(removeExternalReference, { params: { partyId, referenceId: removing.id } });
      setRemoving(null);
      onChanged(`${nameOf(removing)} id ${removing.externalId} removed.`);
    } catch (error) {
      setProblem(failed(error));
    } finally {
      setPending(false);
    }
  }

  if (references.length === 0 && !may) return null;
  return (
    <Panel
      title={kind === 'person' ? 'ORCID and other ids' : 'Ids in other systems'}
      actions={
        may && !adding ? (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add an id
          </Button>
        ) : undefined
      }
    >
      <DataTable
        caption={
          kind === 'person' ? "This person's ids elsewhere" : "This organisation's ids elsewhere"
        }
        captionHidden
        columns={columns}
        rows={shown}
        rowKey={(row) => row.id}
        empty={
          <p className="text-muted">
            {kind === 'person'
              ? 'No ORCID iD or other id yet. Researchers and fellows often have an ORCID iD.'
              : 'No ids from other systems yet.'}
          </p>
        }
      />
      {adding && (
        <AddForm
          partyId={partyId}
          systems={systems}
          onCancel={() => {
            setAdding(false);
          }}
          onSaved={() => {
            setAdding(false);
            onChanged('Id added.');
          }}
        />
      )}
      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={
          removing === null
            ? 'Remove this id?'
            : `Remove the ${nameOf(removing)} id ${removing.externalId}?`
        }
        description="It comes off this record. An import from that system uses this id to find the record again, so without it the next import may add the record a second time."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setRemoving(null);
              }}
            >
              Keep the id
            </Button>
            <Button
              variant="danger"
              aria-disabled={pending || undefined}
              onClick={() => void remove()}
            >
              {pending ? 'Removing…' : 'Remove the id'}
            </Button>
          </>
        }
      >
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
      </Dialog>
    </Panel>
  );
}
