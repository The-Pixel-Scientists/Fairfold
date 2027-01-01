// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's status and the people looking after it, each over time (#205).
// The status that stands and the current holder of each role come first;
// the history is a click away. Statuses and roles are named in the funder's
// own words.

import { call } from '@pixel-scientists/domain/api';
import type { WordingKey } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  DataTable,
  DateInput,
  Disclosure,
  FormField,
  Notice,
  Panel,
  SaidNotice,
  Select,
  Tag,
  useCan,
  useLoad,
  useWording,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  defaultGrantRoles,
  endGrantRole,
  getLifecycle,
  giveGrantRole,
  lifecycleStatuses,
  setGrantStatus,
} from '../../contracts/index.ts';
import type { GrantRole, Lifecycle, LifecycleStatus } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { loadMentionable } from '../submissions/notes/loaders.ts';

const loadLifecycle = (submissionId: string) => call(getLifecycle, { params: { submissionId } });

type Role = Lifecycle['roles'][number];
type Change = Lifecycle['history'][number];

const statusKeys = Object.keys(lifecycleStatuses) as LifecycleStatus[];
const roleKeys = Object.keys(defaultGrantRoles) as GrantRole[];

const statusTones = {
  under_offer: 'info',
  awarded: 'success',
  offer_withdrawn: 'neutral',
  completed: 'success',
  closed_incomplete: 'warning',
} as const;

/** The funder's word for a status or role, or the key where it is not one Fairfold ships. */
function useLifecycleWords() {
  const word = useWording();
  return {
    status: (status: LifecycleStatus) => word(`grant_status.${status}` as WordingKey),
    role: (role: string) =>
      role in defaultGrantRoles ? word(`grant_role.${role}` as WordingKey) : role,
  };
}

const nameOf = (person: { name: string | null }) => person.name ?? 'A former member';

function StatusForm({
  submissionId,
  current,
  onSaved,
}: {
  submissionId: string;
  current: LifecycleStatus | null;
  onSaved: (next: Lifecycle) => void;
}) {
  const today = useTenantToday();
  const words = useLifecycleWords();
  const [status, setStatus] = useState<LifecycleStatus>(
    statusKeys.find((key) => key !== current) ?? 'awarded',
  );
  const [day, setDay] = useState<string | null>(today);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (day === null || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          setProblem('Enter the date the status took effect, such as 1 4 2027.');
          return;
        }
        setBusy(true);
        setProblem('');
        call(setGrantStatus, {
          params: { submissionId },
          body: { status, effectiveOn: day },
        })
          .then(onSaved)
          .catch((error: unknown) => {
            setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <FormField id="grant-status" label="New status">
        <Select
          value={status}
          onChange={(event) => {
            setStatus(event.currentTarget.value as LifecycleStatus);
          }}
        >
          {statusKeys.map((key) => (
            <option key={key} value={key}>
              {words.status(key)}
            </option>
          ))}
        </Select>
      </FormField>
      <DateInput legend="From" id="grant-status-from" value={day} onChange={setDay} />
      <div>
        <Button type="submit" disabled={busy}>
          Change the status
        </Button>
      </div>
    </form>
  );
}

function RoleForm({
  submissionId,
  onSaved,
}: {
  submissionId: string;
  onSaved: (next: Lifecycle) => void;
}) {
  const today = useTenantToday();
  const words = useLifecycleWords();
  const { state } = useLoad(loadMentionable, submissionId);
  const [role, setRole] = useState<GrantRole>('case_officer');
  const [member, setMember] = useState('');
  const [day, setDay] = useState<string | null>(today);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const members = state.status === 'ready' ? state.value.members : [];
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (member === '') {
          setProblem('Choose who takes the role.');
          return;
        }
        if (day === null || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          setProblem('Enter the date they start, such as 1 4 2027.');
          return;
        }
        setBusy(true);
        setProblem('');
        call(giveGrantRole, {
          params: { submissionId },
          body: { role, membershipId: member, startsOn: day },
        })
          .then((next) => {
            setMember('');
            onSaved(next);
          })
          .catch((error: unknown) => {
            setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <FormField id="grant-role" label="Role">
        <Select
          value={role}
          onChange={(event) => {
            setRole(event.currentTarget.value as GrantRole);
          }}
        >
          {roleKeys.map((key) => (
            <option key={key} value={key}>
              {words.role(key)}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id="grant-role-member"
        label="Who"
        hint="Anyone at your organisation who can view submissions. Whoever holds the role now stops the day before."
      >
        <Select
          value={member}
          onChange={(event) => {
            setMember(event.currentTarget.value);
          }}
        >
          <option value="">Choose someone</option>
          {members.map((each) => (
            <option key={each.membershipId} value={each.membershipId}>
              {each.name ?? 'A member with no name yet'}
            </option>
          ))}
        </Select>
      </FormField>
      <DateInput legend="From" id="grant-role-from" value={day} onChange={setDay} />
      <div>
        <Button type="submit" disabled={busy}>
          Give the role
        </Button>
      </div>
    </form>
  );
}

function LifecycleView({
  submissionId,
  initial,
  onStatus,
}: {
  submissionId: string;
  initial: Lifecycle;
  onStatus: () => void;
}) {
  const today = useTenantToday();
  const words = useLifecycleWords();
  const canChange = useCan('grants.decisions.record');
  const [lifecycle, setLifecycle] = useState(initial);
  const [editing, setEditing] = useState<'status' | 'role' | null>(null);
  const [notice, setNotice] = useState('');
  /** Why the last action failed. It is not a result, so it does not wear the tick. */
  const [problem, setProblem] = useState('');
  const current = lifecycle.roles.filter((role) => role.endsOn === null);
  const past = lifecycle.roles.filter((role) => role.endsOn !== null);

  const saved = (done: string) => (next: Lifecycle) => {
    setLifecycle(next);
    setEditing(null);
    setProblem('');
    setNotice(done);
  };

  const end = (role: Role) => {
    call(endGrantRole, {
      params: { submissionId, roleId: role.id },
      body: { endsOn: today },
    })
      .then(saved(`${nameOf(role.member)} is no longer ${words.role(role.role).toLowerCase()}.`))
      .catch((error: unknown) => {
        setNotice('');
        setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      });
  };

  const pastColumns: readonly Column<Role>[] = [
    { key: 'role', header: 'Role', rowHeader: true, cell: (role) => words.role(role.role) },
    { key: 'who', header: 'Who', cell: (role) => nameOf(role.member) },
    {
      key: 'when',
      header: 'When',
      cell: (role) => `${formatDate(role.startsOn)} to ${formatDate(role.endsOn ?? role.startsOn)}`,
    },
  ];
  const historyColumns: readonly Column<Change>[] = [
    {
      key: 'status',
      header: 'Status',
      rowHeader: true,
      cell: (change) => words.status(change.status),
    },
    { key: 'from', header: 'From', cell: (change) => formatDate(change.effectiveOn) },
    { key: 'by', header: 'Recorded by', cell: (change) => nameOf(change.recordedBy) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <SaidNotice>{notice}</SaidNotice>
      {problem !== '' && (
        <div role="alert">
          <Notice tone="danger" title={problem} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-medium text-muted">Status</span>
        {lifecycle.status === null ? (
          <span className="text-body text-muted">
            {lifecycle.next === null ? 'None given yet' : 'None in force yet'}
          </span>
        ) : (
          <>
            <Tag tone={statusTones[lifecycle.status.status]}>
              {words.status(lifecycle.status.status)}
            </Tag>
            <span className="text-sm text-muted">
              since {formatDate(lifecycle.status.effectiveOn)}
            </span>
          </>
        )}
        {lifecycle.next !== null && (
          <span className="text-sm text-muted">
            {words.status(lifecycle.next.status)} from {formatDate(lifecycle.next.effectiveOn)}
          </span>
        )}
        {canChange && editing !== 'status' && (
          <Button
            onClick={() => {
              setProblem('');
              setNotice('');
              setEditing('status');
            }}
          >
            Change the status
          </Button>
        )}
      </div>
      {editing === 'status' && (
        <StatusForm
          submissionId={submissionId}
          current={lifecycle.status?.status ?? null}
          onSaved={(next) => {
            saved('The status has changed.')(next);
            onStatus();
          }}
        />
      )}

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium text-muted">Looking after it</h3>
        {current.length === 0 ? (
          <p className="text-body text-muted">No one has a role on this grant yet.</p>
        ) : (
          <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-2">
            {current.map((role) => (
              <div key={role.id} className="contents">
                <dt className="text-body text-muted">{words.role(role.role)}</dt>
                <dd className="text-body text-ink">
                  {nameOf(role.member)}
                  <span className="block text-sm text-muted">
                    since {formatDate(role.startsOn)}
                  </span>
                </dd>
                <dd>
                  {canChange && (
                    <Button
                      onClick={() => {
                        end(role);
                      }}
                    >
                      {/* The words on the button come first in its name (WCAG 2.5.3). */}
                      End today
                      <span className="sr-only">
                        : {nameOf(role.member)}’s role as {words.role(role.role).toLowerCase()}
                      </span>
                    </Button>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {canChange && editing !== 'role' && (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setProblem('');
                setNotice('');
                setEditing('role');
              }}
            >
              Give someone a role
            </Button>
          </div>
        )}
        {editing === 'role' && (
          <RoleForm submissionId={submissionId} onSaved={saved('The role has been given.')} />
        )}
      </div>

      {(past.length > 0 || lifecycle.history.length > 1) && (
        <Disclosure label="History">
          <div className="flex flex-col gap-4">
            {lifecycle.history.length > 0 && (
              <DataTable
                caption="Every status this grant has had"
                columns={historyColumns}
                rows={lifecycle.history}
                rowKey={(change) => change.id}
              />
            )}
            {past.length > 0 && (
              <DataTable
                caption="Who held each role before"
                columns={pastColumns}
                rows={past}
                rowKey={(role) => role.id}
              />
            )}
          </div>
        </Disclosure>
      )}
    </div>
  );
}

/** The grant's status and the people looking after it, with the history behind both. */
export function LifecyclePanel({
  submissionId,
  onStatus,
}: {
  submissionId: string;
  /** Told once the status has changed, as the rest of the page goes by it. */
  onStatus: () => void;
}) {
  const { state, retry } = useLoad(loadLifecycle, submissionId);
  return (
    <Panel title="Status and people">
      <WhenLoaded state={state} label="Loading the grant's status" retry={retry}>
        {(lifecycle) => (
          <LifecycleView submissionId={submissionId} initial={lifecycle} onStatus={onStatus} />
        )}
      </WhenLoaded>
    </Panel>
  );
}
