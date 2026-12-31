// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ConsolePerson } from '@pixel-scientists/party/contracts';
import {
  Button,
  CustomFieldsPanel,
  DataTable,
  Link,
  NotFoundPage,
  PageHeader,
  PageHeading,
  Panel,
  SaidNotice,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { PersonDetailsForm } from './ChangeDetails.tsx';
import { ContactStops } from './ContactStops.tsx';
import { ExternalReferences } from './ExternalReferences.tsx';
import { Gate, useParam } from './Gate.tsx';
import { loadPerson, loadPersonFields, savePersonFields } from './loaders.ts';
import { Merges } from './Merges.tsx';
import { CRM_PATH, organisationPath, personPath } from './paths.ts';
import { FollowMerge, MergedNotice } from './Record.tsx';
import { MergeWith } from './duplicates/MergeWith.tsx';
import { PossibleDuplicates } from './duplicates/PossibleDuplicates.tsx';
import { usePersonExtensions } from './extensions.tsx';
import { EmailsPanel } from './emails/EmailsPanel.tsx';
import { RelationshipsPanel } from './relationships/RelationshipsPanel.tsx';
import { Timeline } from './Timeline.tsx';
import { ValueHistory } from './ValueHistory.tsx';
import { personName } from './words.ts';

type Organisation = ConsolePerson['organisations'][number];

const organisationColumns: readonly Column<Organisation>[] = [
  {
    key: 'name',
    header: 'Organisation',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
        <Link to={organisationPath(row.id)}>{row.name}</Link>
      </span>
    ),
  },
];

function Loaded({ personId }: { personId: string }) {
  const { state, retry } = useLoad(loadPerson, personId);
  const extensions = usePersonExtensions();
  const may = useCan('party.records.manage');
  const [editing, setEditing] = useState(false);
  const [said, setSaid] = useState('');
  /** How many emails were filed here: each is on the timeline too, which then loads again. */
  const [emailsFiled, setEmailsFiled] = useState(0);
  const emailFiled = () => {
    setEmailsFiled((count) => count + 1);
  };
  const found = state.status === 'ready' && state.value.state === 'current' ? state.value : null;
  useRecordTitle(found === null ? null : personName(found.person));
  return (
    <>
      <SaidNotice>{said}</SaidNotice>
      <WhenLoaded state={state} label="Loading the person" retry={retry}>
        {(record) => {
          if (record.state === 'not_found') return <NotFoundPage />;
          if (record.state === 'merged') return <FollowMerge to={personPath(record.survivorId)} />;
          if (record.state === 'erased') {
            return (
              <>
                <PageHeading>Erased person</PageHeading>
                <p className="max-w-prose text-body text-muted">
                  This person's details have been erased, so only their status is kept.
                </p>
                <Tag tone="neutral">Erased</Tag>
              </>
            );
          }
          const { person } = record;
          const name = personName(person);
          return (
            <>
              <PageHeader
                breadcrumbs={[{ label: 'Organisations and people', to: CRM_PATH }, { label: name }]}
                title={name}
                eyebrow={
                  record.status === 'archived' ? <Tag tone="neutral">Archived</Tag> : undefined
                }
                actions={<MergeWith kind="person" partyId={person.id} status={record.status} />}
              />
              <MergedNotice />
              <PossibleDuplicates partyId={person.id} kind="person" status={record.status} />
              {editing ? (
                <Panel title="Change details">
                  <PersonDetailsForm
                    record={person}
                    onSaved={() => {
                      setEditing(false);
                      setSaid('Details saved.');
                      retry();
                    }}
                    onCancel={() => {
                      setEditing(false);
                    }}
                  />
                </Panel>
              ) : (
                <Panel
                  title="Details"
                  actions={
                    may ? (
                      <Button
                        onClick={() => {
                          setSaid('');
                          setEditing(true);
                        }}
                      >
                        Change details
                      </Button>
                    ) : undefined
                  }
                >
                  <SummaryList
                    items={[
                      { term: 'Email address', value: person.email ?? 'None on record' },
                      { term: 'Phone number', value: person.phone ?? 'Not given' },
                    ]}
                  />
                </Panel>
              )}
              <CustomFieldsPanel
                id={person.id}
                load={loadPersonFields}
                save={savePersonFields}
                canEdit={may && record.status === 'active'}
                // Reading the page again would lose what is typed in a form that is open.
                onSaved={
                  editing
                    ? undefined
                    : () => {
                        setSaid('Further details saved.');
                        retry();
                      }
                }
              />
              <ContactStops
                personId={person.id}
                active={record.status === 'active'}
                onStopped={setSaid}
              />
              <Panel title="Contact for">
                <DataTable
                  caption="Organisations this person is a contact for"
                  captionHidden
                  columns={organisationColumns}
                  rows={person.organisations}
                  rowKey={(row) => row.id}
                  empty={
                    <p className="text-muted">This person is not a contact for any organisation.</p>
                  }
                />
              </Panel>
              <RelationshipsPanel partyId={person.id} partyKind="person" />
              {record.lists.length > 0 && (
                <Panel title="Lists">
                  <ul className="flex flex-col gap-1">
                    {record.lists.map((list) => (
                      <li key={list.id}>{list.name}</li>
                    ))}
                  </ul>
                </Panel>
              )}
              {extensions.map(({ key, Panels }) => (
                <Panels key={key} personId={person.id} />
              ))}
              <ExternalReferences
                partyId={person.id}
                kind="person"
                references={record.externalReferences}
                onChanged={(words) => {
                  setSaid(words);
                  retry();
                }}
              />
              <Merges
                kind="person"
                id={person.id}
                onUndone={(words) => {
                  setSaid(words);
                  retry();
                }}
              />
              <ValueHistory kind="person" id={person.id} />
              <EmailsPanel partyId={person.id} onFiled={emailFiled} />
              <Timeline key={emailsFiled} partyId={person.id} active={record.status === 'active'} />
            </>
          );
        }}
      </WhenLoaded>
    </>
  );
}

/** One person: details, the organisations they are a contact for, lists, value history and timeline. */
export default function PersonPage() {
  const id = useParam('personId');
  return (
    <Gate>
      <Loaded key={id} personId={id} />
    </Gate>
  );
}
