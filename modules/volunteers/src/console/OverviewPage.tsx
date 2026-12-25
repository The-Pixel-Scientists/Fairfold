// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where Volunteers opens: what is waiting for someone, each count a link to
// the list it counts, then the first few of each worth starting with.

import { call } from '@pixel-scientists/domain/api';
import {
  DataTable,
  Link,
  PageHeader,
  Panel,
  Stats,
  useCan,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { LinkButton, SetUp, WaitingList, count } from '@pixel-scientists/ui/tool';
import type { WaitingItem } from '@pixel-scientists/ui/tool';
import { setUpVolunteering, wholeHours } from '../contracts/index.ts';
import type { Overview } from '../contracts/index.ts';
import { loadOverview } from './loaders.ts';
import { Gate } from './Page.tsx';
import {
  APPLICATIONS_PATH,
  CHECKS_PATH,
  CLAIMS_PATH,
  FIGURES_PATH,
  HOURS_PATH,
  NEW_ROLE_PATH,
  IMPORT_VOLUNTEERS_PATH,
  NEW_VOLUNTEER_PATH,
  PEOPLE_PATH,
  SHIFTS_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEER_SETTINGS_PATH,
} from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { applicationColumns, evidenceColumns, shiftColumns } from './tables.tsx';

/** Asks for the suggested stages, checks and lists, before anything else can be done. */
function Start({ onDone }: { onDone: () => void }) {
  return (
    <SetUp
      title="Set volunteering up"
      may={useCan('volunteers.settings.manage')}
      waiting={{
        title: 'Volunteering is not set up yet',
        words:
          'Someone who may change Volunteers’ settings needs to set it up first. Then roles, people and shifts appear here.',
      }}
      start={() => call(setUpVolunteering, {})}
      onDone={onDone}
    >
      <p>
        Fairfold suggests stages from applying to leaving, references and checks to ask for, and
        lists for expenses, thank-yous and reasons for leaving. All of it is yours to rename, add to
        or take away in Settings, before or after you start.
      </p>
    </SetUp>
  );
}

function waitingOf({ waiting }: Overview): readonly WaitingItem[] {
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
      <Panel title="What needs doing">
        <WaitingList items={waitingOf(overview)} />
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
            <Link to={IMPORT_VOLUNTEERS_PATH}>Bring in the people who already volunteer</Link>, so
            their shifts, hours and checks can be kept here.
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
      {(overview) => (overview.setUp ? <Ready overview={overview} /> : <Start onDone={retry} />)}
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
