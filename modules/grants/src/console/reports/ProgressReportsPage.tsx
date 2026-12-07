// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  asProblem,
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  PageHeader,
  Select,
  Stats,
  Tag,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { ladderStepSchema, ladderSteps, reportStates } from '../../contracts/index.ts';
import type { Ladder, LadderEntry, LadderStep } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { submissionPath } from '../submissions/paths.ts';
import { loadLadder, remind } from './loaders.ts';
import { lateness, remindersWords, stepTones } from './words.ts';

/** The steps the ladder shows, most urgent first; accepted reports are off it. */
const SHOWN: readonly LadderStep[] = ['escalate', 'overdue', 'due_soon', 'to_review', 'upcoming'];

/** Cells do not wrap unless told to: these do, so the action stays on the page. */
const wrap = 'block min-w-32 max-w-56 whitespace-normal';
const narrow = 'block min-w-24 max-w-48 whitespace-normal';

function columnsFor(onRemind: (entry: LadderEntry) => void): readonly Column<LadderEntry>[] {
  return [
    {
      key: 'organisation',
      header: 'Organisation',
      rowHeader: true,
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
    { key: 'due', header: 'Due', cell: (entry) => formatDate(entry.dueOn) },
    {
      key: 'step',
      header: 'Step',
      cell: (entry) => <Tag tone={stepTones[entry.step]}>{ladderSteps[entry.step]}</Tag>,
    },
    {
      key: 'late',
      header: 'How late',
      cell: (entry) =>
        entry.state === 'submitted' ? reportStates.submitted : lateness(entry.daysLate),
    },
    {
      key: 'reminders',
      header: 'Reminders',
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
            Review<span className="sr-only"> {entry.title}</span>
          </Link>
        ) : (
          <Button
            variant="quiet"
            onClick={() => {
              onRemind(entry);
            }}
          >
            Send a reminder
            <span className="sr-only">
              {' '}
              about {entry.title} for {entry.organisation.name}
            </span>
          </Button>
        ),
    },
  ];
}

function LadderView({ ladder }: { ladder: Ladder }) {
  const [step, setStep] = useState<LadderStep | 'all'>('all');
  const [reports, setReports] = useState(ladder.reports);
  const [notice, setNotice] = useState('');
  const rows = reports.filter((entry) => step === 'all' || entry.step === step);

  function onRemind(entry: LadderEntry) {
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
        setNotice(`Reminder about ${entry.title} sent to ${entry.organisation.name}.`);
      },
      (error: unknown) => {
        setNotice(asProblem(error)?.detail ?? 'The reminder was not sent. Try again.');
      },
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <p role="status" className="text-body text-ink empty:hidden">
        {notice}
      </p>
      <Stats
        label="Reports by step"
        items={SHOWN.map((shown) => ({
          label: ladderSteps[shown],
          value: String(ladder.counts[shown]),
        }))}
      />
      <FormField id="step" label="Show" className="w-60">
        <Select
          value={step}
          onChange={(event) => {
            const chosen = ladderStepSchema.safeParse(event.currentTarget.value);
            setStep(chosen.success ? chosen.data : 'all');
          }}
        >
          <option value="all">Every report not yet accepted</option>
          {SHOWN.map((shown) => (
            <option key={shown} value={shown}>
              {ladderSteps[shown]}
            </option>
          ))}
        </Select>
      </FormField>
      {rows.length === 0 ? (
        <EmptyState title="No reports on this step" headingLevel="h2">
          <p>Reports appear here once they are scheduled on an award.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Progress reports to chase"
          columns={columnsFor(onRemind)}
          rows={rows}
          rowKey={(entry) => entry.id}
        />
      )}
    </div>
  );
}

function ProgressReports() {
  const { state, retry } = useLoad(loadLadder);
  return (
    <>
      <PageHeader
        title="Progress reports"
        description="Every progress report not yet accepted, by how late it is. A report is due soon in the 14 days before its due date, overdue once it is late, and to escalate once it is 28 days late. A report the applicant has sent waits for your review."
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
