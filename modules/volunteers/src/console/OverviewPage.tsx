// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where Volunteers opens: what is waiting for someone, each count a link to
// the list it counts, then the first few of each worth starting with.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Panel,
  Stats,
  useCan,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { setUpVolunteering, wholeHours } from '../contracts/index.ts';
import type { Overview } from '../contracts/index.ts';
import { loadOverview } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import {
  APPLICATIONS_PATH,
  CHECKS_PATH,
  CLAIMS_PATH,
  FIGURES_PATH,
  HOURS_PATH,
  NEW_ROLE_PATH,
  NEW_VOLUNTEER_PATH,
  PEOPLE_PATH,
  SHIFTS_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEER_SETTINGS_PATH,
} from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { applicationColumns, evidenceColumns, shiftColumns } from './tables.tsx';
import { count } from './words.ts';

/** Asks for the suggested stages, checks and lists, before anything else can be done. */
function SetUp({ onDone }: { onDone: () => void }) {
  const configure = useCan('volunteers.settings.manage');
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(false);
  if (!configure) {
    return (
      <EmptyState title="Volunteering is not set up yet">
        <p>
          Someone who may change Volunteers’ settings needs to set it up first. Then roles, people
          and shifts appear here.
        </p>
      </EmptyState>
    );
  }
  const start = async () => {
    setPending(true);
    setProblem('');
    try {
      await call(setUpVolunteering, {});
      onDone();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      setPending(false);
    }
  };
  return (
    <EmptyState
      title="Set volunteering up"
      action={
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            aria-disabled={pending || undefined}
            onClick={() => {
              if (!pending) void start();
            }}
          >
            Use the suggested set-up
          </Button>
          {problem !== '' && (
            <p role="alert" className="font-medium text-danger">
              {problem}
            </p>
          )}
        </div>
      }
    >
      <p>
        Fairfold suggests stages from applying to leaving, references and checks to ask for, and
        lists for expenses, thank-yous and reasons for leaving. All of it is yours to rename, add to
        or take away in Settings, before or after you start.
      </p>
    </EmptyState>
  );
}

interface Waiting {
  to: string;
  label: string;
  n: number;
}

function waitingOf({ waiting }: Overview): readonly Waiting[] {
  return [
    { to: APPLICATIONS_PATH, label: 'People applying', n: waiting.applications },
    { to: `${CHECKS_PATH}?state=lapsed`, label: 'Checks and training lapsed', n: waiting.lapsed },
    { to: `${CHECKS_PATH}?state=missing`, label: 'Never asked for', n: waiting.missing },
    { to: `${CHECKS_PATH}?state=soon`, label: 'Lapsing soon', n: waiting.lapsingSoon },
    {
      to: `${SHIFTS_PATH}?show=unfilled`,
      label: 'Places to fill in the next fortnight',
      n: waiting.placesToFill,
    },
    {
      to: `${SHIFTS_PATH}?show=unrecorded`,
      label: 'Shifts with attendance to record',
      n: waiting.attendance,
    },
    { to: `${HOURS_PATH}?status=logged`, label: 'Hours to confirm', n: waiting.hours },
    { to: `${CLAIMS_PATH}?status=claimed`, label: 'Expenses to check', n: waiting.claimsToCheck },
    { to: `${CLAIMS_PATH}?status=asked`, label: 'Expenses to approve', n: waiting.claimsToApprove },
    { to: `${CLAIMS_PATH}?status=approved`, label: 'Expenses to pay', n: waiting.claimsToPay },
  ];
}

function WaitingList({ overview }: { overview: Overview }) {
  const all = waitingOf(overview);
  const due = all.filter(({ n }) => n > 0);
  if (due.length === 0) {
    return <p className="text-body text-muted">Nothing is waiting for anyone.</p>;
  }
  return (
    <ul className="grid gap-x-8 sm:grid-cols-2">
      {due.map(({ to, label, n }) => (
        <li
          key={to}
          className="flex items-baseline justify-between gap-4 border-b border-divider py-2.5 text-body"
        >
          <Link to={to}>{label}</Link>
          <span className="font-semibold text-ink tabular-nums">{count(n)}</span>
        </li>
      ))}
    </ul>
  );
}

function Ready({ overview }: { overview: Overview }) {
  const timeZone = useTenantTimeZone();
  const { now, applications, shifts, evidence } = overview;
  const fresh = now.active === 0 && now.applying === 0 && now.openRoles === 0;
  return (
    <>
      <Stats
        label="Volunteering now"
        items={[
          {
            label: 'Active volunteers',
            value: <Link to={`${PEOPLE_PATH}?state=active`}>{count(now.active)}</Link>,
          },
          { label: 'Applying', value: <Link to={APPLICATIONS_PATH}>{count(now.applying)}</Link> },
          {
            label: 'Open roles',
            value: <Link to={VOLUNTEER_ROLES_PATH}>{count(now.openRoles)}</Link>,
          },
          {
            label: 'Time given',
            value: <Link to={FIGURES_PATH}>{wholeHours(now.minutesLastYear)}</Link>,
            detail: 'Confirmed in the last twelve months',
          },
        ]}
      />
      {fresh && <FirstSteps />}
      <Panel title="Waiting for someone">
        <WaitingList overview={overview} />
      </Panel>
      {applications.length > 0 && (
        <Panel
          title="Waiting longest to hear"
          actions={<Link to={APPLICATIONS_PATH}>All applications</Link>}
        >
          <DataTable
            caption="Applications waiting longest at their stage"
            captionHidden
            columns={applicationColumns(timeZone)}
            rows={applications}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
      {shifts.length > 0 && (
        <Panel
          title="Next shifts with places to fill"
          actions={<Link to={SHIFTS_PATH}>All shifts</Link>}
        >
          <DataTable
            caption="The next shifts that still have places"
            captionHidden
            columns={shiftColumns(timeZone)}
            rows={shifts}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
      {evidence.length > 0 && (
        <Panel
          title="Lapsed or lapsing first"
          actions={<Link to={CHECKS_PATH}>All references and checks</Link>}
        >
          <DataTable
            caption="Checks and training that lapse first"
            captionHidden
            columns={evidenceColumns}
            rows={evidence}
            rowKey={(row) => `${row.volunteerId}:${row.requirement.id}:${row.id ?? 'missing'}`}
          />
        </Panel>
      )}
    </>
  );
}

function FirstSteps() {
  const roles = useCan('volunteers.roles.manage');
  const manage = useCan('volunteers.records.manage');
  const configure = useCan('volunteers.settings.manage');
  return (
    <Panel title="Start here">
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-body text-ink">
        {configure && (
          <li>
            <Link to={VOLUNTEER_SETTINGS_PATH}>Check the stages, checks and lists</Link> use your
            organisation’s words.
          </li>
        )}
        {roles && (
          <li>
            <Link to={NEW_ROLE_PATH}>Make a role</Link>, then open it so people can apply on the
            portal.
          </li>
        )}
        {manage && (
          <li>
            <Link to={NEW_VOLUNTEER_PATH}>Add the people who already volunteer</Link>, so their
            shifts, hours and checks can be kept here.
          </li>
        )}
      </ol>
    </Panel>
  );
}

function Body() {
  const { state, retry } = useLoad(loadOverview);
  return (
    <WhenLoaded state={state} label="Loading volunteering" retry={retry}>
      {(overview) => (overview.setUp ? <Ready overview={overview} /> : <SetUp onDone={retry} />)}
    </WhenLoaded>
  );
}

export default function OverviewPage() {
  const manage = useCan('volunteers.records.manage');
  return (
    <Gate permission="volunteers.records.read" title="Volunteers">
      <PageHeader
        title="Volunteers"
        description="Who volunteers, what is waiting for someone, and what comes up next."
        actions={manage && <LinkButton to={NEW_VOLUNTEER_PATH}>Add a volunteer</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
