// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { PersonField, useOpened } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useId, useState } from 'react';

import {
  createInterest,
  removeInterest,
  suggestedInterestNatures,
  updateInterest,
} from '../contracts/index.ts';
import type { Interest } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { loadInterests } from './loaders.ts';
import { FormDialog, Gate, RemoveDialog, RowButton } from './Page.tsx';
import { GOVERNANCE_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { OrganisationField } from './OrganisationField.tsx';
import { naming, topField } from './problems.ts';
import { formatDay, personWords } from './words.ts';

const FIELDS = ['personId', 'nature', 'summary', 'organisationId', 'declaredOn', 'endedOn'];

/** Records an interest or, given one, changes or ends it. An interest stays with its person. */
function InterestDialog({
  interest,
  onClose,
  onSaved,
}: {
  interest?: Interest;
  onClose: () => void;
  onSaved: () => void;
}) {
  const naturesId = useId();
  const [person, setPerson] = useState<FoundPerson | null>(null);
  const [nature, setNature] = useState(interest?.nature ?? '');
  const [summary, setSummary] = useState(interest?.summary ?? '');
  const [declaredOn, setDeclaredOn] = useState(interest?.declaredOn ?? '');
  const [endedOn, setEndedOn] = useState(interest?.endedOn ?? '');
  const [organisation, setOrganisation] = useState<FoundPerson | null>(
    interest === undefined || interest.organisationId === null
      ? null
      : { id: interest.organisationId, label: interest.organisationName ?? 'Organisation' },
  );

  const opened = useOpened(interest);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const problems: FieldProblem[] = [];
      if (interest === undefined && person === null) {
        problems.push({ field: 'personId', message: 'Choose a person from the search results.' });
      }
      if (declaredOn === '') {
        problems.push({
          field: 'declaredOn',
          message: 'Enter the date the interest was declared.',
        });
      }
      refuse(problems);
      const entry = {
        nature,
        summary,
        declaredOn,
        endedOn: endedOn === '' ? null : endedOn,
        organisationId: organisation?.id ?? null,
      };
      if (interest !== undefined) {
        await opened((options) =>
          call(updateInterest, { params: { interestId: interest.id }, body: entry }, options),
        );
      } else if (person !== null) {
        await call(createInterest, { body: { personId: person.id, ...entry } });
      }
      onSaved();
    }),
  );

  return (
    <FormDialog
      title={interest === undefined ? 'Record an interest' : 'Change this interest'}
      description="Record what the person declared and no more. They can ask to see what is held about them."
      submit={interest === undefined ? 'Record interest' : 'Save interest'}
      form={form}
      onClose={onClose}
    >
      {interest === undefined ? (
        <PersonField person={person} onChange={setPerson} error={form.errorFor('personId')} />
      ) : (
        <p className="text-body text-ink">
          <span className="font-semibold">Person:</span> {personWords(interest.personName)}
        </p>
      )}
      <FormField
        id="nature"
        label="Kind of interest"
        hint="Choose a suggestion or use your own word."
        error={form.errorFor('nature')}
      >
        <Input
          list={naturesId}
          value={nature}
          onChange={(event) => {
            setNature(event.currentTarget.value);
          }}
        />
      </FormField>
      <datalist id={naturesId}>
        {suggestedInterestNatures.map((suggestion) => (
          <option key={suggestion} value={suggestion} />
        ))}
      </datalist>
      <FormField
        id="summary"
        label="What the interest is"
        hint="Such as the organisation and their role there."
        error={form.errorFor('summary')}
      >
        <Textarea
          rows={3}
          value={summary}
          onChange={(event) => {
            setSummary(event.currentTarget.value);
          }}
        />
      </FormField>
      <OrganisationField
        id="organisationId"
        label="Organisation"
        optional
        hint="Name the organisation the interest is in, and votes on decisions about it are checked against this interest."
        organisation={organisation}
        onChange={setOrganisation}
        error={form.errorFor('organisationId')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="declaredOn" label="Declared on" error={form.errorFor('declaredOn')}>
          <Input
            type="date"
            value={declaredOn}
            onChange={(event) => {
              setDeclaredOn(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="endedOn"
          label="Ended on"
          optional
          hint="Leave empty while it still holds."
          error={form.errorFor('endedOn')}
        >
          <Input
            type="date"
            value={endedOn}
            onChange={(event) => {
              setEndedOn(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}

function Register({ initial, manage }: { initial: readonly Interest[]; manage: boolean }) {
  const [interests, setInterests] = useState(initial);
  const [open, setOpen] = useState<'new' | { change: Interest } | { remove: Interest } | null>(
    null,
  );
  const close = () => {
    setOpen(null);
  };
  const reload = async () => {
    setInterests((await loadInterests()).interests);
  };
  const saved = () => {
    close();
    void reload();
  };

  const columns: readonly Column<Interest>[] = [
    {
      key: 'person',
      header: 'Name',
      rowHeader: true,
      cell: (row) => personWords(row.personName),
    },
    {
      key: 'nature',
      header: 'Kind',
      cell: (row) => (
        <span className="block max-w-64 min-w-24 wrap-anywhere whitespace-normal">
          {row.nature}
        </span>
      ),
    },
    {
      key: 'summary',
      header: 'Interest',
      cell: (row) => (
        <span className="block min-w-48 max-w-96 whitespace-pre-line">
          {row.organisationName !== null && (
            <span className="block font-semibold">{row.organisationName}</span>
          )}
          {row.summary}
        </span>
      ),
    },
    { key: 'declared', header: 'Declared', cell: (row) => formatDay(row.declaredOn) },
    {
      key: 'ended',
      header: 'Ended',
      cell: (row) =>
        row.endedOn === null ? <Tag tone="info">Still holds</Tag> : formatDay(row.endedOn),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Interest) => (
              <span className="flex gap-1">
                <RowButton
                  label="Change"
                  target={`${personWords(row.personName)}, ${row.nature}`}
                  onClick={() => {
                    setOpen({ change: row });
                  }}
                />
                <RowButton
                  label="Remove"
                  target={`${personWords(row.personName)}, ${row.nature}`}
                  onClick={() => {
                    setOpen({ remove: row });
                  }}
                />
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: 'Register of interests' },
        ]}
        title="Register of interests"
        description="What trustees, committee members and staff have declared, so a conflict can be seen before a decision is made. Opening this page is recorded in the audit log."
        actions={
          manage && (
            <Button
              variant="primary"
              onClick={() => {
                setOpen('new');
              }}
            >
              Record an interest
            </Button>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      {interests.length === 0 ? (
        <EmptyState title="No interests declared yet">
          <p>
            {manage
              ? 'Record each interest a person declares. When one no longer holds, enter the date it ended instead of removing it.'
              : 'Interests appear here once someone who keeps the register records them.'}
          </p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Declared interests"
          captionHidden
          columns={columns}
          rows={interests}
          rowKey={(row) => row.id}
        />
      )}
      {open === 'new' && <InterestDialog onClose={close} onSaved={saved} />}
      {open !== null && open !== 'new' && 'change' in open && (
        <InterestDialog interest={open.change} onClose={close} onSaved={saved} />
      )}
      {open !== null && open !== 'new' && 'remove' in open && (
        <RemoveDialog
          title="Remove this interest?"
          description="Remove an entry only if it was recorded by mistake. If the interest no longer holds, change it and enter the date it ended, so the register still shows what was known."
          submit="Remove interest"
          onClose={close}
          action={async () => {
            await call(removeInterest, { params: { interestId: open.remove.id } });
            close();
            await reload();
          }}
        />
      )}
    </>
  );
}

function Loaded({ manage }: { manage: boolean }) {
  const { state, retry } = useLoad(loadInterests);
  return (
    <WhenLoaded state={state} label="Loading the register of interests" retry={retry}>
      {({ interests }) => <Register initial={interests} manage={manage} />}
    </WhenLoaded>
  );
}

/** The register of interests, for those allowed to read it. */
export default function InterestsPage() {
  const manage = useCan('governance.interests.manage');
  return (
    <Gate permission="governance.interests.read" title="Register of interests">
      <Loaded manage={manage} />
    </Gate>
  );
}
