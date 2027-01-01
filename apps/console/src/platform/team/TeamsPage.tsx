// SPDX-License-Identifier: AGPL-3.0-or-later

import { listTeams } from '@pixel-scientists/domain/platform/team';
import { formatNumber } from '@pixel-scientists/domain/platform';
import type { TeamSummary } from '@pixel-scientists/domain/platform/team';
import {
  AccessAdvice,
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  PageHeading,
  Tag,
  WhenLoaded,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { TEAMS_PATH, TEAM_PATH } from './paths.ts';
import { ConfirmDialog, NameDialog } from './TeamDialogs.tsx';
import { useTeamChanges } from './useTeamChanges.tsx';

type Open = { kind: 'create' } | { kind: 'rename' | 'archive' | 'restore'; team: TeamSummary };

const loadTeams = () => callApi(listTeams, {}).then(({ teams }) => teams);

const plural = (count: number, one: string, many: string) =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;

function TeamsView() {
  const { state, retry } = useLoad(loadTeams);
  const managesMembers = useCan('platform.members.manage');
  const [changes, setChanges] = useState<readonly TeamSummary[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);

  const teams = changes ?? (state.status === 'ready' ? state.value : null);
  const done = useTeamChanges(({ team }) => {
    if (teams !== null) {
      const known = teams.some(({ id }) => id === team.id);
      setChanges(known ? teams.map((one) => (one.id === team.id ? team : one)) : [...teams, team]);
    }
    setOpen(null);
  });
  const common = {
    run: done.run,
    hidden: done.asking,
    onClose: () => {
      setOpen(null);
    },
  };
  const create = () => {
    setOpen({ kind: 'create' });
  };

  const shown = (teams ?? []).filter(({ archivedAt }) => showArchived || archivedAt === null);
  const hasArchived = (teams ?? []).some(({ archivedAt }) => archivedAt !== null);

  const columns: readonly Column<TeamSummary>[] = [
    {
      key: 'name',
      header: 'Team',
      rowHeader: true,
      cell: (team) => <Link to={`${TEAMS_PATH}/${team.id}`}>{team.name}</Link>,
    },
    { key: 'members', header: 'Members', align: 'end', cell: (team) => team.memberCount },
    {
      key: 'status',
      header: 'Status',
      cell: (team) =>
        team.archivedAt === null ? <Tag tone="success">Active</Tag> : <Tag>Archived</Tag>,
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (team) =>
        team.archivedAt !== null ? (
          <Button
            onClick={() => {
              setOpen({ kind: 'restore', team });
            }}
          >
            Restore <span className="sr-only">{team.name}</span>
          </Button>
        ) : (
          <span className="flex justify-end gap-2">
            <Button
              onClick={() => {
                setOpen({ kind: 'rename', team });
              }}
            >
              Rename <span className="sr-only">{team.name}</span>
            </Button>
            <Button
              variant="dangerOutline"
              onClick={() => {
                setOpen({ kind: 'archive', team });
              }}
            >
              Archive <span className="sr-only">{team.name}</span>
            </Button>
          </span>
        ),
    },
  ];

  return (
    <>
      {/* The heading is always here, so the router's focus on it survives the loading. */}
      <PageHeader
        title="Teams"
        {...(teams !== null && {
          description: `${plural(teams.filter(({ archivedAt }) => archivedAt === null).length, 'team', 'teams')}. A team decides which records its members can reach. It does not give anyone a permission; roles do that, on the Team page.`,
          actions: (
            <Button variant="primary" onClick={create}>
              Create team
            </Button>
          ),
        })}
      />
      <WhenLoaded state={state} label="Loading teams" retry={retry}>
        {() => (
          <>
            {done.status}
            {teams?.length === 0 ? (
              <EmptyState
                title="No teams yet"
                action={
                  <Button variant="primary" onClick={create}>
                    Create team
                  </Button>
                }
              >
                <p>
                  A team is a group of members that records can be assigned to, so everyone in it
                  can reach them. Create a team, add its members, then assign records to it.
                </p>
              </EmptyState>
            ) : (
              <div className="flex flex-col gap-3">
                {hasArchived && (
                  <Checkbox
                    label="Show archived teams"
                    checked={showArchived}
                    onCheckedChange={setShowArchived}
                  />
                )}
                <DataTable
                  caption="Teams"
                  captionHidden
                  columns={columns}
                  rows={shown}
                  rowKey={(team) => team.id}
                  empty={
                    <p className="text-muted">
                      No active teams. Choose Show archived teams to see the rest.
                    </p>
                  }
                />
              </div>
            )}
            {open?.kind === 'create' && <NameDialog {...common} />}
            {open?.kind === 'rename' && <NameDialog {...common} team={open.team} />}
            {open?.kind === 'archive' && (
              <ConfirmDialog
                {...common}
                danger
                title={`Archive ${open.team.name}?`}
                description={
                  <>
                    <p>
                      Its members will no longer see records assigned to it. A restricted case that
                      only this team is on is left with nobody who can open it, so put somebody else
                      on those first.
                    </p>
                    <p className="mt-2">You can restore the team later, with its members.</p>
                  </>
                }
                submit="Archive team"
                change={{ kind: 'archive', team: open.team }}
              />
            )}
            {open?.kind === 'restore' && (
              <ConfirmDialog
                {...common}
                title={`Restore ${open.team.name}?`}
                description={`${plural(open.team.memberCount, 'member', 'members')} will see the records assigned to it again.`}
                submit="Restore team"
                change={{ kind: 'restore', team: open.team }}
              />
            )}
            {done.dialog}
          </>
        )}
      </WhenLoaded>
      <p className="text-body text-muted">
        To change what someone can do,{' '}
        {managesMembers ? 'change' : 'ask an administrator to change'} their roles on the{' '}
        {managesMembers ? <Link to={TEAM_PATH}>Team page</Link> : 'Team page'}.
      </p>
    </>
  );
}

function Cannot() {
  return (
    <>
      <PageHeading>Teams</PageHeading>
      <EmptyState title="You cannot manage teams">
        <AccessAdvice />
      </EmptyState>
    </>
  );
}

/** Teams for administrators: who is in each, and so which records they can reach. */
export default function TeamsPage() {
  const allowed = useCan('platform.teams.manage');
  return <div className="flex flex-col gap-stack">{allowed ? <TeamsView /> : <Cannot />}</div>;
}
