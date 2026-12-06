// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import { Button, DataTable, EmptyState, FormField, Input, useSubmit } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useId, useState } from 'react';

import { addMember, removeMember, suggestedMemberRoles, updateMember } from '../contracts/index.ts';
import type { Member } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { FormDialog, RemoveDialog, RowButton, Section } from './Page.tsx';
import { PersonField } from './PersonPicker.tsx';
import type { FoundPerson } from './PersonPicker.tsx';
import { naming, topField } from './problems.ts';
import { personWords, termText } from './words.ts';

const FIELDS = ['personId', 'role', 'startedOn', 'endedOn'];

/** Gives a person a seat or, given a seat, changes its role or term. A seat stays with its person. */
function MemberDialog({
  boardId,
  member,
  onClose,
  onSaved,
}: {
  boardId: string;
  member?: Member;
  onClose: () => void;
  onSaved: () => void;
}) {
  const rolesId = useId();
  const [person, setPerson] = useState<FoundPerson | null>(null);
  const [role, setRole] = useState(member?.role ?? 'Member');
  const [startedOn, setStartedOn] = useState(member?.startedOn ?? '');
  const [endedOn, setEndedOn] = useState(member?.endedOn ?? '');

  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const problems: FieldProblem[] = [];
      if (member === undefined && person === null) {
        problems.push({ field: 'personId', message: 'Choose a person from the search results.' });
      }
      refuse(problems);
      const term = {
        role,
        startedOn: startedOn === '' ? null : startedOn,
        endedOn: endedOn === '' ? null : endedOn,
      };
      if (member !== undefined) {
        await call(updateMember, { params: { memberId: member.id }, body: term });
      } else if (person !== null) {
        await call(addMember, { params: { boardId }, body: { personId: person.id, ...term } });
      }
      onSaved();
    }),
  );

  return (
    <FormDialog
      title={member === undefined ? 'Add a member' : `Change ${personWords(member.personName)}`}
      submit={member === undefined ? 'Add member' : 'Save member'}
      form={form}
      onClose={onClose}
    >
      {member === undefined && (
        <PersonField person={person} onChange={setPerson} error={form.errorFor('personId')} />
      )}
      <FormField
        id="role"
        label="Role on this group"
        hint="Choose a suggestion or use your own word."
        error={form.errorFor('role')}
      >
        <Input
          list={rolesId}
          value={role}
          onChange={(event) => {
            setRole(event.currentTarget.value);
          }}
        />
      </FormField>
      <datalist id={rolesId}>
        {suggestedMemberRoles.map((suggestion) => (
          <option key={suggestion} value={suggestion} />
        ))}
      </datalist>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="startedOn" label="From" optional error={form.errorFor('startedOn')}>
          <Input
            type="date"
            value={startedOn}
            onChange={(event) => {
              setStartedOn(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="endedOn"
          label="Until"
          optional
          hint="Leave empty while they still sit."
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

/** Who sits on a group, open seats first, with a way to add, change and remove seats. */
export function MembersSection({
  boardId,
  members,
  canChange,
  reload,
}: {
  boardId: string;
  members: readonly Member[];
  /** Whether the member may set up boards and the group still takes changes. */
  canChange: boolean;
  reload: () => Promise<void>;
}) {
  const [open, setOpen] = useState<'new' | { change: Member } | { remove: Member } | null>(null);
  const close = () => {
    setOpen(null);
  };
  const saved = () => {
    close();
    void reload();
  };

  const columns: readonly Column<Member>[] = [
    {
      key: 'person',
      header: 'Name',
      rowHeader: true,
      cell: (row) => personWords(row.personName),
    },
    { key: 'role', header: 'Role', cell: (row) => row.role },
    { key: 'term', header: 'Term', cell: (row) => termText(row.startedOn, row.endedOn) },
    ...(canChange
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Member) => (
              <span className="flex gap-1">
                <RowButton
                  label="Change"
                  target={personWords(row.personName)}
                  onClick={() => {
                    setOpen({ change: row });
                  }}
                />
                <RowButton
                  label="Remove"
                  target={personWords(row.personName)}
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
    <Section
      title="Members"
      action={
        canChange && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a member
          </Button>
        )
      }
    >
      {members.length === 0 ? (
        <EmptyState title="No members yet">
          <p>
            {canChange
              ? 'Add the people who sit on this group, so each vote can be recorded against a name.'
              : 'Members appear here once someone who sets up boards adds them.'}
          </p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Members of this group"
          captionHidden
          columns={columns}
          rows={members}
          rowKey={(row) => row.id}
        />
      )}
      {open === 'new' && <MemberDialog boardId={boardId} onClose={close} onSaved={saved} />}
      {open !== null && open !== 'new' && 'change' in open && (
        <MemberDialog boardId={boardId} member={open.change} onClose={close} onSaved={saved} />
      )}
      {open !== null && open !== 'new' && 'remove' in open && (
        <RemoveDialog
          title={`Remove ${personWords(open.remove.personName)} from this group?`}
          description="Remove a seat only if it was added by mistake. To record that someone has left, change the seat and enter the date their term ended."
          submit="Remove member"
          onClose={close}
          action={async () => {
            await call(removeMember, { params: { memberId: open.remove.id } });
            close();
            await reload();
          }}
        />
      )}
    </Section>
  );
}
