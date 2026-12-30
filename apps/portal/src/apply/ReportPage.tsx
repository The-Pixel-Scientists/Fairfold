// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One progress report, on a page of its own: the funder's questions for it,
// saved as a draft a moment after each change and when the grantee asks, and
// sent once every required question is answered. A report not yet open says
// when it opens; one that was sent shows what was sent, and one sent back
// can be changed and sent again. A press of "Send report" sends it once
// however often it is repeated.
//
// What is typed and not yet saved is also kept in this window (party/drafts.ts),
// so a session that ends does not lose it. A save or a send refused because
// nobody is signed in any more reads the session again, which sends the grantee
// to sign in and back here, where what they typed is waiting and is saved.
//
// Unless the report was saved from somewhere else in the meantime. Then nothing
// is saved until the grantee has seen both and chosen, so older answers never
// go over newer ones by themselves.

import { ProblemError } from '@pixel-scientists/domain/api';
import { asksForFigures, visibleFields } from '@pixel-scientists/domain/forms';
import type { Answers } from '@pixel-scientists/domain/forms';
import {
  getApplicantReport,
  getApplication,
  saveReportDraft,
  submitReport,
} from '@pixel-scientists/grants/contracts';
import type { ApplicantReportDetail, Application } from '@pixel-scientists/grants/contracts';
import {
  AnswerView,
  Button,
  ErrorSummary,
  labelledProblem,
  FormSection,
  HeldAnswers,
  Link,
  SaveStatus,
  Tag,
  buttonLook,
  useLeaveGuard,
  useParams,
  useSession,
} from '@pixel-scientists/ui';
import type { SaveState } from '@pixel-scientists/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { useDraft } from '../party/drafts.ts';
import { useRead } from '../party/useRead.ts';
import { messagesPath, reportsPath } from '../paths.ts';
import {
  controlId,
  differentAnswers,
  heldAnswers,
  problemsOf,
  savable,
  screensOf,
  shownScreens,
  toFix,
} from './form.ts';
import type { Problem } from './form.ts';
import { helpers } from './helpers.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { reportDate, reportStanding } from './reportStanding.ts';
import { crumbs, loadingApplication, nameOf, noApplication } from './views.tsx';

/** How long after the last change the draft is saved. */
export const REPORT_SAVE_DELAY_MS = 1500;

interface Loaded {
  application: Application;
  report: ApplicantReportDetail;
}

const notSent = 'Your report was not sent. Check your connection and select Send report again.';
const signedOut =
  'Your report was not sent because you are signed out. Sign in again and what you wrote will be here.';

function BackLinks({ application }: { application: Application }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      <Link to={reportsPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
        Back to your progress reports
      </Link>
    </div>
  );
}

/** A report the grantee cannot change now: not open yet, waiting for the funder, or accepted. */
function ReportRead({ application, report }: Loaded) {
  const answered = Object.keys(report.answers).length > 0;
  const answers = report.answers as Answers;
  return (
    <>
      {report.state === 'due' && (
        <p className="max-w-prose text-body text-ink">
          This report opens on {reportDate(report.opensOn)}. We will email you then, and you can
          write it here.
        </p>
      )}
      {report.state !== 'due' && !answered && (
        <p className="max-w-prose text-body text-ink">
          You sent this report as a message. Read it in your{' '}
          <Link to={messagesPath(application.id)}>messages</Link>.
        </p>
      )}
      {report.state !== 'due' && answered && (
        <AnswerView
          sections={shownScreens(report.definition, answers)}
          visible={visibleFields(report.definition, answers)}
          answers={answers}
          helpers={helpers}
          headingLevel="h2"
        />
      )}
      <BackLinks application={application} />
    </>
  );
}

/** Whether a save or a send was refused because nobody is signed in any more. */
function sessionEnded(error: unknown): boolean {
  return error instanceof ProblemError && error.status === 401;
}

/** Which saved version of a report answers were typed on top of. */
const versionOf = (state: ApplicantReportDetail['state'], savedAt: string | null): string =>
  `${state} ${savedAt ?? 'never saved'}`;

/** What is kept in this window for a report, with the version it was typed on top of. */
function useKeptReport(report: ApplicantReportDetail) {
  return useDraft<Answers>(
    `report:${report.id}`,
    report.answers,
    versionOf(report.state, report.savedAt),
  );
}

/**
 * Saves the draft a moment after each change. Says how it went, and saves now
 * when asked. What is typed is kept in this window until it is saved.
 */
function useReportDraft(application: Application, report: ApplicantReportDetail) {
  const kept = useKeptReport(report);
  const [restored] = useState(
    () =>
      kept.restored &&
      differentAnswers(report.definition, kept.values, report.answers as Answers).size > 0,
  );
  const { refresh } = useSession();
  const [status, setStatus] = useState<SaveState>(
    report.savedAt === null
      ? { status: 'idle' }
      : { status: 'saved', at: new Date(report.savedAt) },
  );
  const [held, setHeld] = useState<readonly string[]>([]);
  const latest = useRef(kept.values);
  const saved = useRef<Answers>(report.answers as Answers);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Changes made, and the count the last good save had seen. What was kept from before counts as one. */
  const edits = useRef(restored ? 1 : 0);
  const savedEdits = useRef(0);
  const { discard, follow } = kept;

  /** The session has ended. What was typed is kept in this window until they sign in again. */
  const signInAgain = useCallback(() => {
    void refresh().catch(() => undefined);
  }, [refresh]);

  const save = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    const seen = edits.current;
    if (seen === savedEdits.current) return true;
    const { body, held: notSaved } = savable(report.definition, latest.current, saved.current);
    setHeld(notSaved);
    setStatus({ status: 'saving' });
    try {
      const result = await callApi(saveReportDraft, {
        params: { applicationId: application.id, reportId: report.id },
        body: { answers: body },
      });
      saved.current = body;
      savedEdits.current = Math.max(savedEdits.current, seen);
      follow(versionOf(report.state, result.savedAt));
      // Changes made while this was on its way are still to be saved, and so is an answer held back.
      if (edits.current === seen && notSaved.length === 0) discard();
      setStatus({ status: 'saved', at: new Date(result.savedAt) });
      return true;
    } catch (error) {
      setStatus({ status: 'failed' });
      if (sessionEnded(error)) signInAgain();
      return false;
    }
  }, [application.id, report.definition, report.id, report.state, discard, follow, signInAgain]);

  // The latest of each, for the effect below, which runs once.
  const flush = useRef(save);
  const forget = useRef(discard);
  useEffect(() => {
    flush.current = save;
    forget.current = discard;
  });

  // Saves what was kept from before as the page opens, and what is not yet saved as it is left.
  useEffect(() => {
    const run = flush;
    if (restored) void run.current();
    // What was kept says the same as what is saved, so there is nothing to keep.
    else if (edits.current === 0) forget.current();
    return () => {
      void run.current();
    };
  }, [restored]);

  function change(fieldId: string, value: unknown) {
    const next = Object.fromEntries(
      Object.entries(latest.current).filter(([key]) => key !== fieldId),
    );
    if (value !== null) next[fieldId] = value;
    latest.current = next;
    edits.current += 1;
    kept.change(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void save();
    }, REPORT_SAVE_DELAY_MS);
  }

  /** The report was sent with these answers, so there is no draft left to keep or to save. */
  const sent = useCallback(() => {
    clearTimeout(timer.current);
    savedEdits.current = edits.current;
    discard();
  }, [discard]);

  return { answers: kept.values, change, status, held, save, restored, sent, signInAgain };
}

/** What the funder asked to change in a section, when they sent the report back. */
function SectionNote({ note }: { note: string | undefined }) {
  if (note === undefined) return null;
  return (
    <div className="rounded-md border border-divider bg-warning-soft p-4">
      <p className="text-body font-semibold text-ink">What the funder asked you to change here</p>
      <p className="whitespace-pre-line text-body text-ink">{note}</p>
    </div>
  );
}

/** Which answers the grantee chose, where the report was saved elsewhere since they typed here. */
type Choice = 'typed' | 'saved';

const opening = {
  typed: 'We kept what you typed last time. We are saving it now.',
  saved: 'These are the saved answers. What you typed before is no longer kept.',
};

/**
 * The report was saved from somewhere else after the grantee typed here, so
 * nothing is saved until they choose. Shows the questions the two answer
 * differently, as each has them.
 */
function ChooseAnswers({
  application,
  report,
  typed,
  different,
  onChoose,
}: Loaded & {
  typed: Answers;
  different: ReadonlySet<string>;
  onChoose: (choice: Choice) => void;
}) {
  const visible = [...different].map((id) => ({ id }));
  const sections = screensOf(report.definition).filter((section) =>
    section.fields.some(({ id }) => different.has(id)),
  );
  return (
    <>
      <div className="flex max-w-prose flex-col gap-3 rounded-md border-2 border-warning bg-warning-soft p-4">
        <h2 className="text-lg font-semibold text-ink">You have unsaved answers from before</h2>
        <p className="text-body text-ink">
          This report has changed since you typed them, perhaps in another window or by a colleague.
          We have not saved what you typed here.
        </p>
        <p className="text-body text-ink">
          Below are the questions with different answers. Choose which answers to carry on with. We
          do not keep the others.
        </p>
      </div>
      <Block title="What is saved now">
        {report.savedAt !== null && (
          <SaveStatus dated state={{ status: 'saved', at: new Date(report.savedAt) }} />
        )}
        <AnswerView
          sections={sections}
          visible={visible}
          answers={report.answers}
          helpers={helpers}
          headingLevel="h3"
        />
        <div>
          <Button
            className="w-full sm:w-auto"
            onClick={() => {
              onChoose('saved');
            }}
          >
            Carry on with the saved answers
          </Button>
        </div>
      </Block>
      <Block title="What you typed before">
        <AnswerView
          sections={sections}
          visible={visible}
          answers={typed}
          helpers={helpers}
          headingLevel="h3"
        />
        <div>
          <Button
            className="w-full sm:w-auto"
            onClick={() => {
              onChoose('typed');
            }}
          >
            Use what I typed before
          </Button>
        </div>
      </Block>
      <BackLinks application={application} />
    </>
  );
}

function ReportWrite(props: Loaded & { onSent: () => void }) {
  const { application, report } = props;
  const kept = useKeptReport(report);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [different] = useState(() =>
    kept.moved
      ? differentAnswers(report.definition, kept.values, report.answers as Answers)
      : new Set<string>(),
  );
  if (different.size > 0 && choice === null) {
    return (
      <ChooseAnswers
        application={application}
        report={report}
        typed={kept.values}
        different={different}
        onChoose={(chosen) => {
          if (chosen === 'typed') kept.follow(versionOf(report.state, report.savedAt));
          else kept.discard();
          setChoice(chosen);
        }}
      />
    );
  }
  return <ReportForm {...props} choice={choice} />;
}

function ReportForm({
  application,
  report,
  onSent,
  choice,
}: Loaded & { onSent: () => void; choice: Choice | null }) {
  const draft = useReportDraft(application, report);
  const { definition } = report;
  const [attempt, setAttempt] = useState(0);
  const [problems, setProblems] = useState<readonly Problem[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const key = useRef<string | null>(null);
  useLeaveGuard(
    draft.status.status === 'failed' || draft.held.length > 0,
    'Some of your report is not saved. If you leave this page, you may lose it.',
  );

  // The button they chose with has gone, so the words about their choice take the focus.
  const chosen = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (choice !== null) chosen.current?.focus();
  }, [choice]);
  const opened = choice ?? (draft.restored ? 'typed' : null);

  async function send() {
    if (pending) return;
    const found = problemsOf(definition, draft.answers, 'submit');
    setProblems(found);
    setAttempt((count) => count + 1);
    if (found.length > 0) return;
    setPending(true);
    setMessage(null);
    key.current ??= crypto.randomUUID();
    try {
      await callApi(
        submitReport,
        {
          params: { applicationId: application.id, reportId: report.id },
          body: { answers: savable(definition, draft.answers, {}).body },
        },
        { idempotencyKey: key.current },
      );
      key.current = null;
      draft.sent();
      onSent();
    } catch (error) {
      if (sessionEnded(error)) {
        key.current = null;
        setMessage(signedOut);
        draft.signInAgain();
        return;
      }
      const refused = error instanceof ProblemError && error.status >= 400 && error.status < 500;
      if (refused) {
        key.current = null;
        setProblems(error.errors);
      }
      setMessage(refused ? error.detail : notSent);
    } finally {
      setPending(false);
    }
  }

  const sections = shownScreens(definition, draft.answers);
  const notes = new Map(
    report.state === 'returned'
      ? report.returnNotes.map((note) => [note.sectionId, note.note])
      : [],
  );
  const summary = problems.map((problem) => {
    const [fix] = toFix(sections, [problem]);
    return {
      fieldId: controlId(problem),
      message: fix ? labelledProblem(fix.label, fix.message) : problem.message,
    };
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      className="flex flex-col gap-10"
    >
      {report.state === 'returned' && (
        <p className="max-w-prose rounded-md border border-divider bg-warning-soft p-4 text-body text-ink">
          The funder sent this report back. Read why in your{' '}
          <Link to={messagesPath(application.id)}>messages</Link>
          {notes.size > 0 ? ' and in the notes beside each section below' : ''}, change what they
          asked, then send it again.
        </p>
      )}
      {opened !== null && (
        <p
          ref={chosen}
          tabIndex={choice === null ? undefined : -1}
          className="max-w-prose rounded-md border border-divider bg-accent-soft p-4 text-body text-ink"
        >
          {opening[opened]}
        </p>
      )}
      {attempt > 0 && summary.length > 0 && <ErrorSummary key={attempt} errors={summary} />}
      {sections.map((section) => (
        <FormSection
          key={section.id}
          section={section}
          visible={visibleFields(definition, draft.answers)}
          answers={draft.answers}
          problems={problems}
          helpers={helpers}
          onChange={draft.change}
          notice={<SectionNote note={notes.get(section.id)} />}
        />
      ))}
      {message !== null && (
        <p role="alert" className="max-w-prose text-body font-medium text-danger">
          {message}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <SaveStatus dated state={draft.status} />
        <HeldAnswers answers={heldAnswers(definition, draft.answers, draft.held)} />
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button
            type="submit"
            variant="primary"
            aria-disabled={pending || undefined}
            className="w-full sm:w-auto"
          >
            Send report<span className="sr-only">: {report.title}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            onClick={() => {
              void draft.save();
            }}
          >
            Save and come back later
          </Button>
        </div>
        <p className="max-w-prose text-sm text-muted">
          We save your report as you write. The funder sees nothing until you send it.
        </p>
      </div>
      <BackLinks application={application} />
    </form>
  );
}

function ReportBody({ application, report: first }: Loaded) {
  const [report, setReport] = useState(first);
  const [sent, setSent] = useState(false);
  const { words, tone } = reportStanding(report);
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink">
        <span>Due {reportDate(report.dueOn)}</span>
        <Tag tone={tone}>{words}</Tag>
      </p>
      {report.covers !== null && (
        <p className="max-w-prose text-body text-ink">
          This report covers {reportDate(report.covers.from)} to {reportDate(report.covers.to)}.
          {asksForFigures(report.definition) &&
            ' Give each figure for that time alone, and not for the grant so far.'}
        </p>
      )}
      {sent && (
        <p role="status" className="max-w-prose text-body font-medium text-ink">
          {report.title} sent to the funder. We will let you know if they need anything else.
        </p>
      )}
      {report.writable ? (
        <ReportWrite
          application={application}
          report={report}
          onSent={() => {
            void callApi(getApplicantReport, {
              params: { applicationId: application.id, reportId: report.id },
            }).then(setReport, () => {
              setReport({ ...report, state: 'submitted', writable: false });
            });
            setSent(true);
          }}
        />
      ) : (
        <ReportRead application={application} report={report} />
      )}
    </>
  );
}

function view(loaded: Loaded): View {
  return {
    heading: {
      title: loaded.report.title,
      about: nameOf(loaded.application),
      breadcrumbs: [
        ...crumbs(loaded.application, 'Progress reports').map((crumb, index, all) =>
          index === all.length - 1 ? { ...crumb, to: reportsPath(loaded.application.id) } : crumb,
        ),
        { label: loaded.report.title },
      ],
    },
    body: <ReportBody {...loaded} />,
  };
}

function ProgressReport() {
  const { applicationId = '', reportId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const [application, report] = await Promise.all([
      callApi(getApplication, { params: { applicationId } }),
      callApi(getApplicantReport, { params: { applicationId, reportId } }),
    ]);
    return { application, report };
  }, [applicationId, reportId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Progress report' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** One progress report: `/applications/:applicationId/progress-reports/:reportId`. */
export default function ReportPage() {
  return (
    <ApplyScreen>
      <ProgressReport />
    </ApplyScreen>
  );
}
