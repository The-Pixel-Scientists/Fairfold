// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What is waiting for the applicant, first on their start page: applications
// sent back or not finished, and what the funder waits for on an award, in the
// words of the award's own page (GrantPage). What is late or sent back comes first, then whatever is due soonest.
// Someone who has not applied yet is shown where to begin.

import { instantAt } from '@pixel-scientists/domain/platform';
import {
  conditionStates,
  getApplicantAgreement,
  listApplicantReports,
  listApplications,
} from '@pixel-scientists/grants/contracts';
import type { ApplicationSummary } from '@pixel-scientists/grants/contracts';
import { getApplicantFigures } from '@pixel-scientists/impact/contracts';
import { Link, LoadingState, Tag, useWording } from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { useCallback, useId } from 'react';

import { callApi } from '../api.ts';
import { standaloneLink } from '../links.ts';
import { useRead } from '../party/useRead.ts';
import {
  APPLICATIONS_PATH,
  PROGRAMMES_PATH,
  agreementPath,
  applicationPath,
  figuresPath,
  reportPath,
} from '../paths.ts';
import { dateOf, deadlineOf } from './format.ts';
import { hasGrant, reportWaiting, toSign } from './grantLink.tsx';
import { heldWords, toMeet } from './heldPayments.ts';
import { maybe } from './maybe.ts';
import { reportDate, reportStanding } from './reportStanding.ts';

/** The most shown here. The rest are on the applicant's own list. */
const SHOWN = 5;

interface Waiting {
  key: string;
  to: string;
  label: string;
  /** What it belongs to: the programme and round. */
  about: string;
  detail: string;
  tag: { words: string; tone: TagTone } | null;
  /** Late or sent back, so before anything with time left. */
  first: boolean;
  /** When it is due, to put the soonest first. */
  due: number;
}

const aboutOf = ({ round }: ApplicationSummary) => `${round.programmeTitle}, ${round.title}`;

/** An application the applicant still has to send, unless its deadline has gone. */
function unsent(application: ApplicationSummary, now: number): Waiting[] {
  const { id, round, status, closesAt } = application;
  const shared = { key: id, to: applicationPath(id), about: aboutOf(application) };
  if (status === 'changes_requested') {
    return [
      {
        ...shared,
        label: 'Change your application and send it again',
        detail: 'The funder has told you what to change',
        tag: { words: 'Sent back to you', tone: 'warning' },
        first: true,
        due: 0,
      },
    ];
  }
  const closes = instantAt(round.timeZone, closesAt ?? round.closesAt)?.getTime();
  if (status !== 'in_progress' || (closes !== undefined && closes <= now)) return [];
  return [
    {
      ...shared,
      label: 'Finish your application',
      detail: `Send it by ${deadlineOf(application)}`,
      tag: null,
      first: false,
      due: closes ?? Number.MAX_SAFE_INTEGER,
    },
  ];
}

/** What the funder is waiting for on an award. */
async function forAward(
  application: ApplicationSummary,
  agreementName: string,
  missed: () => void,
): Promise<Waiting[]> {
  const params = { applicationId: application.id };
  const about = aboutOf(application);
  const [agreement, reports, figures] = await Promise.all([
    maybe(callApi(getApplicantAgreement, { params }), missed),
    maybe(callApi(listApplicantReports, { params }), missed),
    maybe(callApi(getApplicantFigures, { params }), missed),
  ]);
  const waiting: Waiting[] = [];
  if (agreement?.agreement && toSign(agreement)) {
    const { offeredAt, signaturesNeeded } = agreement.agreement;
    const several = signaturesNeeded > 1;
    waiting.push({
      key: `${application.id}-agreement`,
      to: agreementPath(application.id),
      label: `${several ? 'Sign' : 'Accept'} your ${agreementName}`,
      about,
      detail: offeredAt ? `Offered ${dateOf(offeredAt)}` : 'Offered',
      tag: { words: several ? 'To sign' : 'To accept', tone: 'warning' },
      first: true,
      due: 0,
    });
  }
  for (const report of (reports?.reports ?? []).filter(reportWaiting)) {
    waiting.push({
      key: report.id,
      to: reportPath(application.id, report.id),
      label: report.title,
      about,
      detail: `Due ${reportDate(report.dueOn)}`,
      tag: reportStanding(report),
      first: report.state === 'returned' || report.step === 'overdue' || report.step === 'escalate',
      due: Date.parse(report.dueOn),
    });
  }
  for (const condition of agreement === null ? [] : toMeet(agreement)) {
    waiting.push({
      key: condition.id,
      to: agreementPath(application.id),
      label: condition.title,
      about,
      detail: heldWords(condition, agreement?.currency ?? 'GBP'),
      tag: { words: conditionStates[condition.state], tone: 'warning' },
      first: false,
      due: condition.payment ? Date.parse(condition.payment.dueOn) : 0,
    });
  }
  for (const figure of (figures?.figures ?? []).filter(({ state }) => state === 'queried')) {
    const indicator = figures?.indicators.find(({ id }) => id === figure.indicatorId);
    waiting.push({
      key: figure.id,
      to: figuresPath(application.id),
      label: `Answer the funder's question about ${indicator?.name ?? 'a figure'}`,
      about,
      detail: `For ${reportDate(figure.periodStart)} to ${reportDate(figure.periodEnd)}`,
      tag: { words: 'Question', tone: 'warning' },
      first: true,
      due: 0,
    });
  }
  return waiting;
}

async function readWaiting(agreementName: string) {
  const { applications } = await callApi(listApplications, {});
  const now = Date.now();
  let unsure = false;
  const missed = () => {
    unsure = true;
  };
  const lists = await Promise.all(
    applications.map(async (application) =>
      // Nothing more is asked for once an award is closed.
      application.status === 'awarded' && hasGrant(application)
        ? forAward(application, agreementName, missed)
        : unsent(application, now),
    ),
  );
  return {
    applied: applications.length > 0,
    unsure,
    waiting: lists.flat().sort((a, b) => Number(b.first) - Number(a.first) || a.due - b.due),
  };
}

export function WhatNeedsYou() {
  const agreementName = useWording()('award.agreement').toLowerCase();
  const { read } = useRead(useCallback(() => readWaiting(agreementName), [agreementName]));
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h2 id={titleId} className="text-xl font-semibold tracking-tight text-ink">
        What needs you
      </h2>
      {read.status === 'loading' && <LoadingState label="Checking what is waiting for you" />}
      {read.status === 'failed' && (
        <Unchecked>We could not check what is waiting for you.</Unchecked>
      )}
      {read.status === 'ready' && <List {...read.data} />}
    </section>
  );
}

/** Says that something may be missing, with the way to look for it. */
function Unchecked({ children }: { children: string }) {
  return (
    <p className="max-w-prose text-body text-ink">
      {children}{' '}
      <Link to={APPLICATIONS_PATH} className={standaloneLink}>
        See your applications
      </Link>
    </p>
  );
}

function List({
  applied,
  unsure,
  waiting,
}: {
  applied: boolean;
  /** Whether part of an award could not be read, so something may be missing here. */
  unsure: boolean;
  waiting: Waiting[];
}) {
  if (waiting.length === 0) {
    if (unsure) return <Unchecked>We could not check what is waiting for you.</Unchecked>;
    return applied ? (
      <p className="max-w-prose text-body text-ink">
        Nothing is waiting for you. We will email you when the funder asks for something.
      </p>
    ) : (
      <p className="max-w-prose text-body text-ink">
        You have not started an application yet.{' '}
        <Link to={PROGRAMMES_PATH} className={standaloneLink}>
          See what you can apply for
        </Link>
      </p>
    );
  }
  return (
    <>
      <ul
        role="list"
        className="divide-y divide-divider rounded-lg border border-divider bg-surface"
      >
        {waiting.slice(0, SHOWN).map(({ key, to, label, about, detail, tag }) => (
          <li
            key={key}
            className="flex flex-col items-start gap-2 p-5 sm:flex-row sm:justify-between sm:gap-4 sm:px-6"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <Link to={to} className={`${standaloneLink} font-semibold [overflow-wrap:anywhere]`}>
                {label}
                <span className="sr-only">, {about}</span>
              </Link>
              <p aria-hidden="true" className="text-body text-muted [overflow-wrap:anywhere]">
                {about}
              </p>
              <p className="text-body text-ink">{detail}</p>
            </div>
            {tag && (
              <span className="shrink-0">
                <Tag tone={tag.tone}>{tag.words}</Tag>
              </span>
            )}
          </li>
        ))}
      </ul>
      {unsure && <Unchecked>We could not check everything, so there may be more.</Unchecked>}
      {waiting.length > SHOWN && (
        <Link to={APPLICATIONS_PATH} className={standaloneLink}>
          See all {waiting.length} on your applications
        </Link>
      )}
    </>
  );
}
