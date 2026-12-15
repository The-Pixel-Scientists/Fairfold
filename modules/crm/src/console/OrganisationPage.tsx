// SPDX-License-Identifier: AGPL-3.0-or-later

import { legalForms } from '@pixel-scientists/party/contracts';
import type { ConsoleOrganisation } from '@pixel-scientists/party/contracts';
import {
  Button,
  DataTable,
  Link,
  NotFoundPage,
  PageHeader,
  Panel,
  RecordTasksPanel,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { crmRoutes } from '../contracts/index.ts';
import { AddIdentifierForm, OrganisationDetailsForm } from './ChangeDetails.tsx';
import { useOrganisationExtensions } from './extensions.tsx';
import { Gate, useParam } from './Gate.tsx';
import { IdentifierActions } from './IdentifierActions.tsx';
import { loadOrganisation } from './loaders.ts';
import { Merges } from './Merges.tsx';
import { CRM_PATH, organisationPath, personPath } from './paths.ts';
import { FollowMerge, MergedNotice } from './Record.tsx';
import { RelationshipsPanel } from './relationships/RelationshipsPanel.tsx';
import { Timeline } from './Timeline.tsx';
import { ValueHistory } from './ValueHistory.tsx';
import { personName, schemeWords } from './words.ts';

type Identifier = ConsoleOrganisation['identifiers'][number];
type Contact = ConsoleOrganisation['contacts'][number];

const identifierColumns: readonly Column<Identifier>[] = [
  { key: 'scheme', header: 'Register', rowHeader: true, cell: (row) => schemeWords(row.scheme) },
  { key: 'identifier', header: 'Number', cell: (row) => row.identifier },
  {
    key: 'verified',
    header: 'Checked',
    cell: (row) => (
      <Tag tone={row.verified ? 'success' : 'neutral'}>
        {row.verified ? 'Verified' : 'Unverified'}
      </Tag>
    ),
  },
];

const contactColumns: readonly Column<Contact>[] = [
  {
    key: 'name',
    header: 'Contact',
    rowHeader: true,
    cell: (row) => <Link to={personPath(row.personId)}>{personName(row)}</Link>,
  },
  { key: 'email', header: 'Email address', cell: (row) => row.email },
];

type Editing = 'details' | 'identifier' | null;

interface Changing {
  readonly editing: Editing;
  readonly may: boolean;
  readonly open: (what: Editing) => void;
  readonly saved: (words: string) => void;
}

function Details({
  organisation,
  changing,
}: {
  organisation: ConsoleOrganisation;
  changing: Changing;
}) {
  const { registeredAddress: address } = organisation;
  if (changing.editing === 'details') {
    return (
      <Panel title="Change details">
        <OrganisationDetailsForm
          record={organisation}
          onSaved={() => {
            changing.saved('Details saved.');
          }}
          onCancel={() => {
            changing.open(null);
          }}
        />
      </Panel>
    );
  }
  return (
    <Panel
      title="Details"
      actions={
        changing.may && changing.editing === null ? (
          <Button
            onClick={() => {
              changing.open('details');
            }}
          >
            Change details
          </Button>
        ) : undefined
      }
    >
      <SummaryList
        items={[
          { term: 'Legal form', value: legalForms[organisation.legalForm] },
          {
            term: 'Registered address',
            value: [
              address.line1,
              address.line2,
              address.town,
              address.postcode,
              address.countryCode,
            ]
              .filter((line) => line !== null && line !== '')
              .map((line, index) => (
                <span key={index} className="block">
                  {line}
                </span>
              )),
          },
          { term: 'Website', value: organisation.website ?? 'Not given' },
        ]}
      />
    </Panel>
  );
}

function Loaded({ organisationId }: { organisationId: string }) {
  const { state, retry } = useLoad(loadOrganisation, organisationId);
  const extensions = useOrganisationExtensions();
  const may = useCan('party.records.manage');
  const [editing, setEditing] = useState<Editing>(null);
  const [said, setSaid] = useState('');
  const found = state.status === 'ready' && state.value.state === 'current' ? state.value : null;
  useRecordTitle(found?.organisation.name);
  const changing: Changing = {
    editing,
    may,
    open: (what) => {
      setSaid('');
      setEditing(what);
    },
    saved: (words) => {
      setEditing(null);
      setSaid(words);
      retry();
    },
  };
  return (
    <>
      <p role="status" className="text-body font-medium text-success empty:hidden">
        {said}
      </p>
      <WhenLoaded state={state} label="Loading the organisation" retry={retry}>
        {(record) => {
          if (record.state === 'not_found') return <NotFoundPage />;
          if (record.state === 'merged')
            return <FollowMerge to={organisationPath(record.survivorId)} />;
          const { organisation } = record;
          return (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Organisations and people', to: CRM_PATH },
                  { label: organisation.name },
                ]}
                title={organisation.name}
                eyebrow={
                  record.status === 'archived' ? <Tag tone="neutral">Archived</Tag> : undefined
                }
                description={legalForms[organisation.legalForm]}
              />
              <MergedNotice />
              {extensions.map(
                ({ key, Summary }) =>
                  Summary !== undefined && <Summary key={key} organisationId={organisation.id} />,
              )}
              <Details organisation={organisation} changing={changing} />
              <RecordTasksPanel
                routes={{
                  list: crmRoutes.listOrganisationTasks,
                  add: crmRoutes.addOrganisationTask,
                }}
                params={{ organisationId: organisation.id }}
                record="this organisation"
              />
              <Panel
                title="Identifiers"
                actions={
                  may && editing === null && organisation.identifiers.length < 5 ? (
                    <Button
                      onClick={() => {
                        changing.open('identifier');
                      }}
                    >
                      Add identifier
                    </Button>
                  ) : undefined
                }
              >
                <DataTable
                  caption="Identifiers of this organisation"
                  captionHidden
                  columns={
                    may && editing === null
                      ? [
                          ...identifierColumns,
                          {
                            key: 'actions',
                            header: <span className="sr-only">Actions</span>,
                            cell: (row) => (
                              <IdentifierActions
                                organisationId={organisation.id}
                                row={row}
                                onDone={changing.saved}
                              />
                            ),
                          },
                        ]
                      : identifierColumns
                  }
                  rows={organisation.identifiers}
                  rowKey={(row) => row.id}
                  empty={<p className="text-muted">This organisation has no identifiers yet.</p>}
                />
                {editing === 'identifier' && (
                  <AddIdentifierForm
                    organisationId={organisation.id}
                    taken={organisation.identifiers.map((row) => row.scheme)}
                    onSaved={() => {
                      changing.saved('Identifier added.');
                    }}
                    onCancel={() => {
                      changing.open(null);
                    }}
                  />
                )}
              </Panel>
              <Panel title="Contacts">
                <DataTable
                  caption="Contacts of this organisation"
                  captionHidden
                  columns={contactColumns}
                  rows={organisation.contacts}
                  rowKey={(row) => row.personId}
                  empty={<p className="text-muted">This organisation has no contacts yet.</p>}
                />
              </Panel>
              <RelationshipsPanel partyId={organisation.id} partyKind="organisation" />
              {extensions.map(
                ({ key, Panels }) =>
                  Panels !== undefined && <Panels key={key} organisationId={organisation.id} />,
              )}
              {record.lists.length > 0 && (
                <Panel title="Lists">
                  <ul className="flex flex-col gap-1">
                    {record.lists.map((list) => (
                      <li key={list.id}>{list.name}</li>
                    ))}
                  </ul>
                </Panel>
              )}
              <Merges kind="organisation" id={organisation.id} onUndone={changing.saved} />
              <ValueHistory kind="organisation" id={organisation.id} />
              <Timeline partyId={organisation.id} />
            </>
          );
        }}
      </WhenLoaded>
    </>
  );
}

/** One organisation: what other tools add, details, identifiers, contacts, lists, value history and timeline. */
export default function OrganisationPage() {
  const id = useParam('organisationId');
  return (
    <Gate>
      <Loaded key={id} organisationId={id} />
    </Gate>
  );
}
