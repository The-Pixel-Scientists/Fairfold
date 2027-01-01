// SPDX-License-Identifier: AGPL-3.0-or-later

import { csvDay } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  SaidNotice,
  Stats,
  Tag,
  useCan,
  useListView,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, ListView } from '@pixel-scientists/ui';
import { useState } from 'react';

import { ladderSteps, reportStates } from '../../contracts/index.ts';
import type { Ladder, LadderEntry, LadderStep } from '../../contracts/index.ts';
import { FilterTabs } from '../assessment/FilterTabs.tsx';
import { formatDate } from '../assessment/words.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { submissionPath } from '../submissions/paths.ts';
import { loadLadder, remind } from './loaders.ts';
import { MonthSchedule, scheduleByMonth } from './MonthSchedule.tsx';
import { lateness, remindersWords, stepTones } from './words.ts';

/** The steps the ladder shows, most urgent first; accepted reports are off it. */
const SHOWN: readonly LadderStep[] = ['escalate', 'overdue', 'due_soon', 'to_review', 'upcoming'];

/** Cells do not wrap unless told to: these do, so the action stays on the page. */
const wrap = 'block min-w-32 max-w-56 wrap-anywhere whitespace-normal';
const narrow = 'block min-w-24 max-w-48 wrap-anywhere whitespace-normal';

/** `onRemind` is null for somebody who may read the reports but not write to applicants. */
function columnsFor(
  onRemind: ((entry: LadderEntry) => void) | null,
): readonly Column<LadderEntry>[] {
  return [
    {
      key: 'organisation',
      header: 'Organisation',
      rowHeader: true,
      sortable: true,
      cell: (entry) => (
        <Link to={submissionPath(entry.submissionId)} className={wrap}>
          {entry.organisation.name === '' ? 'Unnamed organisation' : entry.organisation.name}
        </Link>
      ),
    },
    {
      key: 'title',
      header: 'Report',
      cell: (entry) => <span className={narrow}>{entry.title}</span>,
    },
    { key: 'due', header: 'Due', sortable: true, cell: (entry) => formatDate(entry.dueOn) },
    {
      key: 'step',
      header: 'Step',
      cell: (entry) => <Tag tone={stepTones[entry.step]}>{ladderSteps[entry.step]}</Tag>,
    },
    {
      key: 'late',
      header: 'How late',
      sortable: true,
      cell: (entry) =>
        entry.state === 'submitted' ? reportStates.submitted : lateness(entry.daysLate),
    },
    {
      key: 'reminders',
      header: 'Reminders',
      sortable: true,
      cell: (entry) => (
        <span className={narrow}>{remindersWords(entry.reminders, entry.remindedAt)}</span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      cell: (entry) =>
        entry.state === 'submitted' ? (
          <Link to={submissionPath(entry.submissionId)}>
            Review{' '}
            <span className="sr-only">
              {entry.title} from {named(entry)}
            </span>
          </Link>
        ) : onRemind === null ? null : (
          <Button
            onClick={() => {
              onRemind(entry);
            }}
          >
            Send a reminder
            <span className="sr-only">
              {' '}
              about {entry.title} for {named(entry)}
            </span>
          </Button>
        ),
    },
  ];
}

const named = (entry: LadderEntry) =>
  entry.organisation.name === '' ? 'Unnamed organisation' : entry.organisation.name;

function LadderView({ ladder }: { ladder: Ladder }) {
  const [reports, setReports] = useState(ladder.reports);
  const [notice, setNotice] = useState('');
  /** Why the last action failed. It is not a result, so it does not wear the tick. */
  const [problem, setProblem] = useState('');
  const [shape, setShape] = useState<'list' | 'month'>('list');
  const timeZone = useTenantTimeZone();
  const canRemind = useCan('grants.applications.message');
  const view = useListView({
    list: 'progress_reports',
    noun: { one: 'report', other: 'reports' },
    fileName: 'progress-reports',
    rows: reports,
    search: { label: 'Organisation or report', text: (entry) => `${named(entry)} ${entry.title}` },
    filters: [
      {
        key: 'step',
        label: 'Step',
        all: 'Every report not yet accepted',
        options: SHOWN.map((shown) => ({ value: shown, label: ladderSteps[shown] })),
        matches: (entry, value) => entry.step === value,
      },
    ],
    sorts: {
      organisation: named,
      due: (entry) => entry.dueOn,
      late: (entry) => entry.daysLate,
      reminders: (entry) => entry.reminders,
    },
    csv: [
      { header: 'Organisation', value: named },
      { header: 'Report', value: (entry) => entry.title },
      { header: 'Due', value: (entry) => entry.dueOn },
      { header: 'Step', value: (entry) => ladderSteps[entry.step] },
      { header: 'Days late', value: (entry) => Math.max(0, entry.daysLate) },
      { header: 'Reminders sent', value: (entry) => entry.reminders },
      {
        header: 'Last reminded',
        value: (entry) => (entry.remindedAt === null ? '' : csvDay(entry.remindedAt, timeZone)),
      },
    ],
  });

  function onRemind(entry: LadderEntry) {
    setProblem('');
    setNotice('');
    remind(entry.submissionId, entry.id).then(
      (report) => {
        setReports((current) =>
          current.map((other) =>
            other.id === entry.id
              ? { ...other, reminders: report.reminders, remindedAt: report.remindedAt }
              : other,
          ),
        );
        setProblem('');
        setNotice(`Reminder about ${entry.title} sent to ${entry.organisation.name}.`);
      },
      (error: unknown) => {
        setNotice('');
        setProblem(asProblem(error)?.detail ?? 'The reminder was not sent. Try again.');
      },
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <SaidNotice>{notice}</SaidNotice>
      {problem !== '' && (
        <div role="alert">
          <Notice tone="danger" title={problem} />
        </div>
      )}
      <Stats
        label="Reports by step"
        items={SHOWN.map((shown) => ({
          label: ladderSteps[shown],
          value: String(ladder.counts[shown]),
        }))}
      />
      <FilterTabs
        label="Show the reports"
        value={shape}
        onChange={setShape}
        options={[
          { value: 'list', label: 'To chase', count: reports.length },
          { value: 'month', label: 'By month due', count: scheduleByMonth(reports).length },
        ]}
      />
      {shape === 'month' ? (
        <MonthSchedule reports={reports} />
      ) : (
        <ChaseList view={view} onRemind={canRemind ? onRemind : null} />
      )}
    </div>
  );
}

function ChaseList({
  view,
  onRemind,
}: {
  view: ListView<LadderEntry>;
  onRemind: ((entry: LadderEntry) => void) | null;
}) {
  return (
    <>
      {view.toolbar}
      {view.rows.length === 0 ? (
        <EmptyState
          title={view.narrowed ? 'No reports match' : 'No reports to chase'}
          headingLevel="h2"
        >
          <p>
            {view.narrowed
              ? 'Try other words, or clear the search and filters.'
              : 'Reports appear here once they are scheduled on an award.'}
          </p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Progress reports to chase"
          captionHidden
          columns={columnsFor(onRemind)}
          rows={view.rows}
          rowKey={(entry) => entry.id}
          sort={view.sort}
          onSortChange={view.onSortChange}
        />
      )}
      {view.pager}
    </>
  );
}

function ProgressReports() {
  const { state, retry } = useLoad(loadLadder);
  return (
    <>
      <PageHeader
        title="Progress reports"
        description="Every progress report not yet accepted, by how late it is or month by month. A report is due soon in the 14 days before its due date, overdue once it is late, and to escalate once it is 28 days late. A report the applicant has sent waits for your review."
      />
      <WhenLoaded state={state} label="Loading the progress reports" retry={retry}>
        {(ladder) => <LadderView ladder={ladder} />}
      </WhenLoaded>
    </>
  );
}

/** The overdue ladder of progress reports, for the grants team to chase. */
export default function ProgressReportsPage() {
  return (
    <ReadPage title="Progress reports">
      <ProgressReports />
    </ReadPage>
  );
}
