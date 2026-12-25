// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the trustees' pages share (#394): the signed-in frame, dates in
// words, a card for a meeting and a decision, filters and pages of a list.

import type {
  TrusteeDecision,
  TrusteeMeetingRow,
  TrusteeProposalRow,
  VoteChoice,
} from '@pixel-scientists/governance/contracts';
import { Button, FormField, Input, Link, Select, Tag, useNavigate } from '@pixel-scientists/ui';
import type { BreadcrumbItem, TagTone } from '@pixel-scientists/ui';
import { dateFormatOf, formatNumber } from '@pixel-scientists/domain/platform';
import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';

import { Screen } from '../auth/Screen.tsx';
import { standaloneLink } from '../links.ts';
import { addressOf, BOARD_PATH, boardMeetingPath } from './paths.ts';

export const boardCrumb: BreadcrumbItem = { label: 'Your board', to: BOARD_PATH };

/** A trustees' page, for someone signed in. A new record starts the page afresh. */
export function BoardScreen({ children, name }: { children: ReactNode; name?: string }) {
  return (
    <Screen kind="applicant">
      <Fragment key={name}>{children}</Fragment>
    </Screen>
  );
}

const days = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-04-01`, or a time on it, as "1 April 2026". */
export const dayOf = (date: string) => days.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;

/** How far off a day is, such as "Tomorrow" or "In 12 days". Empty once it has passed. */
export function until(today: string, on: string): string {
  const left = Math.round((Date.parse(on) - Date.parse(today)) / 86_400_000);
  if (left < 0) return '';
  if (left === 0) return 'Today';
  return left === 1 ? 'Tomorrow' : `In ${String(left)} days`;
}

export function sizeOf(bytes: number): string {
  return bytes < 1_000_000
    ? `${String(Math.max(1, Math.round(bytes / 1000)))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export const card =
  'flex flex-col gap-2 rounded-lg border border-divider bg-surface p-5 shadow-(--shadow-raised) sm:p-6';

const attendance: Readonly<
  Record<NonNullable<TrusteeMeetingRow['attendance']>, { tone: TagTone; words: string }>
> = {
  present: { tone: 'success', words: 'You were there' },
  apologies: { tone: 'neutral', words: 'You sent apologies' },
  absent: { tone: 'warning', words: 'You were not there' },
};

/** What a meeting's tags say: how soon it is, or whether the trustee came and the minutes are agreed. */
export function MeetingTags({ meeting, today }: { meeting: TrusteeMeetingRow; today?: string }) {
  const soon = today === undefined ? '' : until(today, meeting.heldOn);
  return (
    <>
      {meeting.status === 'cancelled' && <Tag tone="danger">Cancelled</Tag>}
      {meeting.status === 'planned' && soon !== '' && <Tag tone="info">{soon}</Tag>}
      {meeting.attendance !== null && (
        <Tag tone={attendance[meeting.attendance].tone}>{attendance[meeting.attendance].words}</Tag>
      )}
      {meeting.status === 'held' && !meeting.minutesApproved && (
        <Tag tone="neutral">Minutes not agreed yet</Tag>
      )}
    </>
  );
}

export function MeetingCard({ meeting, today }: { meeting: TrusteeMeetingRow; today?: string }) {
  return (
    <li className={card}>
      <h3 className="text-lg font-semibold">
        <Link
          to={boardMeetingPath(meeting.id)}
          className={`${standaloneLink} [overflow-wrap:anywhere]`}
        >
          {meeting.title}
        </Link>
      </h3>
      <p className="text-body text-ink">
        {dayOf(meeting.heldOn)}
        {meeting.location !== '' && `, ${meeting.location}`}
      </p>
      <p className="flex flex-wrap items-center gap-2 text-body text-muted">
        <span>{meeting.board.name}</span>
        <MeetingTags meeting={meeting} {...(today === undefined ? {} : { today })} />
      </p>
    </li>
  );
}

/** A trustee's own answer to a proposal, in words. */
export const answerWords: Readonly<Record<VoteChoice, string>> = {
  for: 'You voted for it.',
  against: 'You voted against it.',
  abstained: 'You abstained.',
  recused: 'You took no part.',
};

/** Whether a proposal still needs the trustee's answer, or what came of it. */
export function ProposalTags({ proposal, today }: { proposal: TrusteeProposalRow; today: string }) {
  if (proposal.decision !== null) return <Tag tone="info">{proposal.decision.outcome}</Tag>;
  if (proposal.status === 'withdrawn') return <Tag tone="neutral">Withdrawn</Tag>;
  if (!proposal.open) return <Tag tone="neutral">Waiting for the outcome</Tag>;
  return (
    <>
      <Tag tone="info">{until(today, proposal.closesOn)}</Tag>
      {proposal.choice === null ? (
        <Tag tone="warning">You have not answered</Tag>
      ) : (
        <Tag tone="success">You have answered</Tag>
      )}
    </>
  );
}

/** A decision as the register has it. How each person voted is in the pack and the minutes. */
export function DecisionCard({ decision, linked }: { decision: TrusteeDecision; linked: boolean }) {
  const { votes } = decision;
  return (
    <li className={card}>
      <h3 className="text-lg font-semibold text-ink [overflow-wrap:anywhere]">{decision.title}</h3>
      <p className="flex flex-wrap items-center gap-2 text-body text-muted">
        <Tag tone="info">{decision.outcome}</Tag>
        <span>
          {decision.board.name}, {dayOf(decision.decidedOn)}
        </span>
      </p>
      {decision.text !== '' && (
        <p className="max-w-prose whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">
          {decision.text}
        </p>
      )}
      {votes !== null && (
        <p className="text-body text-muted">
          {votes.for} for, {votes.against} against, {votes.abstained} abstained
        </p>
      )}
      {linked && decision.meetingId !== null && (
        <p>
          <Link to={boardMeetingPath(decision.meetingId)} className={standaloneLink}>
            See the meeting<span className="sr-only"> that decided {decision.title}</span>
          </Link>
        </p>
      )}
    </li>
  );
}

type Query = Readonly<Record<string, string | undefined>>;

/** Choices kept in the address, so a list can be bookmarked and Back works. */
export function PickFilter({
  path,
  query,
  name,
  label,
  all,
  options,
}: {
  path: string;
  query: Query;
  name: string;
  label: string;
  all: string;
  options: readonly (readonly [value: string, label: string])[];
}) {
  const navigate = useNavigate();
  return (
    <FormField id={`filter-${name}`} label={label} className="w-full sm:w-56">
      <Select
        value={query[name] ?? ''}
        onChange={(event) => {
          navigate(
            addressOf(path, { ...query, page: undefined, [name]: event.currentTarget.value }),
          );
        }}
      >
        <option value="">{all}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

export function SearchBox({ path, query, label }: { path: string; query: Query; label: string }) {
  const navigate = useNavigate();
  const [typed, setTyped] = useState(query['search'] ?? '');
  return (
    <form
      role="search"
      className="flex w-full items-end gap-2 sm:w-auto"
      onSubmit={(event) => {
        event.preventDefault();
        navigate(addressOf(path, { ...query, page: undefined, search: typed.trim() }));
      }}
    >
      <FormField id="filter-search" label={label} className="min-w-0 flex-1">
        <Input
          type="search"
          value={typed}
          onChange={(event) => {
            setTyped(event.currentTarget.value);
          }}
        />
      </FormField>
      <Button type="submit">Search</Button>
    </form>
  );
}

export function Pages({
  path,
  query,
  list,
  what,
}: {
  path: string;
  query: Query;
  list: { readonly page: number; readonly pages: number };
  what: string;
}) {
  if (list.pages <= 1) return null;
  const to = (page: number) => addressOf(path, { ...query, page: String(page) });
  return (
    <nav aria-label={`Pages of ${what}`} className="flex flex-wrap items-center gap-4 text-body">
      {list.page > 1 && (
        <Link to={to(list.page - 1)} className={standaloneLink}>
          Previous page
        </Link>
      )}
      <span className="text-muted">
        Page {list.page} of {list.pages}
      </span>
      {list.page < list.pages && (
        <Link to={to(list.page + 1)} className={standaloneLink}>
          Next page
        </Link>
      )}
    </nav>
  );
}
