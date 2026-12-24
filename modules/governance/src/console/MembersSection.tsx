// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Tag,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { PersonField } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useId, useState } from 'react';

import {
  addMember,
  removeMember,
  suggestedMemberRoles,
  TERM_WARNING_DAYS,
  updateMember,
} from '../contracts/index.ts';
import type { BoardAttendance, Member } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { FormDialog, RemoveDialog, RowButton, Section } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { formatDay, personWords, termText } from './words.ts';

const FIELDS = ['personId', 'role', 'startedOn', 'endedOn', 'termEndsOn'];

const DAY = 86_400_000;

/** Whole days from today, in the browser's calendar, to `date`. */
const daysUntil = (date: string, today: string) =>
  Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);

const localToday = () => {
  const now = new Date();
  return `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/** When an open seat's term ends, with a warning as it comes near or once it has passed. */
export function TermEnds({ member, today }: { member: Member; today: string }) {
  if (member.termEndsOn === null) return <span className="text-muted">Not set</span>;
  if (member.endedOn !== null) return <>{formatDay(member.termEndsOn)}</>;
  const days = daysUntil(member.termEndsOn, today);
  return (
    <span className="flex flex-wrap items-baseline gap-2">
      {formatDay(member.termEndsOn)}
      {days < 0 ? (
        <Tag tone="danger">Ended</Tag>
      ) : days <= TERM_WARNING_DAYS ? (
        <Tag tone="warning">{days === 0 ? 'Ends today' : `Ends in ${String(days)} days`}</Tag>
      ) : null}
    </span>
  );
}

/** "5 of 6", with apologies counted apart; nothing when no meetings were held. */
export function attendanceText(attendance: BoardAttendance | undefined, personId: string): string {
  if (attendance === undefined || attendance.held === 0) return 'No meetings held';
  const counts = attendance.people.find((person) => person.personId === personId);
  const present = counts?.present ?? 0;
  const apologies = counts?.apologies ?? 0;
  return `${String(present)} of ${String(attendance.held)}${apologies > 0 ? `, ${String(apologies)} with apologies` : ''}`;
}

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
  const [termEndsOn, setTermEndsOn] = useState(member?.termEndsOn ?? '');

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
        termEndsOn: termEndsOn === '' ? null : termEndsOn,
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
      <FormField
        id="termEndsOn"
        label="Term of office ends"
        optional
        hint="The date they are due to stand down or be reappointed. You are warned 90 days before."
        error={form.errorFor('termEndsOn')}
      >
        <Input
          type="date"
          value={termEndsOn}
          onChange={(event) => {
            setTermEndsOn(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

/** Who sits on a group, open seats first, with a way to add, change and remove seats. */
export function MembersSection({
  boardId,
  members,
  attendance,
  canChange,
  reload,
}: {
  boardId: string;
  members: readonly Member[];
  /** How often each person came to the meetings held in the last year. */
  attendance?: BoardAttendance;
  /** Whether the member may set up boards and the group still takes changes. */
  canChange: boolean;
  reload: () => Promise<void>;
}) {
  const [open, setOpen] = useState<'new' | { change: Member } | { remove: Member } | null>(null);
  const today = localToday();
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
    {
      key: 'termEnds',
      header: 'Term of office ends',
      cell: (row) => <TermEnds member={row} today={today} />,
    },
    {
      key: 'attendance',
      header: 'Meetings attended in the last year',
      cell: (row) => attendanceText(attendance, row.personId),
    },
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
