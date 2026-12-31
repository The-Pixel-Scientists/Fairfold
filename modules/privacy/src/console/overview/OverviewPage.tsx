// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The data protection overview (#191): open requests by days left, breaches
// by the step they wait for, DPIAs due for review and consent month by month,
// with the next thing to do at the top. Each part shows only for a member who
// holds its permission, and links through to the screen where the work is.

import { call } from '@pixel-scientists/domain/api';
import {
  FormField,
  Link,
  PageHeader,
  Panel,
  Select,
  Stats,
  Tag,
  useCan,
} from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { dateFormatOf, formatNumber } from '@pixel-scientists/domain/platform';

import {
  breachSteps,
  consentChannels,
  getBreachOverview,
  getConsentOverview,
  getDpiaOverview,
  getRequestOverview,
} from '../../contracts/index.ts';
import type {
  BreachOverview,
  BreachStep,
  ConsentOverview,
  DpiaOverview,
  RequestOverview,
} from '../../contracts/index.ts';
import { useRead, useRegulator, useZone } from '../hooks.ts';
import type { Read } from '../hooks.ts';
import { Reading } from '../parts.tsx';
import { viewPath } from '../paths.ts';
import { dpiaWords, formatDate, formatMoment, kindWords } from '../words.ts';
import { PrivacySections } from '../PrivacySections.tsx';

const loadRequests = () => call(getRequestOverview, {});
const loadBreaches = () => call(getBreachOverview, {});
const loadDpias = () => call(getDpiaOverview, {});
const loadConsent = (purpose: string | null) =>
  call(getConsentOverview, { query: purpose === null ? {} : { purpose } });
const nothing = () => Promise.resolve(null);

/** Each step a breach waits for. `regulator` is what the organisation calls it. */
const stepWords = (regulator: string): Readonly<Record<BreachStep, string>> => ({
  assess: 'Waiting for an assessment',
  tell_ico: `Tell the ${regulator}`,
  tell_people: 'Tell the people affected',
  done: 'Nothing more to do',
});

const channelWords: Readonly<Record<(typeof consentChannels)[number], string>> = {
  email: 'Email',
  sms: 'Text message',
  phone: 'Phone',
  post: 'Post',
};

const plural = (count: number, one: string, other: string) =>
  `${formatNumber(count)} ${count === 1 ? one : other}`;

/** "3 days left", "Due today" or "2 days overdue". */
export function daysLeftWords(days: number): string {
  if (days === 0) return 'Due today';
  return days > 0
    ? `${plural(days, 'day', 'days')} left`
    : `${plural(-days, 'day', 'days')} overdue`;
}

/** "5 hours" or, from two days, "7 days". */
const agoWords = (hours: number): string =>
  hours < 48 ? plural(hours, 'hour', 'hours') : plural(Math.floor(hours / 24), 'day', 'days');

const monthWords = dateFormatOf({
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const monthName = (month: string) => monthWords.format(new Date(`${month}-01T00:00:00Z`));

const ready = <T,>(read: Read<T | null>): T | null => (read.status === 'ready' ? read.value : null);

/** The one thing to do first, from whichever parts have loaded. */
export function nextAction(parts: {
  requests: RequestOverview | null;
  breaches: BreachOverview | null;
  dpias: DpiaOverview | null;
  /** Whether the member may open the legal holds. */
  holds: boolean;
  /** What the organisation calls its data protection regulator. */
  regulator: string;
}): { text: string; to: string } | null {
  const { requests, breaches, dpias, regulator } = parts;
  const clock = breaches?.clockRunning[0];
  if (clock !== undefined) {
    return {
      text:
        clock.hoursRemaining < 0
          ? `${stepWords(regulator)[clock.step]}: the 72 hours to tell the ${regulator} of a breach ended ${agoWords(-clock.hoursRemaining)} ago.`
          : `${stepWords(regulator)[clock.step]}: the ${regulator} must hear of a breach within ${plural(clock.hoursRemaining, 'hour', 'hours')}.`,
      to: viewPath('breach', clock.id),
    };
  }
  const first = requests?.soonest[0];
  if (first !== undefined && first.daysLeft <= 7) {
    return {
      text: `Answer the ${kindWords[first.kind].toLowerCase()} request: ${daysLeftWords(first.daysLeft).toLowerCase()}.`,
      to: viewPath('request', first.id),
    };
  }
  if (breaches !== null && breaches.steps.assess > 0) {
    return {
      text: `Assess ${plural(breaches.steps.assess, 'breach', 'breaches')} not yet assessed.`,
      to: viewPath('breaches'),
    };
  }
  if (requests !== null && requests.awaitingFirst !== null) {
    return {
      text:
        requests.awaitingReply === 1
          ? 'Reply to the person waiting to hear from you about their request.'
          : `${formatNumber(requests.awaitingReply)} people are waiting to hear from you about a request. Reply first to the one due soonest.`,
      to: viewPath('request', requests.awaitingFirst),
    };
  }
  const review = dpias?.reviews[0];
  if (review !== undefined && review.daysLeft <= 14) {
    return {
      text: `Review the DPIA ${review.title}: ${daysLeftWords(review.daysLeft).toLowerCase()}.`,
      to: viewPath('dpia', review.id),
    };
  }
  if (parts.holds && requests !== null && requests.holdsToReview > 0) {
    return {
      text: `Look again at ${plural(requests.holdsToReview, 'legal hold', 'legal holds')}: the review date has come.`,
      to: viewPath('holds'),
    };
  }
  return null;
}

/**
 * A link to a record or list for a member who may open it; for a member who
 * may only read the overview, the same words without the link.
 */
function To({ to, linked, children }: { to: string; linked: boolean; children: ReactNode }) {
  return linked ? (
    <Link to={to}>{children}</Link>
  ) : (
    <span className="text-body text-ink">{children}</span>
  );
}

function RequestsPart({ overview, linked }: { overview: RequestOverview; linked: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      <Stats
        label="Open requests by days left"
        items={[
          { label: 'Overdue', value: formatNumber(overview.overdue) },
          { label: 'Due within 7 days', value: formatNumber(overview.dueThisWeek) },
          { label: 'Due within 30 days', value: formatNumber(overview.dueThisMonth) },
          { label: 'Due later', value: formatNumber(overview.dueLater) },
          { label: 'Clock paused', value: formatNumber(overview.paused) },
          { label: 'Waiting for your reply', value: formatNumber(overview.awaitingReply) },
        ]}
      />
      <p className="text-body text-muted">
        {plural(overview.open, 'request', 'requests')} open;{' '}
        {plural(overview.closedLast90Days, 'request', 'requests')} closed in the last 90 days.{' '}
        {plural(overview.holdsOpen, 'legal hold', 'legal holds')} open
        {overview.holdsToReview === 0
          ? ''
          : `, ${String(overview.holdsToReview)} due to be looked at again`}
        .
      </p>
      {overview.soonest.length > 0 && (
        <ul aria-label="Requests due soonest" className="flex flex-col gap-2">
          {overview.soonest.map((request) => (
            <li key={request.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <To to={viewPath('request', request.id)} linked={linked}>
                {kindWords[request.kind]} request
                {/* Two requests of one kind would be two links with one name, so each carries its date. */}
                <span className="sr-only">, due {formatDate(request.dueOn)}</span>
              </To>
              <span aria-hidden="true" className="text-body text-muted">
                due {formatDate(request.dueOn)}
              </span>
              <Tag
                tone={
                  request.daysLeft < 0 ? 'danger' : request.daysLeft <= 7 ? 'warning' : 'neutral'
                }
              >
                {daysLeftWords(request.daysLeft)}
              </Tag>
            </li>
          ))}
        </ul>
      )}
      {linked && (
        <p>
          <Link to={viewPath('requests')}>Every request</Link>
        </p>
      )}
    </div>
  );
}

function BreachesPart({ overview, linked }: { overview: BreachOverview; linked: boolean }) {
  const regulator = useRegulator();
  const words = stepWords(regulator);
  const zone = useZone();
  return (
    <div className="flex flex-col gap-4">
      <Stats
        label="Breaches by the step they wait for"
        items={breachSteps.map((step) => ({
          label: words[step],
          value: formatNumber(overview.steps[step]),
        }))}
      />
      {overview.clockRunning.length > 0 && (
        <ul
          aria-label={`Breaches the ${regulator} has not yet been told of`}
          className="flex flex-col gap-2"
        >
          {overview.clockRunning.map((breach) => (
            <li key={breach.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <To to={viewPath('breach', breach.id)} linked={linked}>
                Breach found at {formatMoment(breach.becameAwareAt, zone)}
              </To>
              <Tag tone={breach.hoursRemaining < 24 ? 'danger' : 'warning'}>
                {breach.hoursRemaining < 0
                  ? `${agoWords(-breach.hoursRemaining)} past the deadline to tell the ${regulator}`
                  : `${plural(breach.hoursRemaining, 'hour', 'hours')} left to tell the ${regulator}`}
              </Tag>
            </li>
          ))}
        </ul>
      )}
      {linked && (
        <p>
          <Link to={viewPath('breaches')}>The breach log</Link>
        </p>
      )}
    </div>
  );
}

function DpiasPart({ overview, linked }: { overview: DpiaOverview; linked: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      <Stats
        label="DPIAs by status"
        items={(['draft', 'in_review', 'signed_off', 'review_due'] as const).map((status) => ({
          label: dpiaWords[status],
          value: formatNumber(overview.statuses[status]),
        }))}
      />
      {overview.reviews.length > 0 ? (
        <ul aria-label="DPIA reviews coming up" className="flex flex-col gap-2">
          {overview.reviews.map((dpia) => (
            <li key={dpia.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <To to={viewPath('dpia', dpia.id)} linked={linked}>
                {dpia.title}
              </To>
              <span className="text-body text-muted">review by {formatDate(dpia.reviewOn)}</span>
              <Tag
                tone={dpia.daysLeft < 0 ? 'danger' : dpia.daysLeft <= 14 ? 'warning' : 'neutral'}
              >
                {daysLeftWords(dpia.daysLeft)}
              </Tag>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body text-muted">No reviews are due in the next 60 days.</p>
      )}
      {linked && (
        <p>
          <Link to={viewPath('dpias')}>Every DPIA</Link>
        </p>
      )}
    </div>
  );
}

/** The purpose by the funder's own label. */
const purposeLabel = (overview: ConsentOverview): string =>
  overview.purposes.find(({ key }) => key === overview.purpose)?.label ?? overview.purpose;

function ConsentPart({ overview }: { overview: ConsentOverview }) {
  const most = Math.max(1, ...overview.months.map((month) => month.holding));
  const label = purposeLabel(overview);
  const named = `Consent for ${label}, month by month`;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-muted">
        People who agreed to hear from you about {label}. Each month counts who started and who
        stopped holding it on any channel, so the months add up to the holding.
      </p>
      <Stats
        label="People holding consent now, by channel"
        items={consentChannels.map((channel) => ({
          label: channelWords[channel],
          value: formatNumber(overview.channels[channel]),
        }))}
      />
      <div
        role="region"
        aria-label={named}
        tabIndex={0}
        className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <table className="w-full text-body">
          <caption className="sr-only">{named}</caption>
          <thead>
            <tr className="border-b border-divider text-left text-sm text-muted">
              <th scope="col" className="py-2 pr-4 font-medium">
                Month
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                Started
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                Stopped
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                Holding at the end
              </th>
              <th scope="col" className="w-1/3 py-2 font-medium">
                <span className="sr-only">Holding, as a bar</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {overview.months.map((month) => (
              <tr key={month.month} className="border-b border-divider last:border-0">
                <th scope="row" className="py-2 pr-4 text-left font-medium text-ink">
                  {monthName(month.month)}
                </th>
                <td className="py-2 pr-4 text-right tabular-nums">{formatNumber(month.started)}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{formatNumber(month.stopped)}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{formatNumber(month.holding)}</td>
                <td className="py-2" aria-hidden="true">
                  <div
                    className="forced-mark h-2 rounded-full bg-accent"
                    style={{ width: `${String(Math.round((month.holding / most) * 100))}%` }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Where data protection stands, for the members who do the work. */
export function OverviewPage() {
  // Every part reads under the overview permission; each links on only for a member who works on it.
  const reads = useCan('privacy.overview.read');
  const can = {
    holds: useCan('privacy.holds.manage'),
    requests: useCan('privacy.requests.manage'),
    breaches: useCan('privacy.breaches.manage'),
    dpias: useCan('privacy.dpias.manage'),
  };
  const requests = useRead(reads ? loadRequests : nothing);
  const breaches = useRead(reads ? loadBreaches : nothing);
  const dpias = useRead(reads ? loadDpias : nothing);
  const [purpose, setPurpose] = useState<string | null>(null);
  const consent = useRead(reads ? loadConsent : nothing, purpose);
  // The last purposes read, kept while another purpose loads so the choice stays put.
  const consentNow = ready(consent.state);
  const [shown, setShown] = useState<ConsentOverview | null>(null);
  if (consentNow !== null && consentNow !== shown) setShown(consentNow);
  const regulator = useRegulator();
  const next = nextAction({
    regulator,
    requests: can.requests ? ready(requests.state) : null,
    breaches: can.breaches ? ready(breaches.state) : null,
    dpias: can.dpias ? ready(dpias.state) : null,
    holds: can.holds,
  });

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Data protection overview"
        description="What is open, what is due and what needs doing first, across rights requests, breaches, impact assessments and consent."
      >
        <PrivacySections current="overview" />
      </PageHeader>
      {next !== null && (
        <p className="text-body text-ink">
          <span className="font-semibold">Next: </span>
          <Link to={next.to}>{next.text}</Link>
        </p>
      )}
      {reads && (
        <Panel title="Rights requests">
          <Reading state={requests.state} label="Loading requests" retry={requests.reload} inline>
            {(overview) =>
              overview === null ? null : <RequestsPart overview={overview} linked={can.requests} />
            }
          </Reading>
        </Panel>
      )}
      {reads && (
        <Panel title="Breaches">
          <Reading state={breaches.state} label="Loading breaches" retry={breaches.reload} inline>
            {(overview) =>
              overview === null ? null : <BreachesPart overview={overview} linked={can.breaches} />
            }
          </Reading>
        </Panel>
      )}
      {reads && (
        <Panel title="Impact assessments">
          <Reading state={dpias.state} label="Loading DPIAs" retry={dpias.reload} inline>
            {(overview) =>
              overview === null ? null : <DpiasPart overview={overview} linked={can.dpias} />
            }
          </Reading>
        </Panel>
      )}
      {reads && (
        <Panel title="Consent to be contacted">
          {shown !== null && shown.purposes.length > 1 && (
            <FormField id="consent-purpose" label="Purpose" className="max-w-sm">
              <Select
                value={purpose ?? shown.purpose}
                onChange={(event) => {
                  setPurpose(event.currentTarget.value);
                }}
              >
                {shown.purposes.map((each) => (
                  <option key={each.key} value={each.key}>
                    {each.archived ? `${each.label} (no longer offered)` : each.label}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
          <Reading state={consent.state} label="Loading consent" retry={consent.reload} inline>
            {(overview) => (overview === null ? null : <ConsentPart overview={overview} />)}
          </Reading>
        </Panel>
      )}
    </div>
  );
}
