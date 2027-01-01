// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { fileTypeLabels } from '@pixel-scientists/domain/files';
import { canSee, tableTotals, visibleFields } from '@pixel-scientists/domain/forms';
import type { Answers } from '@pixel-scientists/domain/forms';
import { formatMoney } from '@pixel-scientists/domain/platform';
import {
  AnswerView,
  asProblem,
  Button,
  ConfirmButton,
  DateInput,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Panel,
  SaidNotice,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { AnswerHelpers } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  ladderSteps,
  reportDueDateInputSchema,
  reportMessages,
  reportStates,
} from '../../contracts/index.ts';
import type { Report } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { naming, refuseUnless, topField } from '../programme/problems.ts';
import { accept, addReport, deleteReport, loadReports, remind, sendBack } from './loaders.ts';
import { moveDueDate } from '../finance/terms.ts';
import { lateness, remindersWords, stepTones } from './words.ts';

type Action = 'reminded' | 'moved';

type Change = (report: Report | null, removed?: string, action?: Action) => void;

const helpers: AnswerHelpers = { formatMoney, tableTotals, fileTypeLabels };

/** What a report sent on its form says, as staff may see it. */
function ReportAnswers({ report }: { report: Report }) {
  if (report.definition === null) return null;
  const answers = report.answers as Answers;
  const visible = visibleFields(report.definition, answers).filter((field) =>
    canSee(field, 'staff'),
  );
  return (
    <div className="border-l-4 border-divider pl-4">
      <AnswerView
        sections={report.definition.sections}
        visible={visible}
        answers={answers}
        helpers={helpers}
        headingLevel="h4"
      />
    </div>
  );
}

/** The notes on each section it was last sent back with, while the applicant changes it. */
function ReturnNotes({ report }: { report: Report }) {
  if (report.state !== 'returned' || report.returnNotes.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-body font-semibold text-ink">Notes sent back on each section</h4>
      <dl className="flex flex-col gap-2">
        {report.returnNotes.map((note) => (
          <div key={note.sectionId}>
            <dt className="text-body font-semibold text-ink">{note.section}</dt>
            <dd className="whitespace-pre-line text-body text-ink">{note.note}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The text of a report sent as a message before report forms, without the title line it starts with. */
const reportText = (body: string) => body.replace(/^Progress report: [^\n]*\n\n/, '');

function ScheduleForm({ submissionId, onDone }: { submissionId: string; onDone: Change }) {
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const form = useSubmit(['title', 'dueOn', 'covers-from', 'covers-to'], async () => {
    const problems = [
      ...(title.trim() === '' ? [{ field: 'title', message: reportMessages.title }] : []),
      ...(dueOn === '' ? [{ field: 'dueOn', message: reportMessages.dueOn }] : []),
      ...((from === '') === (to === '')
        ? []
        : [
            {
              field: from === '' ? 'covers-from' : 'covers-to',
              message: reportMessages.coversBoth,
            },
          ]),
      ...(from !== '' && to !== '' && to < from
        ? [{ field: 'covers-to', message: reportMessages.coversOrder }]
        : []),
    ];
    if (problems.length > 0) throw new ProblemError(400, 'Check the report.', { errors: problems });
    const covers = from === '' ? null : { from, to };
    onDone(await addReport(submissionId, { title, dueOn, covers }));
    setTitle('');
    setDueOn('');
    setFrom('');
    setTo('');
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <FormField
          id="title"
          label="Report title"
          hint="For example, Year 1 report."
          error={form.errorFor('title')}
          className="w-72"
        >
          <Input
            name="title"
            value={title}
            autoComplete="off"
            onChange={(event) => {
              setTitle(event.currentTarget.value);
            }}
          />
        </FormField>
        <DateInput
          legend="Due on"
          id="dueOn"
          value={dueOn}
          error={form.errorFor('dueOn')}
          onChange={(answer) => {
            setDueOn(answer ?? '');
          }}
        />
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="text-body font-semibold text-ink">
          Period it covers <span className="font-normal text-muted">(optional)</span>
        </legend>
        <p className="max-w-prose text-body text-muted">
          Figures given in the report are for this period. If you leave it empty, they are for the
          time since the report before it.
        </p>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <DateInput
            legend="First day"
            id="covers-from"
            value={from}
            error={form.errorFor('covers-from')}
            onChange={(answer) => {
              setFrom(answer ?? '');
            }}
          />
          <DateInput
            legend="Last day"
            id="covers-to"
            value={to}
            error={form.errorFor('covers-to')}
            onChange={(answer) => {
              setTo(answer ?? '');
            }}
          />
        </div>
      </fieldset>
      <div>
        <Button type="submit" aria-disabled={form.pending || undefined}>
          Add the report
        </Button>
      </div>
    </form>
  );
}

function ReturnForm({
  submissionId,
  report,
  onDone,
}: {
  submissionId: string;
  report: Report;
  onDone: Change;
}) {
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const id = `reason-${report.id}`;
  const sections = report.definition?.sections ?? [];
  const noteId = (sectionId: string) => `note-${report.id}-${sectionId}`;
  const form = useSubmit(
    [id, ...sections.map((section) => noteId(section.id))],
    naming(
      () => id,
      async () => {
        const errors = [
          ...(reason.trim() === '' ? [{ field: id, message: reportMessages.reason }] : []),
          ...sections
            .filter((section) => (notes[section.id] ?? '').trim().length > 1000)
            .map((section) => ({
              field: noteId(section.id),
              message: reportMessages.sectionNoteTooLong,
            })),
        ];
        if (errors.length > 0) throw new ProblemError(400, 'Check the reason.', { errors });
        const given = sections
          .map((section) => ({ sectionId: section.id, note: (notes[section.id] ?? '').trim() }))
          .filter((note) => note.note !== '');
        onDone(await sendBack(submissionId, report.id, reason, given));
      },
    ),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id={id}
        label={
          <>
            Why it goes back<span className="sr-only"> for {report.title}</span>
          </>
        }
        hint="The applicant gets this as a message from you, by email."
        error={form.errorFor(id)}
      >
        <Textarea
          name={id}
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
      {sections.length > 0 && (
        <fieldset className="flex flex-col gap-3">
          <legend className="text-body font-semibold text-ink">
            What to change in each section
          </legend>
          <p className="text-body text-muted">
            Optional. The applicant sees each note beside its section when they open the report.
            Leave a box empty where nothing needs to change.
          </p>
          {sections.map((section) => (
            <FormField
              key={section.id}
              id={noteId(section.id)}
              label={
                <>
                  {section.title}
                  <span className="sr-only"> in {report.title}</span>
                </>
              }
              error={form.errorFor(noteId(section.id))}
            >
              <Textarea
                name={noteId(section.id)}
                rows={2}
                value={notes[section.id] ?? ''}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setNotes((current) => ({ ...current, [section.id]: value }));
                }}
              />
            </FormField>
          ))}
        </fieldset>
      )}
      <div>
        <Button type="submit" aria-disabled={form.pending || undefined}>
          Send it back<span className="sr-only"> {report.title}</span>
        </Button>
      </div>
    </form>
  );
}

/** Moves a report's due date, with the reason, which stays on the grant beside where it moved from. */
function MoveForm({
  submissionId,
  report,
  onDone,
  onCancel,
}: {
  submissionId: string;
  report: Report;
  onDone: Change;
  onCancel: () => void;
}) {
  const opened = useOpened({ updatedAt: report.updatedAt ?? null });
  const [dueOn, setDueOn] = useState(report.dueOn);
  const [reason, setReason] = useState('');
  const dueId = `moved-due-${report.id}`;
  const reasonId = `moved-why-${report.id}`;
  const form = useSubmit(
    [dueId, reasonId],
    naming(
      (field) => (topField(field) === 'reason' ? reasonId : dueId),
      async () => {
        const body = { dueOn, reason };
        refuseUnless(reportDueDateInputSchema, body, [], (field) =>
          topField(field) === 'reason' ? 1 : 0,
        );
        const moved = await opened((options) =>
          moveDueDate(submissionId, report.id, body, options),
        );
        onDone(moved, undefined, 'moved');
      },
    ),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <DateInput
        id={dueId}
        legend={
          <>
            New due date<span className="sr-only"> for {report.title}</span>
          </>
        }
        value={dueOn}
        error={form.errorFor(dueId)}
        onChange={(answer) => {
          setDueOn(answer ?? '');
        }}
      />
      <FormField
        id={reasonId}
        label={
          <>
            Why it moves<span className="sr-only"> for {report.title}</span>
          </>
        }
        hint="Kept on the grant with the date it moves from. The applicant is not told: send them a message if they need to know."
        error={form.errorFor(reasonId)}
      >
        <Textarea
          rows={2}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" aria-disabled={form.pending || undefined}>
          Move the due date<span className="sr-only"> of {report.title}</span>
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ReportItem({
  submissionId,
  report,
  canChange,
  canRemind,
  onChange,
  problem,
  setProblem,
}: {
  submissionId: string;
  report: Report;
  canChange: boolean;
  canRemind: boolean;
  onChange: Change;
  /** What was wrong with the last thing pressed on this report, or nothing. */
  problem: string;
  setProblem: (problem: string) => void;
}) {
  const [moving, setMoving] = useState(false);
  async function run(action: () => Promise<void>) {
    try {
      setProblem('');
      await action();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }
  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-body font-semibold text-ink">{report.title}</h3>
        <span className="flex flex-wrap gap-2">
          <Tag tone={stepTones[report.step]}>{ladderSteps[report.step]}</Tag>
          <Tag>{reportStates[report.state]}</Tag>
        </span>
      </div>
      <p className="text-body text-muted">
        Due {formatDate(report.dueOn)}
        {report.state !== 'accepted' && report.state !== 'submitted'
          ? `. ${lateness(report.daysLate)}.`
          : '.'}
        {report.covers !== null &&
          ` Covers ${formatDate(report.covers.from)} to ${formatDate(report.covers.to)}.`}
      </p>
      {report.body !== null && (
        <blockquote className="whitespace-pre-line border-l-4 border-divider pl-4 text-body text-ink">
          {reportText(report.body)}
        </blockquote>
      )}
      <ReportAnswers report={report} />
      <ReturnNotes report={report} />
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      {(report.state === 'due' || report.state === 'returned') && (
        <p className="text-body text-muted">
          Reminders sent: {remindersWords(report.reminders, report.remindedAt)}.
        </p>
      )}
      {canRemind && (report.state === 'due' || report.state === 'returned') && (
        <div>
          <Button
            onClick={() =>
              void run(async () => {
                onChange(await remind(submissionId, report.id), undefined, 'reminded');
              })
            }
          >
            Send a reminder<span className="sr-only"> about {report.title}</span>
          </Button>
        </div>
      )}
      {canChange && (report.state === 'due' || report.state === 'returned') && moving && (
        <MoveForm
          submissionId={submissionId}
          report={report}
          onDone={(...change) => {
            setMoving(false);
            onChange(...change);
          }}
          onCancel={() => {
            setMoving(false);
          }}
        />
      )}
      {canChange && (report.state === 'due' || report.state === 'returned') && !moving && (
        <div>
          <Button
            onClick={() => {
              setMoving(true);
            }}
          >
            Change the due date<span className="sr-only"> of {report.title}</span>
          </Button>
        </div>
      )}
      {canChange && report.state === 'due' && (
        <div>
          <ConfirmButton
            label="Remove"
            about={report.title}
            title="Remove this report?"
            detail={`${report.title} goes from the grant, and the grant holder is no longer asked for it. You can add a report again.`}
            submit="Remove report"
            action={() => deleteReport(submissionId, report.id)}
            onDone={() => {
              onChange(null, report.id);
            }}
          />
        </div>
      )}
      {canChange && report.state === 'submitted' && (
        <div className="flex flex-col gap-4">
          <div>
            <Button
              variant="primary"
              onClick={() =>
                void run(async () => {
                  onChange(await accept(submissionId, report.id));
                })
              }
            >
              Accept<span className="sr-only"> {report.title}</span>
            </Button>
          </div>
          <ReturnForm submissionId={submissionId} report={report} onDone={onChange} />
        </div>
      )}
    </li>
  );
}

/** What the page says after a change to a report. */
function noticeFor(report: Report, action?: Action): string {
  if (action === 'moved') return `${report.title} is now due on ${formatDate(report.dueOn)}.`;
  if (action === 'reminded') return `Reminder about ${report.title} sent to the applicant.`;
  if (report.state === 'accepted') return `${report.title} accepted.`;
  if (report.state === 'returned') return `${report.title} sent back to the applicant.`;
  return `${report.title} added.`;
}

function Reports({
  submissionId,
  awarded,
  loaded,
}: {
  submissionId: string;
  awarded: boolean;
  loaded: Report[];
}) {
  const [reports, setReports] = useState(loaded);
  const [notice, setNotice] = useState('');
  // One for the tab, so a refusal goes as soon as anything else is pressed or works.
  const [failed, setFailed] = useState({ id: '', problem: '' });
  const canChange = useCan('grants.decisions.record');
  const canRemind = useCan('grants.applications.message');

  const change: Change = (report, removed, action) => {
    setFailed({ id: '', problem: '' });
    if (removed !== undefined) {
      setReports((current) => current.filter((other) => other.id !== removed));
      setNotice('Report removed.');
      return;
    }
    if (report === null) return;
    setReports((current) => {
      const others = current.filter((other) => other.id !== report.id);
      return [...others, report].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    });
    setNotice(noticeFor(report, action));
  };

  return (
    <div className="flex flex-col gap-5">
      <SaidNotice>{notice}</SaidNotice>
      <Panel title="Progress reports">
        {reports.length === 0 ? (
          <EmptyState title="No reports scheduled" headingLevel="h3">
            <p>
              {awarded
                ? 'Add the reports this award owes, each with the date it is due.'
                : 'Reports can be added once an award is recorded in the decision.'}
            </p>
          </EmptyState>
        ) : (
          <ol role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
            {reports.map((report) => (
              <ReportItem
                key={report.id}
                submissionId={submissionId}
                report={report}
                canChange={canChange}
                canRemind={canRemind}
                onChange={change}
                problem={failed.id === report.id ? failed.problem : ''}
                setProblem={(problem) => {
                  setFailed({ id: report.id, problem });
                  if (problem !== '') setNotice('');
                }}
              />
            ))}
          </ol>
        )}
      </Panel>
      {canChange && awarded && (
        <Panel title="Add a report">
          <ScheduleForm submissionId={submissionId} onDone={change} />
        </Panel>
      )}
    </div>
  );
}

/** The progress reports a submission's award owes: schedule, read, accept or send back. */
export function ReportsTab({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadReports, submissionId);
  return (
    <WhenLoaded state={state} label="Loading the progress reports" retry={retry}>
      {({ awarded, reports }) => (
        <Reports submissionId={submissionId} awarded={awarded} loaded={reports} />
      )}
    </WhenLoaded>
  );
}
