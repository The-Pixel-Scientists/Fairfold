// SPDX-License-Identifier: AGPL-3.0-or-later

import { wallClock, formatMoney } from '@pixel-scientists/domain/platform';
import {
  DataTable,
  Link,
  PageHeader,
  SummaryList,
  Tabs,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { budgetRequests, countriesRequests, latePolicies } from '../../contracts/index.ts';
import type { ReminderSetting, Round, Stage } from '../../contracts/index.ts';
import { patternsPath, reviewersPath, spreadPath } from '../assessment/paths.ts';
import { decisionsPath } from '../decisions/paths.ts';
import { dashboardPath } from '../finance/paths.ts';
import { RoundAtAGlance } from '../finance/RoundFigures.tsx';
import { formPath } from '../forms/paths.ts';
import { submissionsPath } from '../submissions/paths.ts';
import { newVotePath } from '../votes/words.ts';
import { ConfigHistory } from './ConfigHistory.tsx';
import { formatLocal } from './format.ts';
import { loadReminders, loadRound, loadRoundHistory } from './loaders.ts';
import { MonitoringChoice } from './MonitoringChoice.tsx';
import { RoundAdjustments } from './RoundAdjustments.tsx';
import { RoundEntryTab } from './RoundEntry.tsx';
import { RoundTasks } from './RoundTasks.tsx';
import { LinkButton, ManagePage, useParam } from './Page.tsx';
import {
  editRoundPath,
  PROGRAMMES_PATH,
  programmePath,
  remindersPath,
  reportFormPath,
  rubricPath,
  stagesPath,
  flowPath,
} from './paths.ts';

/** The pages that work on a round, which is where staff look for them. Each shows only to those who may open it. */
function RoundWork({ round }: { round: Round }) {
  const read = useCan('grants.applications.read');
  const assign = useCan('grants.reviews.assign');
  const decide = useCan('grants.decisions.record');
  const submissions = submissionsPath(`?programmeId=${round.programmeId}&roundId=${round.id}`);
  const places: readonly { to: string; label: string; about: string; show: boolean }[] = [
    {
      to: formPath(round.id),
      label: 'Application form',
      about: 'Build, preview and publish the form applicants fill in.',
      show: true,
    },
    {
      to: reportFormPath(round.id),
      label: 'Progress report form',
      about: 'The questions grantees answer in each progress report.',
      show: true,
    },
    {
      to: submissions,
      label: 'Submissions',
      about: 'What applicants have sent, and where each one stands.',
      show: read,
    },
    {
      to: reviewersPath(round.id),
      label: 'Reviewers',
      about: 'Who reviews this round, and which submissions each has.',
      show: assign,
    },
    {
      to: spreadPath(round.id),
      label: 'Score spread',
      about: 'How far reviewers agree on each submission.',
      show: assign,
    },
    {
      to: patternsPath(round.id),
      label: 'Score patterns',
      about: 'Heat maps of the scores, and allowing for reviewers who mark high or low.',
      show: assign,
    },
    {
      to: newVotePath(round.id),
      label: 'Hold a community vote',
      about: 'Put a shortlist to the people it is for, and count what they say.',
      show: true,
    },
    {
      to: decisionsPath(round.id),
      label: 'Decisions',
      about: 'Record each decision, then release them together.',
      show: decide,
    },
  ];
  return (
    <section aria-labelledby="round-work" className="flex flex-col gap-3">
      <h2 id="round-work" className="text-lg font-semibold tracking-tight text-ink">
        Work on this round
      </h2>
      <ul className="flex flex-col divide-y divide-divider">
        {places
          .filter(({ show }) => show)
          .map(({ to, label, about }) => (
            <li
              key={to}
              className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:items-baseline sm:gap-x-6"
            >
              <Link to={to}>{label}</Link>
              <span className="text-sm text-muted">{about}</span>
            </li>
          ))}
      </ul>
    </section>
  );
}

/** The round's first tab: how it is going, the work on it, then how it is set up. */
function RoundDetails({ round }: { round: Round }) {
  return (
    <div className="flex flex-col gap-8">
      {wallClockIn(round.timeZone) >= round.opensAt && <RoundAtAGlance roundId={round.id} />}
      <div className="max-w-4xl">
        <RoundWork round={round} />
      </div>
      <section aria-labelledby="round-set-up" className="flex max-w-4xl flex-col gap-3">
        <h2 id="round-set-up" className="text-lg font-semibold tracking-tight text-ink">
          Set-up
        </h2>
        <SummaryList
          items={[
            { term: 'Opens', value: formatLocal(round.opensAt) },
            { term: 'Closes', value: formatLocal(round.closesAt) },
            { term: 'Time zone', value: round.timeZone },
            { term: 'Budget', value: formatMoney(round.budget) },
            { term: 'Smallest award', value: formatMoney(round.awardMinimum) },
            { term: 'Largest award', value: formatMoney(round.awardMaximum) },
            {
              term: 'Late applications',
              value: (
                <span className="flex flex-col">
                  {latePolicies[round.latePolicy].label}
                  <span className="text-sm text-muted">{latePolicies[round.latePolicy].hint}</span>
                </span>
              ),
            },
            { term: 'Project budget', value: budgetRequests[round.budgetRequest].label },
            { term: 'Countries', value: countriesRequests[round.countriesRequest].label },
            {
              term: 'Progress reports',
              value: `Due soon ${String(round.reportDueSoonDays)} days before the due date; escalated ${String(round.reportEscalateAfterDays)} days late`,
            },
          ]}
        />
        <p className="text-sm text-muted">
          Who can apply, and how many referees each applicant names, are on the Who can apply tab.
        </p>
      </section>
    </div>
  );
}

/** A tab's opening lines: what it shows, and the way to change it. */
function TabIntro({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="flex max-w-prose flex-col gap-1">
        <h2 className="text-lg font-semibold tracking-tight text-ink">{title}</h2>
        <p className="text-body text-muted">{children}</p>
      </div>
      {action}
    </div>
  );
}

const totalWeight = (stage: Stage) => stage.criteria.reduce((sum, { weight }) => sum + weight, 0);

function stageColumns(roundId: string): readonly Column<Stage>[] {
  return [
    {
      key: 'stage',
      header: 'Stage',
      rowHeader: true,
      cell: (stage) => `${String(stage.position)}. ${stage.name}`,
    },
    {
      key: 'rubric',
      header: 'Rubric',
      cell: (stage) =>
        stage.criteria.length === 0 ? (
          <span className="text-muted">No rubric</span>
        ) : (
          `${String(stage.criteria.length)} ${stage.criteria.length === 1 ? 'criterion' : 'criteria'}, total weight ${String(totalWeight(stage))}`
        ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (stage) => (
        <LinkButton to={rubricPath(roundId, stage.id)}>
          {stage.criteria.length === 0 ? 'Add rubric' : 'Edit rubric'}
          <span className="sr-only"> for {stage.name}</span>
        </LinkButton>
      ),
    },
  ];
}

function StagesTab({ roundId, stages }: { roundId: string; stages: readonly Stage[] }) {
  return (
    <div className="flex flex-col gap-4">
      <TabIntro
        title="Stages and rubrics"
        action={
          <div className="flex flex-wrap gap-2">
            <LinkButton to={flowPath(roundId)}>Design the flow</LinkButton>
            <LinkButton to={stagesPath(roundId)}>Edit stages</LinkButton>
          </div>
        }
      >
        Applications move through these stages. The flow sets where they start, which stages lead
        where, which moves need sign-off and what happens when one arrives. A stage with a rubric is
        a stage where reviewers score.
      </TabIntro>
      <DataTable
        caption="Stages in this round"
        captionHidden
        columns={stageColumns(roundId)}
        rows={stages}
        rowKey={(stage) => stage.id}
      />
    </div>
  );
}

const days = (count: number) => (count === 1 ? '1 day' : `${String(count)} days`);

/** What each kind of reminder does now, in a line. */
function reminderLines(setting: ReminderSetting | null, round: Round) {
  const off = 'Off';
  return [
    {
      term: 'Applications not yet submitted',
      value:
        setting?.draft.enabled === true
          ? `${setting.draft.daysBefore.map(days).join(', ')} before the round closes`
          : off,
    },
    {
      term: 'Reviews',
      value:
        setting?.review.enabled === true
          ? `${days(setting.review.overdueAfterDays)} after a review is given, then every ${days(setting.review.repeatEveryDays)}`
          : off,
    },
    {
      term: 'Progress reports opening',
      value:
        setting?.opening.enabled === true
          ? `${days(round.reportDueSoonDays)} before a report is due, once`
          : off,
    },
    {
      term: 'Progress reports',
      value:
        setting?.report.enabled === true
          ? `The day after a report was due, then every ${days(setting.report.repeatEveryDays)}`
          : off,
    },
    {
      term: 'Escalated progress reports',
      value:
        setting?.escalation.enabled === true
          ? `Whoever asked for the report, when it is ${days(round.reportEscalateAfterDays)} late`
          : off,
    },
  ];
}

function RemindersTab({ round }: { round: Round }) {
  const { state, retry } = useLoad(loadReminders, round.id);
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <TabIntro
        title="Reminders"
        action={<LinkButton to={remindersPath(round.id)}>Edit reminders</LinkButton>}
      >
        Emails that go out by themselves, to applicants, reviewers, grantees and staff about their
        own work.
      </TabIntro>
      <WhenLoaded state={state} label="Loading the reminders" retry={retry}>
        {({ setting }) => <SummaryList items={reminderLines(setting, round)} />}
      </WhenLoaded>
    </div>
  );
}

function namesOf(stages: readonly Stage[]): ReadonlyMap<string, string> {
  return new Map(
    stages.flatMap((stage) => [
      [stage.id, stage.name] as const,
      ...stage.criteria.map((criterion) => [criterion.id, criterion.label] as const),
    ]),
  );
}

/** The wall clock in `timeZone` now, as a round's `2027-02-02T09:00`, so the two compare as text. */
const wallClockIn = (timeZone: string): string => wallClock(new Date(), timeZone).slice(0, 16);

/** When the round takes applications, in the tense of today: a closed round says it closed. */
function windowWords(
  round: { opensAt: string; closesAt: string; timeZone: string },
  programmeStatus: string,
): string {
  const now = wallClockIn(round.timeZone);
  const opens = formatLocal(round.opensAt);
  const closes = formatLocal(round.closesAt);
  if (now >= round.closesAt) {
    return `Applications opened on ${opens} and closed on ${closes} (${round.timeZone}).`;
  }
  if (now >= round.opensAt && programmeStatus === 'draft') {
    return `Its dates are open until ${closes} (${round.timeZone}), but nobody can apply until the programme is published.`;
  }
  if (now >= round.opensAt) {
    return `Open for applications now, until ${closes} (${round.timeZone}).`;
  }
  return `Applications open on ${opens} and close on ${closes} (${round.timeZone}).`;
}

function RoundOverview({ roundId }: { roundId: string }) {
  const { state, retry } = useLoad(loadRound, roundId);
  const loaded = state.status === 'ready' ? state.value : null;
  const adjust = useCan('grants.adjustments.manage');

  return (
    <>
      <PageHeader
        breadcrumbs={
          loaded
            ? [
                { label: 'Programmes', to: PROGRAMMES_PATH },
                { label: loaded.programme.title, to: programmePath(loaded.programme.id) },
                { label: loaded.round.title },
              ]
            : undefined
        }
        title={loaded?.round.title ?? 'Round'}
        description={loaded && windowWords(loaded.round, loaded.programme.status)}
        actions={
          <>
            <LinkButton to={dashboardPath(roundId)}>Dashboard</LinkButton>
            <LinkButton to={editRoundPath(roundId)}>Edit round</LinkButton>
          </>
        }
      />
      <WhenLoaded state={state} label="Loading the round" retry={retry}>
        {({ round, stages }) => (
          <Tabs
            label="Round sections"
            tabs={[
              { id: 'details', label: 'Details', content: <RoundDetails round={round} /> },
              {
                id: 'stages',
                label: 'Stages and rubrics',
                content: <StagesTab roundId={roundId} stages={stages} />,
              },
              {
                id: 'entry',
                label: 'Who can apply',
                content: <RoundEntryTab roundId={roundId} />,
              },
              {
                id: 'reminders',
                label: 'Reminders',
                content: <RemindersTab round={round} />,
              },
              {
                id: 'tasks',
                label: 'Tasks',
                content: <RoundTasks roundId={roundId} />,
              },
              ...(adjust
                ? [
                    {
                      id: 'adjustments',
                      label: 'More time and adjustments',
                      content: <RoundAdjustments round={round} />,
                    },
                  ]
                : []),
              {
                id: 'monitoring',
                label: 'Equality monitoring',
                content: <MonitoringChoice roundId={roundId} timeZone={round.timeZone} />,
              },
              {
                id: 'history',
                label: 'History',
                content: (
                  <div className="max-w-2xl">
                    <ConfigHistory
                      load={loadRoundHistory}
                      id={roundId}
                      names={namesOf(stages)}
                      timeZone={round.timeZone}
                      currency={round.budget.currency}
                      elsewhere="Changes on the other tabs, such as who can apply, are in the audit log."
                    />
                  </div>
                ),
              },
            ]}
          />
        )}
      </WhenLoaded>
    </>
  );
}

/** One round: how it is going, its dates, budget and awards, its stages and rubrics, and who changed them and when. */
export default function RoundPage() {
  return (
    <ManagePage title="Round">
      <RoundOverview roundId={useParam('roundId')} />
    </ManagePage>
  );
}
