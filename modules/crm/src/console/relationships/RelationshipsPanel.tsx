// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record's relationships (issue 204): who is a trustee, member of staff or
// ambassador of an organisation, which organisations are partners or part of
// another, and who belongs to a network, with when each began and ended.
// Current links come first; ended ones stay, marked as ended. A member who
// manages records adds a link to an organisation, ends one or changes its
// dates, and adds a kind of their own.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  Dialog,
  FormField,
  Input,
  Link,
  LoadingState,
  Panel,
  Select,
  Tag,
  asProblem,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useRef, useState } from 'react';
import type { SubmitEvent } from 'react';

import {
  addRelationship,
  addRelationshipKind,
  changeRelationshipDates,
  listRelationships,
  relationshipFromKinds,
  relationshipKindInputSchema,
} from '../../contracts/index.ts';
import type {
  Relationship,
  RelationshipFromKind,
  RelationshipKind,
} from '../../contracts/index.ts';
import { search } from '../loaders.ts';
import { organisationPath, personPath } from '../paths.ts';
import { formatDay } from '../words.ts';
import { loadRelationshipKinds, useKindLabel } from './kinds.ts';

type PartyKind = 'person' | 'organisation';

const loadRelationships = (partyId: string) => call(listRelationships, { params: { partyId } });

const problemOf = (error: unknown): string =>
  asProblem(error)?.detail ?? 'Something went wrong. Try again.';

function datesWords(relationship: Relationship): string {
  const { startsOn, endsOn } = relationship;
  if (startsOn === null && endsOn === null) return 'No dates';
  if (endsOn === null) return `Since ${formatDay(startsOn ?? '')}`;
  if (startsOn === null) return `Until ${formatDay(endsOn)}`;
  return `${formatDay(startsOn)} to ${formatDay(endsOn)}`;
}

const fromWords: Record<RelationshipFromKind, string> = {
  person: 'People',
  organisation: 'Organisations',
  any: 'People and organisations',
};

/** Searches organisations and lets the member pick one. */
function ChooseOrganisation({
  except,
  onChoose,
}: {
  except: string;
  onChoose: (organisation: { id: string; label: string } | null) => void;
}) {
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<{ id: string; label: string }[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function find() {
    if (term.trim().length < 2) {
      setProblem('Enter at least 2 characters of a name or number.');
      return;
    }
    setProblem(null);
    try {
      const page = await search({ term, kinds: ['organisation'] });
      setFound(
        page.results
          .filter((row) => row.status === 'active' && row.id !== except)
          .map(({ id, label }) => ({ id, label })),
      );
    } catch (error) {
      setProblem(problemOf(error));
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <FormField
          id="relationshipSearch"
          label="Organisation"
          hint="A name, or a charity or company number."
          error={problem ?? undefined}
          className="w-full max-w-sm"
        >
          <Input
            type="search"
            autoComplete="off"
            value={term}
            onChange={(event) => {
              setTerm(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void find();
              }
            }}
          />
        </FormField>
        <Button onClick={() => void find()}>Find</Button>
      </div>
      {found !== null &&
        (found.length === 0 ? (
          <p className="text-body text-muted">No organisations match. Check the spelling.</p>
        ) : (
          <FormField id="relationshipOther" label="Choose the organisation">
            <Select
              value={chosen}
              onChange={(event) => {
                const id = event.currentTarget.value;
                setChosen(id);
                onChoose(found.find((row) => row.id === id) ?? null);
              }}
            >
              <option value="">Choose an organisation</option>
              {found.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label}
                </option>
              ))}
            </Select>
          </FormField>
        ))}
    </div>
  );
}

function AddForm({
  partyId,
  partyKind,
  kinds,
  onAdded,
  onCancel,
}: {
  partyId: string;
  partyKind: PartyKind;
  kinds: readonly RelationshipKind[];
  onAdded: (relationship: Relationship) => void;
  onCancel: () => void;
}) {
  const label = useKindLabel();
  const offered = kinds.filter(
    (kind) => !kind.archived && (kind.from === 'any' || kind.from === partyKind),
  );
  const [kind, setKind] = useState('');
  const [other, setOther] = useState<{ id: string; label: string } | null>(null);
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const key = useRef(crypto.randomUUID());

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (kind === '' || other === null) {
      setProblem(kind === '' ? 'Choose a kind of relationship.' : 'Choose the organisation.');
      return;
    }
    setPending(true);
    setProblem(null);
    try {
      const made = await call(
        addRelationship,
        {
          params: { partyId },
          body: {
            kind,
            organisationId: other.id,
            startsOn: startsOn === '' ? null : startsOn,
            endsOn: endsOn === '' ? null : endsOn,
          },
        },
        { idempotencyKey: key.current },
      );
      key.current = crypto.randomUUID();
      onAdded(made);
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      className="flex flex-col gap-4"
    >
      {problem !== null && (
        <p role="alert" className="font-medium text-danger">
          {problem}
        </p>
      )}
      <FormField id="relationshipKind" label="Kind of relationship">
        <Select
          value={kind}
          onChange={(event) => {
            setKind(event.currentTarget.value);
          }}
        >
          <option value="">Choose a kind</option>
          {offered.map((option) => (
            <option key={option.id} value={option.id}>
              {label(option)}
            </option>
          ))}
        </Select>
      </FormField>
      <ChooseOrganisation except={partyId} onChoose={setOther} />
      <div className="flex flex-wrap gap-4">
        <FormField id="relationshipStarts" label="Started" hint="Optional.">
          <Input
            type="date"
            value={startsOn}
            onChange={(event) => {
              setStartsOn(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField id="relationshipEnds" label="Ended" hint="Optional. Leave empty if it goes on.">
          <Input
            type="date"
            value={endsOn}
            onChange={(event) => {
              setEndsOn(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Add relationship
        </Button>
      </div>
    </form>
  );
}

function NewKindForm({
  onAdded,
  onCancel,
}: {
  onAdded: (kind: RelationshipKind) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [from, setFrom] = useState<RelationshipFromKind>('person');
  const [problem, setProblem] = useState<string | null>(null);
  const key = useRef(crypto.randomUUID());

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = relationshipKindInputSchema.safeParse({ label: name, from });
    if (!checked.success) {
      setProblem(checked.error.issues[0]?.message ?? 'Check the name.');
      return;
    }
    try {
      onAdded(
        await call(addRelationshipKind, { body: checked.data }, { idempotencyKey: key.current }),
      );
    } catch (error) {
      setProblem(problemOf(error));
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      className="flex flex-col gap-4"
    >
      <FormField
        id="kindName"
        label="Name"
        hint="Such as Volunteer or Founding member. It must not name a person."
        error={problem ?? undefined}
      >
        <Input
          value={name}
          autoComplete="off"
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id="kindFrom" label="Who can have it">
        <Select
          value={from}
          onChange={(event) => {
            setFrom(event.currentTarget.value as RelationshipFromKind);
          }}
        >
          {relationshipFromKinds.map((value) => (
            <option key={value} value={value}>
              {fromWords[value]}
            </option>
          ))}
        </Select>
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary">
          Add kind
        </Button>
      </div>
    </form>
  );
}

function Body({
  partyId,
  partyKind,
  initial,
  kinds: initialKinds,
}: {
  partyId: string;
  partyKind: PartyKind;
  initial: Relationship[];
  kinds: RelationshipKind[];
}) {
  const [rows, setRows] = useState(initial);
  const [kinds, setKinds] = useState(initialKinds);
  const [dialog, setDialog] = useState<'add' | 'kind' | null>(null);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const may = useCan('crm.records.manage');
  const label = useKindLabel();
  const kindOf = (relationship: Relationship) => {
    const known = kinds.find((kind) => kind.id === relationship.kind);
    return known === undefined ? relationship.kindLabel : label(known);
  };

  async function end(relationship: Relationship) {
    setProblem(null);
    const today = new Date().toISOString().slice(0, 10);
    try {
      const changed = await call(changeRelationshipDates, {
        params: { partyId, relationshipId: relationship.id },
        body: {
          startsOn:
            relationship.startsOn !== null && relationship.startsOn > today
              ? today
              : relationship.startsOn,
          endsOn: today,
        },
      });
      setRows((now) => now.map((row) => (row.id === changed.id ? changed : row)));
      setSaid(`Ended: ${kindOf(relationship)}, ${relationship.other.name ?? 'a record'}.`);
    } catch (error) {
      setProblem(problemOf(error));
    }
  }

  const columns: Column<Relationship>[] = [
    {
      key: 'other',
      header: 'With',
      rowHeader: true,
      cell: (row) => (
        <Link
          to={
            row.other.kind === 'organisation'
              ? organisationPath(row.other.id)
              : personPath(row.other.id)
          }
        >
          {row.other.name ?? 'A record no longer named'}
        </Link>
      ),
    },
    {
      key: 'kind',
      header: 'Relationship',
      cell: (row) => (row.side === 'from' ? `${kindOf(row)} of` : kindOf(row)),
    },
    { key: 'dates', header: 'Dates', cell: datesWords },
    {
      key: 'state',
      header: 'Now',
      cell: (row) =>
        row.current ? (
          <Tag tone="success">Current</Tag>
        ) : row.endsOn !== null ? (
          <Tag tone="neutral">Ended</Tag>
        ) : (
          <Tag tone="info">Not started</Tag>
        ),
    },
    ...(may
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Relationship) =>
              row.endsOn === null ? (
                <Button onClick={() => void end(row)}>
                  End
                  <span className="sr-only">
                    {' '}
                    {kindOf(row)} with {row.other.name ?? 'this record'}
                  </span>
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <>
      <p role="status" className="text-body text-ink empty:hidden">
        {said}
      </p>
      {problem !== null && (
        <p role="alert" className="font-medium text-danger">
          {problem}
        </p>
      )}
      <DataTable
        caption="Relationships of this record"
        captionHidden
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        empty={
          <p className="text-muted">
            No relationships yet. Record trustees, staff, partners, networks and more.
          </p>
        }
      />
      {may && (
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => {
              setDialog('add');
            }}
          >
            Add relationship
          </Button>
          <Button
            variant="quiet"
            onClick={() => {
              setDialog('kind');
            }}
          >
            Add a kind of your own
          </Button>
        </div>
      )}
      <Dialog
        open={dialog === 'add'}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        title="Add a relationship"
        description="A relationship is always with an organisation. It shows on both records."
      >
        {dialog === 'add' && (
          <AddForm
            partyId={partyId}
            partyKind={partyKind}
            kinds={kinds}
            onCancel={() => {
              setDialog(null);
            }}
            onAdded={(made) => {
              setDialog(null);
              setRows((now) => [made, ...now]);
              setSaid(`Added: ${kindOf(made)}, ${made.other.name ?? 'a record'}.`);
            }}
          />
        )}
      </Dialog>
      <Dialog
        open={dialog === 'kind'}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        title="Add a kind of relationship"
        description="Your own kinds sit beside Fairfold's, for every record."
      >
        {dialog === 'kind' && (
          <NewKindForm
            onCancel={() => {
              setDialog(null);
            }}
            onAdded={(kind) => {
              setKinds((now) => [...now, kind]);
              setDialog(null);
              setSaid(`Kind added: ${kind.label}.`);
            }}
          />
        )}
      </Dialog>
    </>
  );
}

const loadAll = async (partyId: string) => ({
  relationships: (await loadRelationships(partyId)).relationships,
  kinds: await loadRelationshipKinds(),
});

/** A person's or an organisation's relationships, both ways, with dates. */
export function RelationshipsPanel({
  partyId,
  partyKind,
}: {
  partyId: string;
  partyKind: PartyKind;
}) {
  const { state, retry } = useLoad(loadAll, partyId);
  return (
    <Panel title="Relationships">
      {state.status === 'loading' && <LoadingState label="Loading relationships" />}
      {state.status === 'failed' && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-body text-danger">{state.message}</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      )}
      {state.status === 'ready' && (
        <Body
          key={partyId}
          partyId={partyId}
          partyKind={partyKind}
          initial={state.value.relationships}
          kinds={state.value.kinds}
        />
      )}
    </Panel>
  );
}
