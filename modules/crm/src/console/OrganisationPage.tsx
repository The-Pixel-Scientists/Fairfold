// SPDX-License-Identifier: AGPL-3.0-or-later

import { countryName, legalForms, rorDisplay } from '@pixel-scientists/party/contracts';
import type { ConsoleOrganisation } from '@pixel-scientists/party/contracts';
import {
  Button,
  CustomFieldsPanel,
  DataTable,
  NotFoundPage,
  OnThisPage,
  PageHeader,
  Panel,
  RecordTasksPanel,
  SaidNotice,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { PendingChange } from './changes/PendingChange.tsx';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { crmRoutes } from '../contracts/index.ts';
import { AddIdentifierForm, OrganisationDetailsForm } from './ChangeDetails.tsx';
import { ContactsPanel } from './ContactsPanel.tsx';
import { ExternalReferences } from './ExternalReferences.tsx';
import { useOrganisationExtensions } from './extensions.tsx';
import { Gate, useParam } from './Gate.tsx';
import { IdentifierActions } from './IdentifierActions.tsx';
import { loadOrganisation, loadOrganisationFields, saveOrganisationFields } from './loaders.ts';
import { Merges } from './Merges.tsx';
import { CRM_PATH, organisationPath } from './paths.ts';
import { FollowMerge, MergedNotice } from './Record.tsx';
import { MergeWith } from './duplicates/MergeWith.tsx';
import { PossibleDuplicates } from './duplicates/PossibleDuplicates.tsx';
import { EmailsPanel } from './emails/EmailsPanel.tsx';
import { RelationshipsPanel } from './relationships/RelationshipsPanel.tsx';
import { Timeline } from './Timeline.tsx';
import { ValueHistory } from './ValueHistory.tsx';
import { schemeWords } from './words.ts';

type Identifier = ConsoleOrganisation['identifiers'][number];

const identifierColumns: readonly Column<Identifier>[] = [
  { key: 'scheme', header: 'Register', rowHeader: true, cell: (row) => schemeWords(row.scheme) },
  {
    key: 'identifier',
    header: 'Number',
    cell: (row) => {
      if (row.scheme !== 'XI-ROR') return row.identifier;
      const ror = rorDisplay(row.identifier);
      return (
        <a href={ror.url} target="_blank" rel="noreferrer">
          {ror.id} <span className="sr-only">(opens in a new tab)</span>
        </a>
      );
    },
  },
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
              countryName(address.countryCode),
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
  /** How many emails were filed here: each is on the timeline too, which then loads again. */
  const [emailsFiled, setEmailsFiled] = useState(0);
  const emailFiled = () => {
    setEmailsFiled((count) => count + 1);
  };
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
      <SaidNotice>{said}</SaidNotice>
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
                actions={
                  <MergeWith kind="organisation" partyId={organisation.id} status={record.status} />
                }
              />
              <MergedNotice />
              <PossibleDuplicates
                partyId={organisation.id}
                kind="organisation"
                status={record.status}
              />
              <PendingChange organisationId={organisation.id} />
              {extensions.map(
                ({ key, Summary }) =>
                  Summary !== undefined && (
                    <Summary
                      key={key}
                      organisationId={organisation.id}
                      organisationName={organisation.name}
                    />
                  ),
              )}
              <OnThisPage>
                <Details organisation={organisation} changing={changing} />
                <CustomFieldsPanel
                  id={organisation.id}
                  load={loadOrganisationFields}
                  save={saveOrganisationFields}
                  canEdit={may && record.status === 'active'}
                  // Reading the page again would lose what is typed in a form that is open.
                  onSaved={
                    editing === null
                      ? () => {
                          changing.saved('Further details saved.');
                        }
                      : undefined
                  }
                />
                <ContactsPanel
                  organisation={organisation}
                  may={may && editing === null && record.status === 'active'}
                  onChanged={changing.saved}
                />
                <RecordTasksPanel
                  routes={{
                    list: crmRoutes.listOrganisationTasks,
                    add: crmRoutes.addOrganisationTask,
                  }}
                  params={{ organisationId: organisation.id }}
                  record="this organisation"
                />
                {extensions.map(
                  ({ key, Panels }) =>
                    Panels !== undefined && (
                      <Panels
                        key={key}
                        organisationId={organisation.id}
                        organisationName={organisation.name}
                      />
                    ),
                )}
                <RelationshipsPanel partyId={organisation.id} partyKind="organisation" />
                {record.lists.length > 0 && (
                  <Panel title="Lists">
                    <ul className="flex flex-col gap-1">
                      {record.lists.map((list) => (
                        <li key={list.id}>{list.name}</li>
                      ))}
                    </ul>
                  </Panel>
                )}
                <EmailsPanel partyId={organisation.id} onFiled={emailFiled} />
                <Timeline
                  key={emailsFiled}
                  partyId={organisation.id}
                  active={record.status === 'active'}
                />
                {/* What the record is matched on, and how it came to be: needed now and then, so it comes last. */}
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
                <ExternalReferences
                  partyId={organisation.id}
                  kind="organisation"
                  references={record.externalReferences}
                  onChanged={changing.saved}
                />
                <Merges kind="organisation" id={organisation.id} onUndone={changing.saved} />
                <ValueHistory kind="organisation" id={organisation.id} />
              </OnThisPage>
            </>
          );
        }}
      </WhenLoaded>
    </>
  );
}

/** One organisation: details, contacts, what other tools add, lists and timeline, then its identifiers and history. */
export default function OrganisationPage() {
  const id = useParam('organisationId');
  return (
    <Gate>
      <Loaded key={id} organisationId={id} />
    </Gate>
  );
}
