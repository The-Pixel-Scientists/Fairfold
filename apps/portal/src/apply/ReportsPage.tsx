// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The progress reports a grant owes the funder, each with its due date, and
// a form to write and send each one not yet sent, or sent back. A report goes
// to the funder as a message about the application, so it also shows on the
// messages page. What the applicant types lives in this component only, and
// a press of "Send report" makes one report however often it is repeated.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  getApplication,
  listApplicantReports,
  reportMessages,
  reportStates,
  reportSubmissionSchema,
  submitReport,
} from '@pixel-scientists/grants/contracts';
import type { ApplicantReport, Application } from '@pixel-scientists/grants/contracts';
import {
  Button,
  ErrorSummary,
  FormField,
  Link,
  Tag,
  Textarea,
  buttonClassName,
  useParams,
} from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { useCallback, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath, messagesPath } from '../paths.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { crumbs, loadingApplication, nameOf, noApplication } from './views.tsx';

interface Loaded {
  application: Application;
  reports: ApplicantReport[];
}

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const formatDate = (date: string) => dateFormat.format(new Date(`${date}T00:00Z`));

const notSent = 'Your report was not sent. Check your connection and select Send report again.';

/** What a report's state means to the applicant, and how it looks. */
function standing(report: ApplicantReport): { words: string; tone: TagTone } {
  if (report.state === 'accepted') return { words: reportStates.accepted, tone: 'success' };
  if (report.state === 'submitted') return { words: 'Sent, waiting for the funder', tone: 'info' };
  if (report.state === 'returned') return { words: 'Sent back to you', tone: 'warning' };
  if (report.step === 'overdue' || report.step === 'escalate') {
    return { words: 'Overdue', tone: 'danger' };
  }
  return { words: 'Not sent yet', tone: 'neutral' };
}

function ReportForm({
  applicationId,
  report,
  onSent,
}: {
  applicationId: string;
  report: ApplicantReport;
  onSent: (report: ApplicantReport) => void;
}) {
  const field = `report-${report.id}`;
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const key = useRef<string | null>(null);

  async function send() {
    if (pending) return;
    setAttempt((count) => count + 1);
    const checked = reportSubmissionSchema.safeParse({ body: text });
    if (!checked.success) {
      setProblem(checked.error.issues[0]?.message ?? reportMessages.body);
      return;
    }
    setProblem(null);
    setPending(true);
    key.current ??= crypto.randomUUID();
    try {
      const sent = await callApi(
        submitReport,
        { params: { applicationId, reportId: report.id }, body: { body: text } },
        { idempotencyKey: key.current },
      );
      key.current = null;
      setText('');
      onSent(sent);
    } catch (error) {
      const refused = error instanceof ProblemError && error.status >= 400 && error.status < 500;
      if (refused) key.current = null;
      setProblem(refused ? (error.errors[0]?.message ?? error.detail) : notSent);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      className="flex flex-col gap-4"
    >
      {problem !== null && (
        <ErrorSummary key={attempt} errors={[{ fieldId: field, message: problem }]} />
      )}
      <FormField
        id={field}
        label={`Write your ${report.title}`}
        hint="Up to 1,800 characters. Say what the grant has done so far. We do not save it until you send it."
        error={problem}
      >
        <Textarea
          rows={8}
          value={text}
          autoComplete="off"
          onChange={(event) => {
            key.current = null;
            setText(event.target.value);
          }}
        />
      </FormField>
      <div>
        <Button
          type="submit"
          variant="primary"
          aria-disabled={pending || undefined}
          className="w-full sm:w-auto"
        >
          Send report<span className="sr-only">: {report.title}</span>
        </Button>
      </div>
    </form>
  );
}

function Reports({ application, reports: first }: Loaded) {
  const [reports, setReports] = useState(first);
  const [notice, setNotice] = useState('');
  return (
    <>
      <p role="status" className="text-body font-medium text-ink empty:hidden">
        {notice}
      </p>
      {reports.length === 0 ? (
        <Block title="Progress reports">
          <p className="max-w-prose text-body text-ink">
            The funder has not asked for any progress reports on this grant.
          </p>
        </Block>
      ) : (
        reports.map((report) => {
          const { words, tone } = standing(report);
          return (
            <Block key={report.id} title={report.title}>
              <div className="flex flex-col gap-4">
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink">
                  Due {formatDate(report.dueOn)}
                  <Tag tone={tone}>{words}</Tag>
                </p>
                {report.state === 'returned' && (
                  <p className="max-w-prose text-body text-ink">
                    The funder has sent this report back. Read why in your{' '}
                    <Link to={messagesPath(application.id)}>messages</Link>, then send it again.
                  </p>
                )}
                {(report.state === 'due' || report.state === 'returned') && (
                  <ReportForm
                    applicationId={application.id}
                    report={report}
                    onSent={(sent) => {
                      setReports((current) =>
                        current.map((other) => (other.id === sent.id ? sent : other)),
                      );
                      setNotice(`${sent.title} sent to the funder.`);
                    }}
                  />
                )}
              </div>
            </Block>
          );
        })
      )}
      <div>
        <Link
          to={applicationPath(application.id)}
          className={buttonClassName('secondary', 'w-full sm:w-auto')}
        >
          Back to your application
        </Link>
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  return {
    heading: {
      title: 'Progress reports',
      breadcrumbs: crumbs(loaded.application, 'Progress reports'),
      intro: <p>The reports {nameOf(loaded.application)} owes the funder, and when each is due.</p>,
    },
    body: <Reports {...loaded} />,
  };
}

function ProgressReports() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, { reports }] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(listApplicantReports, { params }),
    ]);
    return { application, reports };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Progress reports' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** The progress reports a grant owes: `/applications/:applicationId/progress-reports`. */
export default function ReportsPage() {
  return (
    <ApplyScreen>
      <ProgressReports />
    </ApplyScreen>
  );
}
