// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The columns of the lists that show on more than one page.

import { Link, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { count, None } from '@pixel-scientists/ui/tool';

import { endedKinds, formatInstantDay, formatInterview } from '../contracts/index.ts';
import type { CandidateSummary, Slot, VacancySummary } from '../contracts/index.ts';
import { candidatePath, candidatesOf, vacancyPath } from './paths.ts';
import { candidateName, stageTones, vacancyStatusWords } from './words.ts';

/** A candidate's name linked to their page, or their number where the panel may not know who they are. */
export function CandidateLink({
  candidate,
}: {
  candidate: Readonly<{ id: string; name: string | null; number: number }>;
}) {
  return <Link to={candidatePath(candidate.id)}>{candidateName(candidate)}</Link>;
}

/** How many of a vacancy's candidates are at one part of it, linked to them where the member may see them. */
const at =
  (of: (row: VacancySummary) => number, standing: string, see: boolean, words: string) =>
  // A cell, not a component: DataTable calls it for each row.
  (row: VacancySummary) => {
    const n = of(row);
    if (n === 0) return <None words="None" />;
    return see ? (
      <Link to={`${candidatesOf(row.id)}&standing=${standing}`}>
        {count(n)}{' '}
        <span className="sr-only">
          {words}, {row.title}
        </span>
      </Link>
    ) : (
      count(n)
    );
  };

export const vacancyColumns = (
  timeZone: string,
  see: boolean,
): readonly Column<VacancySummary>[] => [
  {
    key: 'title',
    header: 'Job',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-80 wrap-anywhere whitespace-normal">
        <Link to={vacancyPath(row.id)}>{row.title}</Link>
        {(row.reference !== '' || row.posts > 1) && (
          <span className="block text-sm text-muted">
            {[
              ...(row.reference === '' ? [] : [row.reference]),
              ...(row.posts > 1 ? [`${count(row.posts)} posts`] : []),
            ].join(', ')}
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Where it stands',
    cell: (row) => (
      <span className="flex flex-col items-start gap-0.5">
        <Tag tone={vacancyStatusWords[row.status].tone}>{vacancyStatusWords[row.status].label}</Tag>
        {row.closesAt !== null && (
          <span className="text-sm text-muted">
            {`${row.status === 'closed' || row.status === 'cancelled' ? 'Was open until' : 'Until'} ${formatInstantDay(row.closesAt, timeZone)}`}
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'applied',
    header: 'Applied',
    align: 'end',
    cell: (row) =>
      row.applied === 0 ? (
        <None words="None" />
      ) : see ? (
        <Link to={candidatesOf(row.id)}>
          {count(row.applied)} <span className="sr-only">applied, {row.title}</span>
        </Link>
      ) : (
        count(row.applied)
      ),
  },
  {
    key: 'sift',
    header: 'Shortlisting',
    align: 'end',
    cell: at((row) => row.toSift, 'sift', see, 'at shortlisting'),
  },
  {
    key: 'interview',
    header: 'Interview',
    align: 'end',
    cell: at((row) => row.atInterview, 'interview', see, 'at interview'),
  },
  {
    key: 'offer',
    header: 'Offer',
    align: 'end',
    cell: at((row) => row.atOffer, 'offer', see, 'with an offer'),
  },
  {
    key: 'hired',
    header: 'Hired',
    align: 'end',
    cell: at((row) => row.hired, 'hired', see, 'hired'),
  },
];

export const candidateColumns = (timeZone: string): readonly Column<CandidateSummary>[] => [
  {
    key: 'name',
    header: 'Candidate',
    rowHeader: true,
    cell: (row) => (
      <span className="flex flex-col">
        <CandidateLink candidate={row} />
        {row.hidden && <span className="text-sm text-muted">Name hidden while you shortlist</span>}
        {row.clearedAt !== null && (
          <span className="text-sm text-muted">Their record was deleted</span>
        )}
      </span>
    ),
  },
  {
    key: 'vacancy',
    header: 'Job',
    cell: (row) => (
      <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={vacancyPath(row.vacancy.id)}>{row.vacancy.name}</Link>
      </span>
    ),
  },
  {
    key: 'stage',
    header: 'Stage',
    cell: (row) => <Tag tone={stageTones[row.stage.kind]}>{row.stage.name}</Tag>,
  },
  {
    key: 'since',
    header: 'Since',
    cell: (row) => formatInstantDay(row.stageSince, timeZone),
  },
  {
    key: 'scores',
    header: 'Scored by',
    align: 'end',
    cell: (row) =>
      row.scoresNeeded === 0 ? (
        <None words="No scores needed" />
      ) : (
        `${count(row.scored)} of ${count(row.scoresNeeded)}`
      ),
  },
  {
    key: 'missing',
    header: 'Files missing',
    align: 'end',
    cell: (row) =>
      row.documentsMissing === 0 || endedKinds.includes(row.stage.kind) ? (
        <None words="None" />
      ) : (
        <Tag tone="warning">{count(row.documentsMissing)}</Tag>
      ),
  },
];

export const slotColumns = (timeZone: string): readonly Column<Slot>[] => [
  {
    key: 'time',
    header: 'When',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-32 wrap-anywhere whitespace-normal">
        {formatInterview(row, timeZone)}
        {row.place !== '' && (
          <span className="block text-sm text-muted [overflow-wrap:anywhere]">{row.place}</span>
        )}
      </span>
    ),
  },
  {
    key: 'who',
    header: 'Candidate',
    cell: (row) =>
      row.candidate === null ? (
        <Tag tone="neutral">Free</Tag>
      ) : (
        <CandidateLink candidate={row.candidate} />
      ),
  },
  {
    key: 'job',
    header: 'Job',
    cell: (row) => (
      <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={vacancyPath(row.vacancy.id)}>{row.vacancy.name}</Link>
        <span className="block text-sm text-muted">{row.stage.name}</span>
      </span>
    ),
  },
];
