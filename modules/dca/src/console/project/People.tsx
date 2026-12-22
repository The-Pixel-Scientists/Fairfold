// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, DataTable, FormDialog, Panel, PartyField, useSubmit } from '@pixel-scientists/ui';
import type { Column, FoundParty } from '@pixel-scientists/ui';
import { useState } from 'react';

import { dcaMessages } from '../../contracts/index.ts';
import type { Partner, Project, TeamMember } from '../../contracts/index.ts';
import { ConfirmButton } from '../ConfirmButton.tsx';
import { ChoiceField, DateField, refuse, TextField, wordChoices } from '../fields.tsx';
import type { FormChoices } from '../loaders.ts';
import { addPartner, addTeamMember, removePartner, removeTeamMember } from '../loaders.ts';
import { Nothing } from '../parts.tsx';
import { personName, span } from '../words.ts';
import type { PartProps } from './shared.ts';

interface AddProps {
  projectId: string;
  offered: FormChoices;
  onClose: () => void;
  onSaved: (project: Project) => void;
}

function TeamDialog({ projectId, offered, onClose, onSaved }: AddProps) {
  const roles = wordChoices(offered.settings.words.teamRoles);
  const [membershipId, setMembershipId] = useState('');
  const [roleKey, setRoleKey] = useState(roles[0]?.value ?? '');
  const [fromOn, setFromOn] = useState<string | null>(null);
  const [toOn, setToOn] = useState<string | null>(null);
  const form = useSubmit(['membershipId', 'roleKey', 'fromOn', 'toOn'], async () => {
    if (membershipId === '') refuse('membershipId', dcaMessages.member);
    onSaved(await addTeamMember(projectId, { membershipId, roleKey, fromOn, toOn }));
  });
  return (
    <FormDialog title="Add someone to the team" submit="Add to team" form={form} onClose={onClose}>
      <ChoiceField
        form={form}
        id="membershipId"
        label="Member of staff"
        hint="Only people who can use Activities are listed."
        value={membershipId}
        onChange={setMembershipId}
        options={offered.choices.staff.map((each) => ({
          value: each.membershipId,
          label: personName(each),
        }))}
        none="Choose someone"
      />
      <ChoiceField
        form={form}
        id="roleKey"
        label="Role"
        value={roleKey}
        onChange={setRoleKey}
        options={roles}
      />
      <DateField
        form={form}
        id="fromOn"
        label="From"
        optional
        value={fromOn}
        onChange={setFromOn}
      />
      <DateField form={form} id="toOn" label="Until" optional value={toOn} onChange={setToOn} />
    </FormDialog>
  );
}

function PartnerDialog({ projectId, offered, onClose, onSaved }: AddProps) {
  const roles = wordChoices(offered.settings.words.partnerRoles);
  const [party, setParty] = useState<FoundParty | null>(null);
  const [roleKey, setRoleKey] = useState(roles[0]?.value ?? '');
  const [fromOn, setFromOn] = useState<string | null>(null);
  const [toOn, setToOn] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const form = useSubmit(['partyId', 'roleKey', 'fromOn', 'toOn', 'note'], async () => {
    if (party === null) refuse('partyId', dcaMessages.partner);
    onSaved(await addPartner(projectId, { partyId: party.id, roleKey, fromOn, toOn, note }));
  });
  return (
    <FormDialog title="Add a partner" submit="Add partner" form={form} onClose={onClose}>
      <PartyField
        id="partyId"
        label="Partner"
        party={party}
        onChange={setParty}
        error={form.errorFor('partyId')}
      />
      <ChoiceField
        form={form}
        id="roleKey"
        label="What they do"
        value={roleKey}
        onChange={setRoleKey}
        options={roles}
      />
      <DateField
        form={form}
        id="fromOn"
        label="From"
        optional
        value={fromOn}
        onChange={setFromOn}
      />
      <DateField form={form} id="toOn" label="Until" optional value={toOn} onChange={setToOn} />
      <TextField
        form={form}
        id="note"
        label="Note"
        optional
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

/** The staff on a project. */
export function Team({ project, offered, editable, onSaved }: PartProps) {
  const [adding, setAdding] = useState(false);
  const columns: readonly Column<TeamMember>[] = [
    { key: 'name', header: 'Name', rowHeader: true, cell: ({ member }) => personName(member) },
    { key: 'role', header: 'Role', cell: Role },
    ...(editable
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: TeamMember) => (
              <ConfirmButton
                label="Take off"
                about={personName(row.member)}
                title="Take them off the team?"
                detail={`${personName(row.member)} is no longer shown on this project as ${row.role.label}. They keep their access.`}
                submit="Take off team"
                action={() => removeTeamMember(project.id, row.id)}
                onDone={(saved) => {
                  onSaved(saved, `${personName(row.member)} taken off the team.`);
                }}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Team"
      actions={
        editable && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add someone
          </Button>
        )
      }
    >
      <DataTable
        caption="Staff on this project"
        captionHidden
        columns={columns}
        rows={project.team}
        rowKey={(row) => row.id}
        empty={<Nothing>Nobody is on the team yet, beside whoever leads it.</Nothing>}
      />
      {adding && (
        <TeamDialog
          projectId={project.id}
          offered={offered}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(saved) => {
            setAdding(false);
            onSaved(saved, 'Team saved.');
          }}
        />
      )}
    </Panel>
  );
}

const dates = (from: string | null, to: string | null): string =>
  from === null && to === null ? 'Throughout' : span(from, to);

/** What someone does on the project, and between which days. */
const Role = ({ role, fromOn, toOn }: Pick<TeamMember, 'role' | 'fromOn' | 'toOn'>) => (
  <span className="block min-w-32 whitespace-normal">
    {role.label}
    <span className="block text-sm text-muted">{dates(fromOn, toOn)}</span>
  </span>
);

/** The organisations and people a project is done with. */
export function Partners({ project, offered, editable, onSaved }: PartProps) {
  const [adding, setAdding] = useState(false);
  const columns: readonly Column<Partner>[] = [
    {
      key: 'name',
      header: 'Partner',
      rowHeader: true,
      cell: ({ party, note }) => (
        <span className="block min-w-40 whitespace-normal">
          {party.name}
          {note !== '' && <span className="block text-sm font-normal text-muted">{note}</span>}
        </span>
      ),
    },
    { key: 'role', header: 'What they do', cell: Role },
    ...(editable
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: Partner) => (
              <ConfirmButton
                label="Take off"
                about={row.party.name}
                title="Take this partner off?"
                detail={`${row.party.name} is no longer shown on this project. Their own record stays.`}
                submit="Take off partner"
                action={() => removePartner(project.id, row.id)}
                onDone={(saved) => {
                  onSaved(saved, `${row.party.name} taken off this project.`);
                }}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Partners"
      actions={
        editable && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add a partner
          </Button>
        )
      }
    >
      <DataTable
        caption="Partners on this project"
        captionHidden
        columns={columns}
        rows={project.partners}
        rowKey={(row) => row.id}
        empty={<Nothing>No partners yet.</Nothing>}
      />
      {adding && (
        <PartnerDialog
          projectId={project.id}
          offered={offered}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(saved) => {
            setAdding(false);
            onSaved(saved, 'Partners saved.');
          }}
        />
      )}
    </Panel>
  );
}
