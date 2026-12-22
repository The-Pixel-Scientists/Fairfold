// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { addDays, todayIn } from '@pixel-scientists/domain/platform';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  Link,
  LongText,
  Meter,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useRecordTitle,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import {
  formatDay,
  formatInstantDay,
  getVolunteerRoleHistory,
  removeVolunteerRole,
  setVolunteerRoleStatus,
  wholeHours,
} from '../contracts/index.ts';
import type { Role } from '../contracts/index.ts';
import { loadRole, pageOfShifts, pageOfVolunteers } from './loaders.ts';
import { usePaged } from './paged.ts';
import { PagedTable } from './PagedTable.tsx';
import { ConfirmDialog, Gate, LinkButton, None, useParam } from './Page.tsx';
import {
  APPLICATIONS_PATH,
  editRolePath,
  FIGURES_PATH,
  formPath,
  NEW_SHIFT_PATH,
  PEOPLE_PATH,
  SHIFTS_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEERS_PATH,
} from './paths.ts';
import { VolunteerLink } from './PersonName.tsx';
import { shiftColumns } from './tables.tsx';
import { count, requirementKindWords, roleStatusWords } from './words.ts';

function History({ roleId }: { roleId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getVolunteerRoleHistory, { params: { roleId }, query }),
    [roleId],
  );
  return <RecordHistory load={load} what="this role" />;
}

function People({ role }: { role: Role }) {
  const paged = usePaged(pageOfVolunteers, JSON.stringify({ role: role.id, state: 'active' }));
  return (
    <Panel
      title="Active in this role"
      actions={<Link to={`${PEOPLE_PATH}?role=${role.id}`}>Everyone in it</Link>}
    >
      <PagedTable
        paged={paged}
        label="Loading people"
        caption="People active in this role"
        columns={[
          {
            key: 'person',
            header: 'Volunteer',
            rowHeader: true,
            cell: (row) => <VolunteerLink volunteerId={row.id} person={row.person} />,
          },
          { key: 'since', header: 'Since', cell: (row) => formatDay(row.sinceOn) },
          {
            key: 'hours',
            header: 'Last 12 months',
            align: 'end',
            cell: (row) => wholeHours(row.minutesLastYear),
          },
          {
            key: 'missing',
            header: 'Checks to see to',
            align: 'end',
            cell: (row) =>
              row.missing === 0 ? (
                <None words="None" />
              ) : (
                <Tag tone="warning">{count(row.missing)}</Tag>
              ),
          },
        ]}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">No one is active in it yet.</p>}
      />
    </Panel>
  );
}

function Shifts({ role }: { role: Role }) {
  const timeZone = useTenantTimeZone();
  const manage = useCan('volunteers.records.manage');
  const [today] = useState(() => todayIn(timeZone));
  const paged = usePaged(
    pageOfShifts,
    JSON.stringify({ role: role.id, from: today, to: addDays(today, 28) }),
  );
  return (
    <Panel
      title="Shifts in the next four weeks"
      actions={
        <>
          <Link to={`${SHIFTS_PATH}?role=${role.id}`}>All its shifts</Link>
          {manage && role.status !== 'draft' && (
            <Link to={`${NEW_SHIFT_PATH}?role=${role.id}`}>Make a shift</Link>
          )}
        </>
      }
    >
      <PagedTable
        paged={paged}
        label="Loading shifts"
        caption="Shifts in the next four weeks"
        columns={shiftColumns(timeZone).filter(({ key }) => key !== 'role')}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">No shifts are planned.</p>}
      />
    </Panel>
  );
}

function RoleView({ initial }: { initial: Role }) {
  const navigate = useNavigate();
  const manage = useCan('volunteers.roles.manage');
  const forms = useCan('forms.forms.manage');
  const timeZone = useTenantTimeZone();
  const [role, setRole] = useState(initial);
  const [asking, setAsking] = useState<'open' | 'close' | 'remove' | null>(null);
  const [said, setSaid] = useState('');
  useRecordTitle(role.title);
  const status = roleStatusWords[role.status];
  const close = () => {
    setAsking(null);
  };
  const setStatus = (to: 'open' | 'closed') => async () => {
    setRole(
      await call(setVolunteerRoleStatus, { params: { roleId: role.id }, body: { status: to } }),
    );
    setSaid(
      to === 'open' ? 'The role is open. People can apply on the portal.' : 'The role is closed.',
    );
    close();
  };
  return (
    <>
      <PageHeader
        title={role.title}
        eyebrow={<Tag tone={status.tone}>{status.label}</Tag>}
        description={role.summary}
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'Roles', to: VOLUNTEER_ROLES_PATH },
          { label: role.title },
        ]}
        actions={
          manage && (
            <>
              <LinkButton to={editRolePath(role.id)}>Change role</LinkButton>
              {role.status === 'open' ? (
                <Button
                  onClick={() => {
                    setAsking('close');
                  }}
                >
                  Close role
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => {
                    setAsking('open');
                  }}
                >
                  Open role
                </Button>
              )}
              {role.removable && (
                <Button
                  onClick={() => {
                    setAsking('remove');
                  }}
                >
                  Remove
                </Button>
              )}
            </>
          )
        }
      />
      <p role="status" className="text-body text-ink empty:hidden">
        {said}
      </p>
      <Stats
        label="This role now"
        items={[
          { label: 'Active', value: count(role.active) },
          {
            label: 'Applying',
            value: <Link to={`${APPLICATIONS_PATH}?role=${role.id}`}>{count(role.applying)}</Link>,
          },
          { label: 'Taking a break', value: count(role.paused) },
          {
            label: 'Time given',
            value: (
              <Link to={`${FIGURES_PATH}?role=${role.id}`}>{wholeHours(role.minutesLastYear)}</Link>
            ),
            detail: `Last twelve months. ${wholeHours(role.minutes)} ever`,
          },
          {
            label: 'Places to fill',
            value: count(role.placesToFill),
            detail: `Across ${count(role.shiftsToCome)} shifts to come`,
          },
        ]}
      />
      {role.places !== null && (
        <Meter
          label="People needed"
          value={role.active}
          max={role.places}
          valueText={`${count(role.active)} of ${count(role.places)}`}
          tone={role.active >= role.places ? 'success' : 'accent'}
        />
      )}
      <Panel title="About the role">
        <SummaryList
          items={[
            { term: 'Where', value: role.place === '' ? 'Not said' : role.place },
            { term: 'How much time', value: role.commitment === '' ? 'Not said' : role.commitment },
            {
              term: 'Last day to apply',
              value: role.closesOn === null ? 'No last day' : formatDay(role.closesOn),
            },
            {
              term: 'Application form',
              value:
                role.applicationFormId === null ? (
                  'None: people send a short message'
                ) : forms ? (
                  <Link to={formPath(role.applicationFormId)}>
                    {role.applicationForm ?? 'Untitled form'}
                  </Link>
                ) : (
                  (role.applicationForm ?? 'A form')
                ),
            },
            { term: 'Looked after by', value: role.lead?.name ?? 'No one yet' },
            {
              term: 'What it asks for',
              value:
                role.requirements.length === 0
                  ? 'Nothing'
                  : role.requirements
                      .map(
                        ({ name, kind }) => `${name} (${requirementKindWords[kind].toLowerCase()})`,
                      )
                      .join(', '),
            },
            ...(role.openedAt === null
              ? []
              : [{ term: 'First opened', value: formatInstantDay(role.openedAt, timeZone) }]),
          ]}
        />
        {role.description !== '' && (
          <div className="mt-5">
            <LongText label="what it involves" lines={8}>
              {role.description}
            </LongText>
          </div>
        )}
      </Panel>
      <People role={role} />
      <Shifts role={role} />
      <Panel title="History">
        <History key={role.updatedAt} roleId={role.id} />
      </Panel>
      {asking === 'open' && (
        <ConfirmDialog
          title={`Open ${role.title}?`}
          description="Anyone can read it on the portal, and people who sign in can apply."
          submit="Open role"
          onClose={close}
          action={setStatus('open')}
        />
      )}
      {asking === 'close' && (
        <ConfirmDialog
          title={`Close ${role.title}?`}
          description="It comes off the portal and nobody new can apply. People already in it carry on."
          submit="Close role"
          onClose={close}
          action={setStatus('closed')}
        />
      )}
      {asking === 'remove' && (
        <ConfirmDialog
          title={`Remove ${role.title}?`}
          description="Nobody has ever been in it. It cannot be brought back."
          submit="Remove role"
          tone="danger"
          onClose={close}
          action={async () => {
            await call(removeVolunteerRole, { params: { roleId: role.id } });
            navigate(VOLUNTEER_ROLES_PATH);
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadRole, useParam('roleId'));
  return (
    <WhenLoaded state={state} label="Loading the role" retry={retry}>
      {(role) => <RoleView key={role.id} initial={role} />}
    </WhenLoaded>
  );
}

export default function RolePage() {
  return (
    <Gate permission="volunteers.records.read" title="Role">
      <Loaded />
    </Gate>
  );
}
