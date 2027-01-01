// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's first page: what the member has to do next, then what
// their team does. Someone who may only see totals or change the set-up is
// taken to those, since they can open no case.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber, todayIn } from '@pixel-scientists/domain/platform';
import {
  AddToCalendar,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Panel,
  Stats,
  Tag,
  useCan,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { getCaseOverview } from '../contracts/index.ts';
import type { CaseLists, CaseOverview } from '../contracts/index.ts';
import { calendarEntry, CALENDAR_HINT } from './calendar.ts';
import { CaseTable } from './CaseTable.tsx';
import { loadLists } from './loaders.ts';
import { CaseSections, LinkButton, Section } from './Page.tsx';
import {
  ALL_CASES_PATH,
  CASE_SETTINGS_PATH,
  caseCopyPath,
  casePath,
  CASES_PATH,
  EMERGENCY_PATH,
  FIGURES_PATH,
  NEW_CASE_PATH,
  REFERRALS_PATH,
} from './paths.ts';
import { counted, dueWords, formatMoment, labelOf } from './words.ts';

async function loadLanding() {
  const [overview, lists] = await Promise.all([call(getCaseOverview, {}), loadLists()]);
  return { overview, lists };
}

type OfCase = CaseOverview['actions'][number]['case'];

/** Something to do, whose case it is on, and when. */
function Doing({ title, of, children }: { title: ReactNode; of: OfCase; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
      <span className="flex min-w-0 flex-col">
        <span className="wrap-anywhere text-ink">{title}</span>
        <span className="text-sm text-muted">
          <Link to={casePath(of.id)}>{of.clientName}</Link> {of.reference}
        </span>
      </span>
      <span className="text-sm text-muted">{children}</span>
    </li>
  );
}

const list = 'flex flex-col divide-y divide-divider';

function MyWork({ overview, lists }: { overview: CaseOverview; lists: CaseLists }) {
  const zone = useTenantTimeZone();
  const today = todayIn(zone);
  const [now] = useState(() => Date.now());
  const ahead = overview.appointments.filter(({ startsAt }) => Date.parse(startsAt) >= now);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Your appointments">
        {overview.appointments.length === 0 ? (
          <p className="text-body text-muted">Nothing booked with you in the next 7 days.</p>
        ) : (
          <ul role="list" className={list}>
            {overview.appointments.map((item) => (
              <Doing
                key={item.id}
                title={labelOf(lists, 'appointmentKinds', item.kind)}
                of={item.case}
              >
                {Date.parse(item.startsAt) < now ? (
                  <Tag tone="warning">Say if they came</Tag>
                ) : (
                  formatMoment(item.startsAt, zone)
                )}
              </Doing>
            ))}
          </ul>
        )}
        {ahead.length > 0 && (
          <div className="flex flex-col gap-2 pt-3">
            <AddToCalendar
              label="Add these to your calendar"
              entries={ahead.map((item) => calendarEntry(item, item.case))}
            />
            <p className="text-sm text-muted">{CALENDAR_HINT}</p>
          </div>
        )}
      </Panel>
      <Panel title="Your actions">
        {overview.actions.length === 0 ? (
          <p className="text-body text-muted">No action is waiting for you.</p>
        ) : (
          <>
            <ul role="list" className={list}>
              {overview.actions.map((item) => {
                const due = item.dueOn === null ? null : dueWords(item.dueOn, today);
                return (
                  <Doing key={item.id} title={item.title} of={item.case}>
                    {due === null ? (
                      'No date set'
                    ) : due.late ? (
                      <Tag tone="warning">{due.text}</Tag>
                    ) : (
                      due.text
                    )}
                  </Doing>
                );
              })}
            </ul>
            {overview.actionCount > overview.actions.length && (
              <p className="pt-3 text-sm text-muted">
                {`Showing the first ${String(overview.actions.length)} of ${formatNumber(overview.actionCount)}, soonest first.`}
              </p>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}

function Copies({ copies }: { copies: CaseOverview['copiesWaiting'] }) {
  const today = todayIn(useTenantTimeZone());
  return (
    <Panel title="Copies people have asked for">
      <p className="pb-3 text-body text-muted">
        Each of these people asked for what you hold about them. Read the copy before it goes, and
        say whether it was given.
      </p>
      <ul role="list" className={list}>
        {copies.map((item) => {
          const due = dueWords(item.dueOn, today);
          return (
            <Doing
              key={item.id}
              title={<Link to={caseCopyPath(item.id)}>Read the copy</Link>}
              of={item}
            >
              {due.late ? <Tag tone="danger">{due.text}</Tag> : due.text}
            </Doing>
          );
        })}
      </ul>
    </Panel>
  );
}

function Overview() {
  const { state, retry } = useLoad(loadLanding);
  const write = useCan('cases.cases.write');
  const decide = useCan('cases.cases.allocate');
  return (
    <WhenLoaded state={state} label="Loading Case Management" retry={retry}>
      {({ overview, lists }) => {
        const none =
          overview.toDecideCount + overview.waitingCount + overview.openCount === 0 &&
          overview.formCount === 0;
        return (
          <>
            {overview.formCount > 0 && (
              <Notice
                tone="info"
                title={`${counted(overview.formCount, 'referral has', 'referrals have')} come in from a form`}
                action={<LinkButton to={REFERRALS_PATH}>Look at them</LinkButton>}
              >
                <p>Check each one before it becomes a case.</p>
              </Notice>
            )}
            {none ? (
              <EmptyState
                title="No cases you can open"
                action={
                  write && (
                    <LinkButton to={NEW_CASE_PATH} variant="primary">
                      Add a referral
                    </LinkButton>
                  )
                }
              >
                <p>
                  You see a case once you, or a team you are in, are put on it. Ask whoever manages
                  cases if you expected to see some here.
                </p>
              </EmptyState>
            ) : (
              <>
                <Stats
                  label="Cases at a glance"
                  items={[
                    {
                      label: 'To decide',
                      value: overview.toDecideCount,
                      detail: 'Referrals nobody has answered',
                    },
                    {
                      label: 'Waiting to start',
                      value: overview.waitingCount,
                      detail: 'Accepted, not started yet',
                    },
                    {
                      label: 'Your open work',
                      value: overview.mineCount,
                      detail:
                        overview.lateCount === 0
                          ? 'None of it is late'
                          : `${formatNumber(overview.lateCount)} late for contact, a review or a start`,
                    },
                    {
                      label: 'Serious concerns',
                      value: overview.seriousCount,
                      detail: 'Cases with one still open',
                    },
                  ]}
                />
                <MyWork overview={overview} lists={lists} />
                {overview.copiesWaiting.length > 0 && <Copies copies={overview.copiesWaiting} />}
                {overview.toDecide.length > 0 && (
                  <Section
                    title={decide ? 'Referrals to decide' : 'Referrals waiting for a decision'}
                    action={
                      overview.toDecideCount > overview.toDecide.length && (
                        <Link to={`${ALL_CASES_PATH}?state=referred&sort=oldest`}>
                          {`See all ${formatNumber(overview.toDecideCount)}`}
                        </Link>
                      )
                    }
                  >
                    <CaseTable
                      caption="Referrals nobody has answered, oldest first"
                      rows={overview.toDecide}
                      lists={lists}
                      brief
                    />
                  </Section>
                )}
                {overview.late.length > 0 && (
                  <Section
                    title="Your cases that are late"
                    action={
                      overview.lateCount > overview.late.length && (
                        <Link to={`${ALL_CASES_PATH}?view=mine&only=late`}>
                          {`See all ${formatNumber(overview.lateCount)}`}
                        </Link>
                      )
                    }
                  >
                    <CaseTable
                      caption="Your cases past a limit their service sets"
                      rows={overview.late}
                      lists={lists}
                      brief
                    />
                  </Section>
                )}
              </>
            )}
          </>
        );
      }}
    </WhenLoaded>
  );
}

/** Where someone goes who can open no case. It names only what their role does give (#1194). */
function NoCases({ figures, settings }: { figures: boolean; settings: boolean }) {
  const sees = [figures && 'totals', settings && 'settings'].filter(Boolean).join(' and ');
  return (
    <EmptyState
      title={
        settings
          ? 'You can set cases up, but not open one'
          : figures
            ? 'You can see totals, but not open a case'
            : 'You cannot open a case'
      }
      action={
        <span className="flex flex-wrap justify-center gap-3">
          {figures && <LinkButton to={FIGURES_PATH}>See the figures</LinkButton>}
          {settings && <LinkButton to={CASE_SETTINGS_PATH}>Change the settings</LinkButton>}
        </span>
      }
    >
      <p>
        What is in a case is kept to the people working on it.{' '}
        {sees === ''
          ? 'Ask an administrator at your organisation for a role that opens the cases you are on.'
          : `Your role sees ${sees}, and nothing about any one person.`}
      </p>
    </EmptyState>
  );
}

export default function CasesPage() {
  const read = useCan('cases.cases.read');
  const write = useCan('cases.cases.write');
  const figures = useCan('cases.figures.read');
  const settings = useCan('cases.settings.manage');
  const opens = useCan('platform.break_glass.use');
  const checks = useCan('platform.break_glass.review');
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Case Management"
        description="The people you are helping, what has been agreed with them, and what needs doing next."
        actions={
          <>
            {(opens || checks) && <LinkButton to={EMERGENCY_PATH}>Emergency access</LinkButton>}
            {write && (
              <LinkButton to={NEW_CASE_PATH} variant="primary">
                Add a referral
              </LinkButton>
            )}
          </>
        }
      >
        <CaseSections />
      </PageHeader>
      {read ? <Overview key={CASES_PATH} /> : <NoCases figures={figures} settings={settings} />}
    </div>
  );
}
