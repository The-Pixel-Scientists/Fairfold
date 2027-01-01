// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, DataTable, Tag, useListView } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import type { Invitation, Member } from '@pixel-scientists/domain/platform/team';
import type { ReactNode } from 'react';

import { formatWhen } from '../audit-log/words.ts';
import { displayName } from './change.ts';
import { useRoleLabel } from './roleChoices.tsx';

function Roles({ roles }: { roles: Member['roles'] }) {
  const roleLabel = useRoleLabel();
  return (
    <span className="flex flex-wrap gap-1">
      {roles.map((role) => (
        <Tag key={role}>{roleLabel(role)}</Tag>
      ))}
    </span>
  );
}

/** A quiet button whose name says who it acts on, for a screen reader reaching it out of its row. */
function RowAction({
  verb,
  who,
  onClick,
}: {
  verb: string;
  who: string;
  onClick: () => void;
}): ReactNode {
  return (
    <Button onClick={onClick}>
      {verb} <span className="sr-only">for {who}</span>
    </Button>
  );
}

export interface MembersTableProps {
  members: readonly Member[];
  /** The signed-in person's membership. Their own row offers no actions. */
  selfId: string;
  /** Names the table, such as "Members of Northfield Foundation". */
  caption: string;
  empty: ReactNode;
  onChangeRoles: (member: Member) => void;
  onSuspend: (member: Member) => void;
  onReinstate: (member: Member) => void;
  onRemove: (member: Member) => void;
  onHelp: () => void;
}

export function MembersTable({
  members,
  selfId,
  caption,
  empty,
  onChangeRoles,
  onSuspend,
  onReinstate,
  onRemove,
  onHelp,
}: MembersTableProps) {
  const columns: readonly Column<Member>[] = [
    {
      key: 'name',
      header: 'Name',
      rowHeader: true,
      sortable: true,
      cell: (member) => (
        <span className="flex items-center gap-2">
          {member.name ?? <span className="font-normal text-muted">Not named yet</span>}
          {member.id === selfId && <Tag tone="info">You</Tag>}
        </span>
      ),
    },
    {
      key: 'email',
      header: 'Email',
      sortable: true,
      // A long address wraps after the @, so the buttons at the end of the row stay on the page.
      cell: (member) => {
        const at = member.email.indexOf('@') + 1;
        return (
          <span className="block max-w-72 [overflow-wrap:break-word] whitespace-normal">
            {member.email.slice(0, at)}
            <wbr />
            {member.email.slice(at)}
          </span>
        );
      },
    },
    { key: 'roles', header: 'Roles', cell: (member) => <Roles roles={member.roles} /> },
    {
      key: 'status',
      header: 'Status',
      cell: (member) =>
        member.status === 'active' ? (
          <Tag tone="success">Active</Tag>
        ) : (
          <Tag tone="warning">Suspended</Tag>
        ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (member) =>
        // Their own row: their roles only, so one person can hold every role a small funder needs.
        member.id === selfId ? (
          <RowAction
            verb="Change roles"
            who="yourself"
            onClick={() => {
              onChangeRoles(member);
            }}
          />
        ) : (
          <span className="inline-flex gap-1">
            <RowAction
              verb="Change roles"
              who={displayName(member)}
              onClick={() => {
                onChangeRoles(member);
              }}
            />
            {member.status === 'active' ? (
              <RowAction
                verb="Suspend"
                who={displayName(member)}
                onClick={() => {
                  onSuspend(member);
                }}
              />
            ) : (
              <RowAction
                verb="Reinstate"
                who={displayName(member)}
                onClick={() => {
                  onReinstate(member);
                }}
              />
            )}
            <RowAction
              verb="Remove"
              who={displayName(member)}
              onClick={() => {
                onRemove(member);
              }}
            />
          </span>
        ),
    },
  ];

  const roleLabel = useRoleLabel();
  const roles = [...new Set(members.flatMap((member) => member.roles))];
  const view = useListView({
    list: 'team_members',
    noun: { one: 'member', other: 'members' },
    fileName: 'team-members',
    rows: members,
    search: {
      label: 'Name or email',
      text: (member) => `${member.name ?? ''} ${member.email}`,
    },
    filters: [
      {
        key: 'role',
        label: 'Role',
        all: 'Every role',
        options: roles.map((role) => ({ value: role, label: roleLabel(role) })),
        matches: (member, value) => member.roles.includes(value),
      },
      {
        key: 'status',
        label: 'Status',
        all: 'Active or suspended',
        options: [
          { value: 'active', label: 'Active' },
          { value: 'suspended', label: 'Suspended' },
        ],
        matches: (member, value) => member.status === value,
      },
    ],
    sorts: {
      name: (member) => member.name ?? '',
      email: (member) => member.email,
    },
    csv: [
      { header: 'Name', value: (member) => member.name ?? '' },
      { header: 'Email', value: (member) => member.email },
      { header: 'Roles', value: (member) => member.roles.map(roleLabel).join('; ') },
      {
        header: 'Status',
        value: (member) => (member.status === 'active' ? 'Active' : 'Suspended'),
      },
    ],
  });

  return (
    <>
      {members.length > 0 && view.toolbar}
      <DataTable
        caption={caption}
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(member) => member.id}
        sort={view.sort}
        onSortChange={view.onSortChange}
        empty={view.narrowed ? <p className="text-body text-muted">No members match.</p> : empty}
        onOpenRow={(member) => {
          onChangeRoles(member);
        }}
        onHelp={onHelp}
      />
      {view.pager}
    </>
  );
}

export interface InvitationsTableProps {
  invitations: readonly Invitation[];
  /** The funder's time zone, or null for the browser's. */
  zone: string | null;
  empty: ReactNode;
  onRevoke: (invitation: Invitation) => void;
}

export function InvitationsTable({ invitations, zone, empty, onRevoke }: InvitationsTableProps) {
  const columns: readonly Column<Invitation>[] = [
    { key: 'email', header: 'Email', rowHeader: true, cell: (invitation) => invitation.email },
    { key: 'roles', header: 'Roles', cell: (invitation) => <Roles roles={invitation.roles} /> },
    {
      key: 'expires',
      header: 'Expires',
      cell: (invitation) => {
        const when = formatWhen(invitation.expiresAt, zone ?? undefined);
        if (invitation.expired === true) {
          return `Ran out on ${when} before they joined. Invite them again.`;
        }
        return invitation.ended === true
          ? 'Ended, because whoever sent it can no longer invite people. Invite them again.'
          : when;
      },
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (invitation) => (
        <Button
          variant="dangerOutline"
          onClick={() => {
            onRevoke(invitation);
          }}
        >
          Revoke invitation <span className="sr-only">to {invitation.email}</span>
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      caption="Invitations waiting to be accepted"
      captionHidden
      columns={columns}
      rows={invitations}
      rowKey={(invitation) => invitation.id}
      empty={empty}
    />
  );
}
