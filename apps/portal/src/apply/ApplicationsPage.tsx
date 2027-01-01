// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Everything the applicant has started or sent, with the status they are
// allowed to see, and, once its decision is released, the way to read it. A
// sent application can be withdrawn until then, after asking them to confirm.
// Stages, scores and unreleased decisions never reach this page: the API sends
// only what an applicant may see.

import { ProblemError } from '@pixel-scientists/domain/api';
import { formatMoney } from '@pixel-scientists/domain/platform';
import { listApplications, withdrawApplication } from '@pixel-scientists/grants/contracts';
import type {
  ApplicantStatus,
  ApplicationList,
  ApplicationSummary,
} from '@pixel-scientists/grants/contracts';
import { Button, Dialog, EmptyState, Link, buttonLook } from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { callApi } from '../api.ts';
import { ReadPage, homeCrumb } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import {
  PROGRAMMES_PATH,
  applicationPath,
  outcomePath,
  sentPath,
  submittedPath,
} from '../paths.ts';
import { dateOf, deadlineOf, hasMoreTime } from './format.ts';
import { GrantLink, hasGrant } from './grantLink.tsx';
import { Invitations } from './invitations.tsx';
import { MessagesLink } from './messagesLink.tsx';
import { ApplyScreen, Block } from './parts.tsx';
import { StatusTag, isWithdrawn } from './status.tsx';

const TITLE = 'Your applications';
const breadcrumbs = [homeCrumb, { label: TITLE }];

/**
 * What each status means for the applicant. A decision is mentioned only
 * once it is released, so nothing here hints at one before that.
 */
const notes: Partial<Record<ApplicantStatus, string>> = {
  in_progress: 'Not sent yet. Everything you have written is saved.',
  submitted: 'We have your application. We will email you when there is news.',
  under_review: 'We are reading your application. We will email you when there is news.',
  changes_requested:
    'We have sent this back for you to change. Read our message, change your answers and send them again.',
  awarded:
    'Your application was successful. Your grant page shows what is due and everything you have sent.',
  waitlisted: 'You are on our waiting list. Read your outcome to see what this means.',
  not_funded:
    'We could not offer you a grant this time. Read your outcome to see what you can do next.',
  withdrawn: 'You withdrew this application.',
};

const offerWithdrawn =
  'We have withdrawn our offer of this grant, so nothing more is due to be paid. Send us a message if you did not expect this.';

const readApplications = () => callApi(listApplications, {});

const nameOf = ({ round }: Pick<ApplicationSummary, 'round'>) =>
  `${round.programmeTitle}, ${round.title}`;

/** Only a sent application whose decision is not released can be withdrawn. */
const canWithdraw = (status: ApplicantStatus) =>
  status === 'submitted' || status === 'under_review' || status === 'changes_requested';

function Withdraw({
  application,
  onWithdrawn,
}: {
  application: ApplicationSummary;
  onWithdrawn: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function withdraw() {
    if (pending) return;
    setPending(true);
    setProblem(null);
    try {
      await callApi(withdrawApplication, { params: { applicationId: application.id } });
      setOpen(false);
      onWithdrawn();
    } catch (error) {
      setProblem(
        error instanceof ProblemError && error.status >= 400 && error.status < 500
          ? error.detail
          : 'We could not withdraw your application. Check your connection and try again.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        className="w-full sm:w-auto"
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        Withdraw application <span className="sr-only">for {nameOf(application)}</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
        title="Withdraw this application?"
        description={
          <>
            <p>
              You are withdrawing your application to {nameOf(application)}. We will not make a
              decision on it. You cannot undo this.
            </p>
            <p className="mt-2">
              To apply again, you must start a new application while the programme is still open.
            </p>
          </>
        }
        actions={
          <>
            <Button
              variant="danger"
              aria-disabled={pending || undefined}
              onClick={() => void withdraw()}
            >
              {pending ? 'Withdrawing…' : 'Withdraw application'}
            </Button>
            <Button
              variant="primary"
              data-autofocus
              onClick={() => {
                setOpen(false);
              }}
            >
              Keep my application
            </Button>
          </>
        }
      >
        {problem && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
      </Dialog>
    </>
  );
}

interface CardProps {
  application: ApplicationSummary;
  status: ApplicantStatus;
  onWithdrawn: () => void;
}

type Fact = readonly [term: string, value: string];

/** What to show about an application, by where it stands. An award shows its amount. */
function factsOf(application: ApplicationSummary, status: ApplicantStatus): Fact[] {
  const { organisation, submittedAt, outcome } = application;
  // An individual's application is in the applicant's own name (#209).
  const applicant: Fact =
    application.appliesAs === 'individual'
      ? ['Applicant', 'You']
      : ['Organisation', organisation.name];
  if (status === 'in_progress') {
    return [
      applicant,
      ['Last saved', dateOf(application.updatedAt)],
      [hasMoreTime(application) ? 'Your deadline' : 'Closes', deadlineOf(application)],
    ];
  }
  return [
    applicant,
    ...(submittedAt === null ? [] : [['Sent', dateOf(submittedAt)] satisfies Fact]),
    ...(outcome?.result === 'accepted'
      ? [['Amount awarded', formatMoney(outcome.amount)] satisfies Fact]
      : []),
    ...(outcome?.result === 'accepted' && outcome.firstAmount !== undefined
      ? [['First awarded', formatMoney(outcome.firstAmount)] satisfies Fact]
      : []),
  ];
}

function Card({ application, status, onWithdrawn }: CardProps) {
  const { round } = application;
  const facts = factsOf(application, status);
  const note = isWithdrawn(application.outcome) ? offerWithdrawn : notes[status];
  const granted = hasGrant({ status, outcome: application.outcome });
  const action =
    status === 'in_progress' ? (
      <Link to={applicationPath(application.id)} {...buttonLook('primary', 'w-full sm:w-auto')}>
        Continue application <span className="sr-only">for {nameOf(application)}</span>
      </Link>
    ) : status === 'changes_requested' ? (
      <Link to={applicationPath(application.id)} {...buttonLook('primary', 'w-full sm:w-auto')}>
        Make your changes <span className="sr-only">to {nameOf(application)}</span>
      </Link>
    ) : status === 'submitted' || status === 'under_review' ? (
      <Link to={submittedPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
        See what happens next <span className="sr-only">for {nameOf(application)}</span>
      </Link>
    ) : application.outcome === null ? null : (
      <Link to={outcomePath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
        {application.outcome.feedback ? 'Read your outcome and feedback' : 'Read your outcome'}{' '}
        <span className="sr-only">for {nameOf(application)}</span>
      </Link>
    );

  return (
    <li className="flex flex-col gap-5 rounded-lg border border-divider bg-surface p-5 shadow-(--shadow-raised) sm:p-6">
      <div className="flex flex-col-reverse items-start gap-2 sm:flex-row sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-sm font-medium text-muted">{round.programmeTitle}</p>
          <h3 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
            {round.title}
            {/* Two rounds can share a name, such as "Autumn 2026", and headings are often read alone. */}
            <span className="sr-only">, {round.programmeTitle}</span>
          </h3>
        </div>
        <span>
          <StatusTag status={status} winners={round.namesWinners} outcome={application.outcome} />
        </span>
      </div>
      <dl className="flex flex-col gap-2 sm:grid sm:grid-cols-3 sm:gap-x-6">
        {facts.map(([term, value]) => (
          <div
            key={term}
            className="flex items-baseline justify-between gap-4 sm:min-w-0 sm:flex-col sm:justify-start sm:gap-0.5"
          >
            <dt className="shrink-0 text-sm font-medium text-muted">{term}</dt>
            <dd className="min-w-0 text-end text-body text-ink [overflow-wrap:anywhere] sm:text-start">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-4 border-t border-divider pt-4">
        {note && <p className="max-w-prose text-body text-muted">{note}</p>}
        {application.yourPart?.part === 'colleague' && (
          <p className="max-w-prose text-body text-muted">
            You are working on this as a colleague
            {application.yourPart.maySubmit ? ', and you can submit for the organisation.' : '.'}
          </p>
        )}
        {(action || canWithdraw(status) || status !== 'in_progress') && (
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            {granted && <GrantLink applicationId={application.id} of={nameOf(application)} />}
            {action}
            {status !== 'in_progress' && application.submittedAt !== null && (
              <Link to={sentPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
                See your application <span className="sr-only">for {nameOf(application)}</span>
              </Link>
            )}
            {status !== 'in_progress' && (
              <MessagesLink applicationId={application.id} of={nameOf(application)} />
            )}
            {canWithdraw(status) && application.yourPart?.maySubmit !== false && (
              <Withdraw application={application} onWithdrawn={onWithdrawn} />
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Block title={title}>
      <ul role="list" className="flex flex-col gap-4">
        {children}
      </ul>
    </Block>
  );
}

function Applications({ applications }: ApplicationList) {
  const [withdrawn, setWithdrawn] = useState<readonly string[]>([]);
  const [notice, setNotice] = useState('');
  const noticeElement = useRef<HTMLParagraphElement>(null);

  // The button that withdrew an application is gone, so the notice takes focus.
  useEffect(() => {
    if (notice !== '') noticeElement.current?.focus();
  }, [notice]);

  if (applications.length === 0) {
    return (
      <EmptyState
        title="You have not started an application"
        action={
          <Link to={PROGRAMMES_PATH} {...buttonLook('primary')}>
            See programmes you can apply to
          </Link>
        }
      >
        <p>Choose a programme to read about it. You can start an application from there.</p>
      </EmptyState>
    );
  }

  const statusOf = (application: ApplicationSummary): ApplicantStatus =>
    withdrawn.includes(application.id) ? 'withdrawn' : application.status;
  const cards = (list: readonly ApplicationSummary[]) =>
    list.map((application) => (
      <Card
        key={application.id}
        application={application}
        status={statusOf(application)}
        onWithdrawn={() => {
          setWithdrawn((current) => [...current, application.id]);
          setNotice(`Your application to ${nameOf(application)} is withdrawn.`);
        }}
      />
    ));
  const toFinish = applications.filter((application) =>
    ['in_progress', 'changes_requested'].includes(statusOf(application)),
  );
  const sent = applications.filter(
    (application) => !['in_progress', 'changes_requested'].includes(statusOf(application)),
  );

  return (
    <>
      <p ref={noticeElement} role="status" tabIndex={-1} className="empty:hidden">
        {notice}
      </p>
      {toFinish.length > 0 && <Group title="To finish">{cards(toFinish)}</Group>}
      {sent.length > 0 && <Group title="Sent">{cards(sent)}</Group>}
      <div className="border-t border-divider pt-6">
        <Link to={PROGRAMMES_PATH} className="inline-flex min-h-control items-center">
          See programmes you can apply to
        </Link>
      </div>
    </>
  );
}

function List() {
  const { read, retry } = useRead(readApplications);
  return (
    <ReadPage
      title={TITLE}
      breadcrumbs={breadcrumbs}
      intro={<p>Everything you have started or sent, in one place.</p>}
      read={read}
      retry={retry}
    >
      {(list) => (
        <>
          <Invitations onAccepted={retry} />
          <Applications {...list} />
        </>
      )}
    </ReadPage>
  );
}

/** The applicant's applications: `/applications`. */
export default function ApplicationsPage() {
  return (
    <ApplyScreen>
      <List />
    </ApplyScreen>
  );
}
