// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One award at a glance, for its grantee: the headline figures, what the
// funder is waiting for, and everything sent so far, each with its date and
// where it stands: progress reports, payments and their conditions,
// spending over time and figures. Each part shows only once the funder uses
// it for this award, so a grant with no budget or no figures has no empty
// boxes, and each part leads on to its own page. The page's name, and the
// agreement's, are the funder's own words (its Wording settings).

import {
  conditionStates,
  fellowshipStandings,
  getApplicantAgreement,
  getApplicantSpend,
  getApplication,
  getOwnFellowship,
  listApplicantReports,
  listApplicantVariationRequests,
} from '@pixel-scientists/grants/contracts';
import type {
  ApplicantAgreement,
  ApplicantReport,
  ApplicantSpend,
  Application,
  OwnFellowship,
  VariationRequestList,
} from '@pixel-scientists/grants/contracts';
import { formatFigure, getApplicantFigures } from '@pixel-scientists/impact/contracts';
import type { ApplicantFigures } from '@pixel-scientists/impact/contracts';
import { wordingCatalogue } from '@pixel-scientists/domain/platform';
import type { WordingKey } from '@pixel-scientists/domain/platform';
import {
  Button,
  Link,
  Notice,
  Stats,
  Tag,
  buttonLook,
  useParams,
  useWording,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { StatItem, TagTone } from '@pixel-scientists/ui';
import { useCallback } from 'react';
import type { ReactNode } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import {
  agreementPath,
  changesPath,
  peoplePath,
  figuresPath,
  outcomePath,
  reportPath,
  reportsPath,
  sentPath,
  spendPath,
} from '../paths.ts';
import { reportWaiting, toSign } from './grantLink.tsx';
import { heldPayment, heldWords, toMeet } from './heldPayments.ts';
import type { AwardCondition } from './heldPayments.ts';
import { reportStanding } from './reportStanding.ts';
import { maybe } from './maybe.ts';
import { MessagesLink } from './messagesLink.tsx';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { SpendHistory, committedOf, dateWords, pounds, used } from './spendHistory.tsx';
import { OfferWithdrawn, StatusTag } from './status.tsx';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

interface Loaded {
  application: Application;
  reports: ApplicantReport[] | null;
  agreement: ApplicantAgreement | null;
  spend: ApplicantSpend | null;
  figures: ApplicantFigures | null;
  changes: VariationRequestList | null;
  fellowship: OwnFellowship | null;
  /** Whether a part could not be read, so the page may be short of something. */
  unsure: boolean;
}

type Word = ReturnType<typeof useWording>;

const row = 'flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4';

/** A list of things sent or due, one a row, with hairlines between. */
function Rows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul role="list" aria-label={label} className="flex flex-col divide-y divide-divider">
      {children}
    </ul>
  );
}

function Row({ title, detail, tag }: { title: ReactNode; detail: ReactNode; tag?: ReactNode }) {
  return (
    <li className={row}>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-ink [overflow-wrap:anywhere]">{title}</span>
        <span className="block text-sm text-muted">{detail}</span>
      </span>
      {tag !== undefined && <span className="shrink-0">{tag}</span>}
    </li>
  );
}

/** A way on from a part of the page, to the page where it is done. */
function Onward({ to, children }: { to: string; children: ReactNode }) {
  return (
    <div>
      <Link to={to} {...buttonLook('secondary', 'w-full sm:w-auto')}>
        {children}
      </Link>
    </div>
  );
}

const figureStanding = {
  submitted: { words: 'Sent to the funder', tone: 'info' },
  queried: { words: 'The funder has a question', tone: 'warning' },
  accepted: { words: 'Accepted', tone: 'success' },
} as const satisfies Record<string, { words: string; tone: TagTone }>;

interface Task {
  key: string;
  words: string;
  detail: string;
  to: string;
  tone: TagTone;
  tag: string;
}

/** What the funder is waiting for from the grantee, most pressing first. */
function tasksOf(
  { application, reports, agreement, figures }: Loaded,
  word: Word,
  /** The day of a moment where the funder is. */
  dayOf: (moment: string) => string,
): Task[] {
  const tasks: Task[] = [];
  if (agreement?.agreement && toSign(agreement)) {
    const several = agreement.agreement.signaturesNeeded > 1;
    tasks.push({
      key: 'agreement',
      words: `${several ? 'Sign' : 'Accept'} your ${word('award.agreement').toLowerCase()}`,
      detail: agreement.agreement.offeredAt
        ? `Offered ${dateWords(dayOf(agreement.agreement.offeredAt))}`
        : 'Offered',
      to: agreementPath(application.id),
      tone: 'warning',
      tag: several ? 'To sign' : 'To accept',
    });
  }
  for (const report of reports ?? []) {
    if (!reportWaiting(report)) continue;
    const { words, tone } = reportStanding(report);
    tasks.push({
      key: `report-${report.id}`,
      words: report.title,
      detail: `Due ${dateWords(report.dueOn)}`,
      to: reportPath(application.id, report.id),
      tone,
      tag: words,
    });
  }
  for (const condition of agreement === null ? [] : toMeet(agreement)) {
    tasks.push({
      key: `condition-${condition.id}`,
      words: condition.title,
      detail: heldWords(condition, agreement?.currency ?? 'GBP'),
      to: agreementPath(application.id),
      tone: 'warning',
      tag: conditionStates[condition.state],
    });
  }
  for (const figure of figures?.figures ?? []) {
    if (figure.state !== 'queried') continue;
    const indicator = figures?.indicators.find(({ id }) => id === figure.indicatorId);
    tasks.push({
      key: `figure-${figure.id}`,
      words: `Answer the funder's question about ${indicator?.name ?? 'a figure'}`,
      detail: `For ${dateWords(figure.periodStart)} to ${dateWords(figure.periodEnd)}`,
      to: figuresPath(application.id),
      tone: 'warning',
      tag: 'Question',
    });
  }
  return tasks;
}

function ToDo({
  tasks,
  unsure,
  retry,
}: {
  tasks: readonly Task[];
  unsure: boolean;
  retry: () => void;
}) {
  if (unsure) {
    return (
      <>
        <Notice
          tone="warning"
          title="Some of this page did not load"
          action={<Button onClick={retry}>Try again</Button>}
        >
          There may be something for you to do that is not shown here.
        </Notice>
        {tasks.length > 0 && <TaskList tasks={tasks} />}
      </>
    );
  }
  if (tasks.length === 0) {
    return (
      <p className="max-w-prose text-body text-ink">
        Nothing is waiting for you. When the funder asks for something, it shows here.
      </p>
    );
  }
  return <TaskList tasks={tasks} />;
}

function TaskList({ tasks }: { tasks: readonly Task[] }) {
  return (
    <ul role="list" aria-label="What to do next" className="flex flex-col gap-3">
      {tasks.map((task) => (
        <li
          key={task.key}
          className="flex flex-col gap-2 rounded-lg border border-divider bg-surface p-4 sm:flex-row sm:items-center sm:gap-4"
        >
          <span className="min-w-0 flex-1">
            <Link to={task.to} className="font-medium [overflow-wrap:anywhere]">
              {task.words}
            </Link>
            <span className="block text-sm text-muted">{task.detail}</span>
          </span>
          <span className="shrink-0">
            <Tag tone={task.tone}>{task.tag}</Tag>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The grant's currency (#144): its round's, as whichever part has loaded says. */
function currencyOf({ application, agreement, spend }: Loaded): string {
  if (agreement !== null) return agreement.currency;
  if (application.outcome?.result === 'accepted') return application.outcome.amount.currency;
  return spend?.currency ?? 'GBP';
}

function headline(loaded: Loaded): StatItem[] {
  const { application, reports, agreement, spend } = loaded;
  const currency = currencyOf(loaded);
  const awarded =
    agreement?.awardMinor ??
    (application.outcome?.result === 'accepted' ? application.outcome.amount.amountMinor : null);
  const items: StatItem[] = [];
  if (awarded !== null) items.push({ label: 'Awarded', value: pounds(awarded, currency) });
  const dates = agreement?.dates ?? null;
  // A fellowship says its own dates, further down.
  if (dates !== null && dates.endsOn !== null && loaded.fellowship === null) {
    const moved = dates.firstEndsOn !== null && dates.firstEndsOn !== dates.endsOn;
    items.push({
      label: 'Ends',
      value: dateWords(dates.endsOn),
      ...(moved
        ? { detail: `First agreed as ${dateWords(dates.firstEndsOn ?? '')}` }
        : dates.startsOn !== null
          ? { detail: `Starts ${dateWords(dates.startsOn)}` }
          : {}),
    });
  }
  if (agreement !== null && agreement.payments.length > 0) {
    const paid = agreement.payments.filter((payment) => payment.paid);
    items.push({
      label: 'Paid so far',
      value: pounds(
        paid.reduce((sum, payment) => sum + payment.amountMinor, 0),
        currency,
      ),
      // What was paid back is not taken off, so it says so beside the figure (#1168).
      detail: `${String(paid.length)} of ${String(agreement.payments.length)} payments${
        agreement.repaidMinor > 0
          ? `, before ${pounds(agreement.repaidMinor, currency)} paid back`
          : ''
      }`,
    });
  }
  if (spend !== null && spend.lines.length > 0) {
    const committed = spend.lines.reduce((sum, line) => sum + committedOf(line), 0);
    const latest = spend.history.at(-1);
    items.push({
      label: 'Spent so far',
      value: pounds(spend.totals.actualMinor, currency),
      detail:
        // The funder can change the total too, and then it is not what the report said.
        latest?.actualMinor !== spend.totals.actualMinor
          ? `${used(spend.totals.actualMinor, committed)} of the budget`
          : `${used(spend.totals.actualMinor, committed)} of the budget, up to ${dateWords(latest.periodEnd)}`,
    });
  }
  if (reports !== null && reports.length > 0) {
    const sent = reports.filter(({ state }) => state === 'submitted' || state === 'accepted');
    items.push({
      label: 'Reports sent',
      value: `${String(sent.length)} of ${String(reports.length)}`,
      detail: `${String(reports.filter(({ state }) => state === 'accepted').length)} accepted`,
    });
  }
  return items;
}

function Reports({
  application,
  reports,
}: {
  application: Application;
  reports: ApplicantReport[];
}) {
  const tenantDay = useTenantDay();
  return (
    <Block title="Progress reports">
      <Rows label="Progress reports">
        {reports.map((report) => {
          const { words, tone } = reportStanding(report);
          return (
            <Row
              key={report.id}
              title={
                report.writable || report.state !== 'due' ? (
                  <Link to={reportPath(application.id, report.id)}>{report.title}</Link>
                ) : (
                  report.title
                )
              }
              detail={
                report.submittedAt === null
                  ? `Due ${dateWords(report.dueOn)}`
                  : `Due ${dateWords(report.dueOn)}. Sent ${dateWords(tenantDay(report.submittedAt))}`
              }
              tag={<Tag tone={tone}>{words}</Tag>}
            />
          );
        })}
      </Rows>
      <Onward to={reportsPath(application.id)}>Go to your progress reports</Onward>
    </Block>
  );
}

function Payments({
  application,
  agreement,
  reports,
  word,
}: {
  application: Application;
  agreement: ApplicantAgreement;
  reports: readonly ApplicantReport[];
  word: Word;
}) {
  const tenantDay = useTenantDay();
  const terms = agreement.agreement;
  const waitsFor = ({ reportId, payment }: AwardCondition) => {
    const report = reports.find(({ id }) => id === reportId);
    const metBy =
      report === undefined ? null : `Met when the funder accepts your “${report.title}”`;
    // An older server does not say which payment it is.
    if (payment === undefined) return metBy ?? 'Must be met before the payment it is for is made';
    const held = `Holds back ${heldPayment(payment, agreement.currency)}`;
    return metBy === null ? held : `${held}. ${metBy}`;
  };
  return (
    <Block title="Payments">
      {terms !== null && (
        <p className="max-w-prose text-body text-ink">
          {word('award.agreement')}:{' '}
          {terms.state === 'accepted' && terms.acceptedAt !== null
            ? `accepted ${dateWords(tenantDay(terms.acceptedAt))}.`
            : agreement.offerWithdrawn
              ? 'not accepted before the offer was withdrawn.'
              : toSign(agreement)
                ? `waiting for you to ${terms.signaturesNeeded > 1 ? 'sign' : 'accept'} it.`
                : 'waiting for others at your organisation to sign it.'}{' '}
          <Link to={agreementPath(application.id)}>Read it</Link>
        </p>
      )}
      {agreement.payments.length > 0 && (
        <Rows label="Payments">
          {agreement.payments.map((payment, index) => (
            <Row
              key={`${payment.dueOn}-${String(index)}`}
              title={pounds(payment.amountMinor, agreement.currency)}
              detail={
                payment.cameBackOn !== null
                  ? `Your bank sent it back on ${dateWords(payment.cameBackOn)}. It will be paid again. If your bank details have changed, tell the funder.`
                  : payment.paidOn !== null
                    ? `Paid ${dateWords(payment.paidOn)}, due ${dateWords(payment.dueOn)}`
                    : `${payment.paid ? 'Was due' : 'Due'} ${dateWords(payment.dueOn)}`
              }
              tag={
                payment.paid ? (
                  <Tag tone="success">Paid</Tag>
                ) : payment.cameBackOn !== null ? (
                  // The grantee's bank sent it back, and the funder pays it again (#285).
                  <Tag tone="warning">Your bank sent it back</Tag>
                ) : agreement.offerWithdrawn ? (
                  <Tag tone="neutral">Offer withdrawn</Tag>
                ) : (
                  <Tag tone="neutral">To come</Tag>
                )
              }
            />
          ))}
        </Rows>
      )}
      {agreement.conditions.length > 0 && (
        <>
          <h3 className="text-lg font-semibold text-ink">{word('award.conditions')}</h3>
          <Rows label={word('award.conditions')}>
            {agreement.conditions.map((condition) => (
              <Row
                key={condition.id}
                title={condition.title}
                detail={waitsFor(condition)}
                tag={
                  <Tag
                    tone={
                      condition.state === 'open'
                        ? 'warning'
                        : condition.state === 'met'
                          ? 'success'
                          : 'neutral'
                    }
                  >
                    {conditionStates[condition.state]}
                  </Tag>
                }
              />
            ))}
          </Rows>
        </>
      )}
    </Block>
  );
}

const standingTone: Record<OwnFellowship['standing'], TagTone> = {
  upcoming: 'info',
  active: 'success',
  paused: 'warning',
  finished: 'neutral',
  ended_early: 'neutral',
};

/** A key's word in the funder's own wording, or the key where Fairfold no longer ships it. */
const wordFor = (word: Word, kind: 'role' | 'outcome', key: string) => {
  const wording = `fellowship_${kind}.${key}`;
  return wording in wordingCatalogue ? word(wording as WordingKey) : key;
};

/** The last change to the dates, said at the top of the page as the email said it. */
function FellowshipChanged({
  change,
  calledOff,
}: {
  change: NonNullable<OwnFellowship['latestChange']>;
  /** Whether the change called reviews off. */
  calledOff: boolean;
}) {
  const ends = dateWords(change.endsOnAfter);
  const was = `It was due to end on ${dateWords(change.endsOnBefore)}.`;
  const { title, says, tone } = {
    extension: { title: `Your fellowship now ends on ${ends}`, says: was, tone: 'info' },
    pause: {
      title: `Your fellowship is paused from ${dateWords(change.effectiveOn)}`,
      says:
        change.expectedBackOn === null
          ? 'No day is set yet for you to come back.'
          : `The funder expects you back on ${dateWords(change.expectedBackOn)}.`,
      tone: 'warning',
    },
    return: {
      title: `Your fellowship is no longer paused from ${dateWords(change.effectiveOn)}`,
      says: `It now ends on ${ends}.`,
      tone: 'info',
    },
    early_end: {
      title: `Your fellowship ends early, on ${ends}`,
      says: `${was}${calledOff ? ' The reviews planned for after that day are called off.' : ''}`,
      tone: 'warning',
    },
  }[change.kind] as { title: string; says: string; tone: 'info' | 'warning' };
  return (
    <Notice tone={tone} title={title}>
      {says} If you did not expect this, send the funder a message.
    </Notice>
  );
}

/** The fellow's own fellowship (#119): where and until when, who supports them, and their reviews. */
function Fellowship({ fellowship, word }: { fellowship: OwnFellowship; word: Word }) {
  const { standing, expectedBackOn, endsOn, firstEndsOn } = fellowship;
  return (
    <Block title="Your fellowship">
      <Rows label="Your fellowship">
        <Row
          title={fellowship.title || 'Where it stands'}
          detail={`${dateWords(fellowship.startsOn)} to ${dateWords(endsOn)}${
            endsOn === firstEndsOn ? '' : `, first planned to end ${dateWords(firstEndsOn)}`
          }${expectedBackOn === null ? '' : `. Expected back ${dateWords(expectedBackOn)}`}`}
          tag={<Tag tone={standingTone[standing]}>{fellowshipStandings[standing]}</Tag>}
        />
        {fellowship.host !== null && (
          <Row title={fellowship.host} detail={word('fellowship.host')} />
        )}
        {fellowship.people.map((person) => (
          <Row
            key={`${person.role} ${person.name}`}
            title={person.name}
            detail={wordFor(word, 'role', person.role)}
          />
        ))}
      </Rows>
      {fellowship.reviews.length > 0 && (
        <>
          <h3 className="text-lg font-semibold text-ink">Progress reviews</h3>
          <Rows label="Progress reviews">
            {fellowship.reviews.map((review, index) => (
              <Row
                key={index}
                title={review.title}
                detail={
                  review.heldOn !== null
                    ? `Held ${dateWords(review.heldOn)}`
                    : `${review.calledOff ? 'Was due' : 'Due'} ${dateWords(review.dueOn)}`
                }
                tag={
                  <Tag tone={review.outcome === null ? 'neutral' : 'info'}>
                    {review.outcome !== null
                      ? wordFor(word, 'outcome', review.outcome)
                      : review.calledOff
                        ? 'Called off'
                        : 'To come'}
                  </Tag>
                }
              />
            ))}
          </Rows>
        </>
      )}
    </Block>
  );
}

function Figures({
  application,
  figures,
}: {
  application: Application;
  figures: ApplicantFigures;
}) {
  const tenantDay = useTenantDay();
  return (
    <Block title="Figures">
      {figures.figures.length === 0 ? (
        <p className="max-w-prose text-body text-ink">
          You have not sent any figures yet. The funder asks for {figures.indicators.length}{' '}
          {figures.indicators.length === 1 ? 'figure' : 'figures'}.
        </p>
      ) : (
        <Rows label="Figures sent">
          {figures.figures.map((figure) => {
            const indicator = figures.indicators.find(({ id }) => id === figure.indicatorId);
            const standing = figureStanding[figure.state];
            return (
              <Row
                key={figure.id}
                title={
                  indicator === undefined
                    ? String(figure.value)
                    : `${indicator.name}: ${formatFigure(indicator, figure.value)}`
                }
                detail={`For ${dateWords(figure.periodStart)} to ${dateWords(figure.periodEnd)}. Sent ${dateWords(tenantDay(figure.reportedAt))}`}
                tag={<Tag tone={standing.tone}>{standing.words}</Tag>}
              />
            );
          })}
        </Rows>
      )}
      <Onward to={figuresPath(application.id)}>Go to your figures</Onward>
    </Block>
  );
}

/** A grantee's asks to change the grant: how many wait, and the way to ask (#242). */
function Changes({
  application,
  changes,
}: {
  application: Application;
  changes: VariationRequestList;
}) {
  const waiting = changes.requests.filter(({ state }) => state === 'waiting').length;
  return (
    <Block title="Changes to your grant">
      <p className="max-w-prose text-body text-ink">
        {waiting > 0
          ? `${String(waiting)} ${waiting === 1 ? 'ask is' : 'asks are'} with the funder.`
          : 'Need more time, to move money between budget lines, or another change? Ask the funder.'}
      </p>
      <Onward to={changesPath(application.id)}>
        {changes.open && changes.mayAsk ? 'Ask for a change' : 'See your asks'}
      </Onward>
    </Block>
  );
}

function grantView(
  loaded: Loaded,
  word: Word,
  retry: () => void,
  dayOf: (moment: string) => string,
): View {
  const { application, reports, agreement, spend, figures, changes, fellowship } = loaded;
  const title = word('award.overview');
  const stats = headline(loaded);
  const showFigures =
    figures !== null && (figures.indicators.length > 0 || figures.figures.length > 0);
  return {
    heading: {
      title,
      ...placeOf(application, title),
      intro: (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            {nameOf(application)}, for {application.organisation.name}.
          </span>
          <StatusTag
            status={application.status}
            winners={application.round.namesWinners}
            outcome={application.outcome}
          />
        </p>
      ),
    },
    body: (
      <>
        {agreement?.offerWithdrawn === true && <OfferWithdrawn />}
        {fellowship !== null && fellowship.latestChange !== null && (
          <FellowshipChanged
            change={fellowship.latestChange}
            calledOff={fellowship.reviews.some((review) => review.calledOff)}
          />
        )}
        {stats.length > 0 && <Stats label="Your grant in figures" items={stats} />}
        <Block title="What to do next">
          <ToDo tasks={tasksOf(loaded, word, dayOf)} unsure={loaded.unsure} retry={retry} />
        </Block>
        {fellowship !== null && <Fellowship fellowship={fellowship} word={word} />}
        {reports !== null && reports.length > 0 && (
          <Reports application={application} reports={reports} />
        )}
        {agreement !== null &&
          (agreement.agreement !== null ||
            agreement.payments.length > 0 ||
            agreement.conditions.length > 0) && (
            <Payments
              application={application}
              agreement={agreement}
              reports={reports ?? []}
              word={word}
            />
          )}
        {spend !== null && spend.lines.length > 0 && (
          <Block title="Spending">
            <SpendHistory
              history={spend.history}
              lines={spend.lines}
              work={spend.work}
              agreedMinor={spend.lines.reduce((sum, line) => sum + committedOf(line), 0)}
              currency={spend.currency}
            />
            <Onward to={spendPath(application.id)}>
              {spend.closed ? 'See your spending' : 'Report your spending'}
            </Onward>
          </Block>
        )}
        {showFigures && <Figures application={application} figures={figures} />}
        {changes !== null && (changes.open || changes.requests.length > 0) && (
          <Changes application={application} changes={changes} />
        )}
        <Block title="Your application">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link to={sentPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
              See your application
            </Link>
            {application.outcome !== null && (
              <Link
                to={outcomePath(application.id)}
                {...buttonLook('secondary', 'w-full sm:w-auto')}
              >
                Read your outcome
              </Link>
            )}
            <MessagesLink applicationId={application.id} />
            {application.appliesAs !== 'individual' && (
              <Link
                to={peoplePath(application.id)}
                {...buttonLook('secondary', 'w-full sm:w-auto')}
              >
                Who is working on this
              </Link>
            )}
          </div>
        </Block>
      </>
    ),
  };
}

function Grant() {
  const { applicationId = '' } = useParams();
  const word = useWording();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    let unsure = false;
    const missed = () => {
      unsure = true;
    };
    const [application, reports, agreement, spend, figures, changes, fellowship] =
      await Promise.all([
        callApi(getApplication, { params }),
        maybe(
          callApi(listApplicantReports, { params }).then((sent) => sent.reports),
          missed,
        ),
        maybe(callApi(getApplicantAgreement, { params }), missed),
        maybe(callApi(getApplicantSpend, { params }), missed),
        maybe(callApi(getApplicantFigures, { params }), missed),
        maybe(callApi(listApplicantVariationRequests, { params }), missed),
        maybe(
          callApi(getOwnFellowship, { params }).then((own) => own.fellowship),
          missed,
        ),
      ]);
    return { application, reports, agreement, spend, figures, changes, fellowship, unsure };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  const tenantDay = useTenantDay();
  const view = useCallback(
    (data: Loaded) => grantView(data, word, retry, tenantDay),
    [word, retry, tenantDay],
  );
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: word('award.overview') }}
      missing={noApplication}
      view={view}
    />
  );
}

/** One award at a glance: `/applications/:applicationId/grant`. */
export default function GrantPage() {
  return (
    <ApplyScreen>
      <Grant />
    </ApplyScreen>
  );
}
