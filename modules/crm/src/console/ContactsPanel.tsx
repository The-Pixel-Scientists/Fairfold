// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An organisation's contacts: the people who may act for it in the
// applicant portal (issue 268). A member who edits records finds a person
// and makes them a contact, or takes a contact's access away after a
// question that says it ends at once. Ending keeps the link in the record's
// history; nothing is deleted. The day sent is the funder's own today, never
// before the link began, as the API refuses an end before the start.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import { addRelationship, endRelationship } from '@pixel-scientists/party/contracts';
import type { ConsoleOrganisation } from '@pixel-scientists/party/contracts';
import {
  Button,
  DataTable,
  Dialog,
  FormField,
  Input,
  Link,
  Panel,
  Select,
  asProblem,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useRef, useState } from 'react';
import type { SubmitEvent } from 'react';

import { search } from './loaders.ts';
import { personPath } from './paths.ts';
import { personName } from './words.ts';

type Contact = ConsoleOrganisation['contacts'][number];

interface Found {
  id: string;
  label: string;
}

const problemOf = (error: unknown): string =>
  asProblem(error)?.detail ?? 'Something went wrong. Try again.';

/** Finds active people by name or email address and lets the member pick one. */
function ChoosePerson({
  except,
  onChoose,
}: {
  /** People who are already contacts, who are not offered again. */
  except: readonly string[];
  onChoose: (person: Found | null) => void;
}) {
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function find() {
    if (term.trim().length < 2) {
      setProblem('Enter at least 2 characters of a name or email address.');
      return;
    }
    setProblem(null);
    setChosen('');
    onChoose(null);
    try {
      const page = await search({ term, kinds: ['person'] });
      setFound(
        page.results
          .filter((row) => row.status === 'active' && !except.includes(row.id))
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
          id="contactSearch"
          label="Person"
          hint="A name or an email address."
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
          <p className="text-body text-muted">
            No one else matches. Check the spelling, or add the person first.
          </p>
        ) : (
          <FormField id="contactPerson" label="Choose the person">
            <Select
              value={chosen}
              onChange={(event) => {
                const id = event.currentTarget.value;
                setChosen(id);
                onChoose(found.find((row) => row.id === id) ?? null);
              }}
            >
              <option value="">Choose a person</option>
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

function AddContactForm({
  organisationId,
  except,
  onAdded,
  onCancel,
}: {
  organisationId: string;
  except: readonly string[];
  onAdded: (words: string) => void;
  onCancel: () => void;
}) {
  const [person, setPerson] = useState<Found | null>(null);
  const [startsOn, setStartsOn] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const key = useRef(crypto.randomUUID());

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (person === null) {
      setProblem('Find and choose the person.');
      return;
    }
    setPending(true);
    setProblem(null);
    try {
      await call(
        addRelationship,
        {
          params: { organisationId },
          body: {
            type: 'contact_for',
            personId: person.id,
            ...(startsOn === '' ? {} : { startsOn }),
          },
        },
        { idempotencyKey: key.current },
      );
      key.current = crypto.randomUUID();
      onAdded(`${person.label} can now act for this organisation in the portal.`);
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
      className="flex max-w-xl flex-col gap-4"
    >
      {problem !== null && (
        <p role="alert" className="font-medium text-danger">
          {problem}
        </p>
      )}
      <ChoosePerson except={except} onChoose={setPerson} />
      <FormField id="contactSince" label="Contact since" hint="Optional.">
        <Input
          type="date"
          value={startsOn}
          onChange={(event) => {
            setStartsOn(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          {pending ? 'Adding…' : 'Add contact'}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** The question before a contact's access is taken away, and the call that does it. */
function RemoveAccess({
  contact,
  organisationName,
  onClose,
  onRemoved,
}: {
  contact: Contact | null;
  organisationName: string;
  onClose: () => void;
  onRemoved: (words: string) => void;
}) {
  const zone = useTenantTimeZone();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const name = contact === null ? '' : personName(contact);

  async function confirm() {
    if (contact === null || pending) return;
    setPending(true);
    setProblem(null);
    const today = todayIn(zone);
    try {
      await call(endRelationship, {
        params: { relationshipId: contact.relationshipId },
        body: {
          endsOn: contact.startsOn !== null && contact.startsOn > today ? contact.startsOn : today,
        },
      });
      onRemoved(`${name} can no longer act for this organisation in the portal.`);
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={contact !== null}
      onOpenChange={(next) => {
        if (!next) {
          setProblem(null);
          onClose();
        }
      }}
      title="Remove portal access"
      description={
        contact === null
          ? undefined
          : `${name} will no longer be able to act for ${organisationName} in the applicant portal. This happens straight away. The link stays in the record's history.`
      }
      actions={
        <>
          <Button
            variant="danger"
            aria-disabled={pending || undefined}
            onClick={() => void confirm()}
          >
            {pending ? 'Removing…' : 'Remove access'}
          </Button>
          <Button data-autofocus onClick={onClose}>
            Cancel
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
  );
}

/** The organisation's contacts, with adding and removing for a member who may edit records. */
export function ContactsPanel({
  organisation,
  may,
  onChanged,
}: {
  organisation: ConsoleOrganisation;
  /** Whether the member may change the contacts now: they edit records and the record is active. */
  may: boolean;
  /** Called with the words to say once a change is saved. */
  onChanged: (words: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Contact | null>(null);

  const columns: Column<Contact>[] = [
    {
      key: 'name',
      header: 'Contact',
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
          <Link to={personPath(row.personId)}>{personName(row)}</Link>
        </span>
      ),
    },
    { key: 'email', header: 'Email address', cell: (row) => row.email ?? 'None on record' },
    ...(may
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Contact) => (
              <Button
                onClick={() => {
                  setRemoving(row);
                }}
              >
                Remove access <span className="sr-only">for {personName(row)}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <Panel
      title="Contacts"
      actions={
        may && !adding ? (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add a contact
          </Button>
        ) : undefined
      }
    >
      <p className="text-body text-muted">
        These people can act for this organisation in the applicant portal.
      </p>
      <DataTable
        caption="Contacts of this organisation"
        captionHidden
        columns={columns}
        rows={organisation.contacts}
        rowKey={(row) => row.personId}
        empty={<p className="text-muted">This organisation has no contacts yet.</p>}
      />
      {adding && (
        <AddContactForm
          organisationId={organisation.id}
          except={organisation.contacts.map((row) => row.personId)}
          onAdded={(words) => {
            setAdding(false);
            onChanged(words);
          }}
          onCancel={() => {
            setAdding(false);
          }}
        />
      )}
      <RemoveAccess
        contact={removing}
        organisationName={organisation.name}
        onClose={() => {
          setRemoving(null);
        }}
        onRemoved={(words) => {
          setRemoving(null);
          onChanged(words);
        }}
      />
    </Panel>
  );
}
