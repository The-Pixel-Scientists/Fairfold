// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where Membership opens: what is waiting for someone, each count a link to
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
import { count, counted, LinkButton, money, SetUp, WaitingList } from '@pixel-scientists/ui/tool';
import type { WaitingItem } from '@pixel-scientists/ui/tool';

import { setUpMembership } from '../contracts/index.ts';
import type { Overview } from '../contracts/index.ts';
import { loadOverview } from './loaders.ts';
import { Gate } from './Page.tsx';
import {
  APPLICATIONS_PATH,
  EVENTS_PATH,
  MEMBERS_PATH,
  MEMBERSHIP_SETTINGS_PATH,
  MONEY_PATH,
  NEW_EVENT_PATH,
  IMPORT_MEMBERS_PATH,
  NEW_MEMBER_PATH,
  REVIEWS_PATH,
} from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { applicationColumns, eventColumns, memberColumns } from './tables.tsx';

/** Asks for the suggested grades, rules and lists, before anything else can be done. */
function Start({ onDone }: { onDone: () => void }) {
  return (
    <SetUp
      title="Set membership up"
      may={useCan('membership.settings.manage')}
      waiting={{
        title: 'Membership is not set up yet',
        words:
          'Someone who may change Membership’s settings needs to set it up first. Then members, applications and subscriptions appear here.',
      }}
      start={() => call(setUpMembership, {})}
      onDone={onDone}
    >
      <p>
        Fairfold suggests a few grades, when to ask for renewals, and lists for ways to pay and
        reasons for leaving. All of it is yours to rename, price, add to or take away in Settings,
        and nobody can apply on the portal until you open a grade.
      </p>
    </SetUp>
  );
}

function waitingOf({ waiting }: Overview, develop: boolean): readonly WaitingItem[] {
  return [
    {
      to: `${APPLICATIONS_PATH}?status=waiting`,
      label: 'Applications to answer',
      n: waiting.applications,
    },
    {
      to: `${APPLICATIONS_PATH}?status=asked`,
      label: 'Applications to approve',
      n: waiting.toApprove,
    },
    { to: `${MEMBERS_PATH}?standing=unpaid`, label: 'Never paid yet', n: waiting.unpaid },
    { to: `${MEMBERS_PATH}?waiting=renewal`, label: 'Due to renew soon', n: waiting.renewals },
    { to: `${MEMBERS_PATH}?standing=late`, label: 'Late to renew', n: waiting.late },
    { to: `${MEMBERS_PATH}?standing=over`, label: 'Time to renew has run out', n: waiting.over },
    { to: `${MONEY_PATH}?status=overdue`, label: 'Amounts paid late', n: waiting.overdue },
    {
      to: `${MONEY_PATH}?status=ahead`,
      label: 'Paid ahead by people who left',
      n: waiting.paidAhead,
    },
    {
      to: `${MEMBERS_PATH}?waiting=contact`,
      label: 'Organisations with nobody to write to',
      n: waiting.noContact,
    },
    {
      to: `${EVENTS_PATH}?when=past`,
      label: 'Events with attendance to record',
      n: waiting.attendance,
    },
    ...(develop
      ? [{ to: REVIEWS_PATH, label: 'Development records to check', n: waiting.reviews }]
      : []),
  ];
}

function FirstSteps() {
  const configure = useCan('membership.settings.manage');
  const manage = useCan('membership.records.manage');
  const events = useCan('membership.events.manage');
  return (
    <Panel title="Start here">
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-body text-ink">
        {configure && (
          <li>
            <Link to={MEMBERSHIP_SETTINGS_PATH}>Set your grades and what each costs</Link>, then
            open the ones people can apply for on the portal.
          </li>
        )}
        {manage && (
          <li>
            <Link to={IMPORT_MEMBERS_PATH}>Bring in the members you have already</Link>, with the
            day their term ends, so Fairfold can ask them to renew.
          </li>
        )}
        {events && (
          <li>
            <Link to={NEW_EVENT_PATH}>Plan an event for members</Link>.
          </li>
        )}
      </ol>
    </Panel>
  );
}

function Ready({ overview }: { overview: Overview }) {
  const timeZone = useTenantTimeZone();
  const develop = useCan('membership.development.read');
  const { now, currency, applications, over, events } = overview;
  return (
    <>
      <Stats
        label="Membership now"
        items={[
          {
            label: 'Members',
            value: <Link to={MEMBERS_PATH}>{count(now.members)}</Link>,
            detail:
              now.organisations === 0
                ? undefined
                : counted(now.organisations, 'is an organisation', 'are organisations'),
          },
          { label: 'Paid this month', value: money(now.paidMinor, currency) },
          {
            label: 'Still to pay',
            value: <Link to={`${MONEY_PATH}?status=open`}>{money(now.owedMinor, currency)}</Link>,
          },
          {
            label: 'Events coming up',
            value: <Link to={EVENTS_PATH}>{count(now.comingEvents)}</Link>,
          },
        ]}
      />
      {now.members === 0 && applications.length === 0 && <FirstSteps />}
      <Panel title="What needs doing">
        <WaitingList items={waitingOf(overview, develop)} />
      </Panel>
      {applications.length > 0 && (
        <Panel
          title="Waiting longest for an answer"
          actions={<Link to={APPLICATIONS_PATH}>All applications</Link>}
        >
          <DataTable
            caption="Applications waiting longest"
            captionHidden
            columns={applicationColumns(timeZone).filter(({ key }) => key !== 'decided')}
            rows={applications}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
      {over.length > 0 && (
        <Panel
          title="Should their membership lapse?"
          actions={<Link to={`${MEMBERS_PATH}?standing=over`}>All of them</Link>}
        >
          <div className="flex flex-col gap-3">
            <p className="max-w-prose text-body text-muted">
              Their term ended and the time you allow to renew has gone. They keep what they have
              until someone here decides.
            </p>
            <DataTable
              caption="Members whose time to renew has run out"
              captionHidden
              columns={memberColumns(currency).filter(
                ({ key }) => key !== 'standing' && key !== 'joined',
              )}
              rows={over}
              rowKey={(row) => row.id}
            />
          </div>
        </Panel>
      )}
      {events.length > 0 && (
        <Panel title="Next events" actions={<Link to={EVENTS_PATH}>All events</Link>}>
          <DataTable
            caption="The next events for members"
            captionHidden
            columns={eventColumns(currency)}
            rows={events}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
    </>
  );
}

function Body() {
  const { state, retry } = useLoad(loadOverview);
  return (
    <WhenLoaded state={state} label="Loading membership" retry={retry}>
      {(overview) => (overview.setUp ? <Ready overview={overview} /> : <Start onDone={retry} />)}
    </WhenLoaded>
  );
}

export default function OverviewPage() {
  const manage = useCan('membership.records.manage');
  return (
    <Gate permission="membership.records.read" title="Membership">
      <PageHeader
        title="Membership"
        description="Who belongs, what is waiting for someone, and what comes up next."
        actions={manage && <LinkButton to={NEW_MEMBER_PATH}>Add a member</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
