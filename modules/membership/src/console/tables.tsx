// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Columns more than one page shows, so a member, an application or an amount
// reads the same on the landing page, its own list and a member's page.

import { Link, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { count, money, None } from '@pixel-scientists/ui/tool';

import { formatDay, formatInstantDay, formatPrice, formatWhen } from '../contracts/index.ts';
import type {
  ApplicationSummary,
  ChargeSummary,
  MemberEventSummary,
  MemberLabel,
  MemberSummary,
} from '../contracts/index.ts';
import { applicationPath, chargePath, eventPath, memberPath } from './paths.ts';
import {
  applicationWords,
  chargeKindWords,
  chargeStanding,
  chargeWords,
  nameOf,
  standingWords,
} from './words.ts';

/** A member's name, as a link to their page, with their number under it. */
export function MemberLink({ member }: { member: MemberLabel }) {
  return (
    <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
      <Link to={memberPath(member.id)}>{nameOf(member.party)}</Link>
      <span className="block text-sm text-muted">
        {[
          ...(member.number === null ? [] : [member.number]),
          ...(member.party.kind === 'organisation' ? ['organisation'] : []),
        ].join(', ')}
      </span>
    </span>
  );
}

export const memberColumns = (currency: string): readonly Column<MemberSummary>[] => [
  {
    key: 'member',
    header: 'Member',
    rowHeader: true,
    cell: (row) => <MemberLink member={row} />,
  },
  {
    key: 'grade',
    header: 'Grade',
    cell: (row) => (
      <span className="block max-w-48 min-w-32 wrap-anywhere whitespace-normal">
        {row.grade.name}
      </span>
    ),
  },
  {
    key: 'standing',
    header: 'Where they stand',
    cell: (row) => {
      const { label, tone } = standingWords[row.standing];
      return <Tag tone={tone}>{label}</Tag>;
    },
  },
  {
    key: 'joined',
    header: 'Joined',
    cell: (row) => (row.joinedOn === null ? <None words="Not yet" /> : formatDay(row.joinedOn)),
  },
  {
    key: 'ends',
    header: 'Paid up to',
    cell: (row) =>
      row.forLife ? 'For life' : row.endsOn === null ? <None /> : formatDay(row.endsOn),
  },
  {
    key: 'owed',
    header: 'Owes',
    align: 'end',
    cell: (row) =>
      row.owedMinor === 0 ? (
        <None words="Nothing" />
      ) : (
        <span className="flex flex-col items-end">
          {money(row.owedMinor, currency)}
          {row.overdueMinor > 0 && (
            <span className="text-sm text-danger">{`${money(row.overdueMinor, currency)} late`}</span>
          )}
        </span>
      ),
  },
];

export const applicationColumns = (timeZone: string): readonly Column<ApplicationSummary>[] => [
  {
    key: 'member',
    header: 'From',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={applicationPath(row.id)}>{nameOf(row.member.party)}</Link>
        {row.member.party.kind === 'organisation' && (
          <span className="block text-sm text-muted">organisation</span>
        )}
      </span>
    ),
  },
  {
    key: 'for',
    header: 'For',
    cell: (row) => (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
        {row.grade.name}
        {row.fromGrade !== null && (
          <span className="block text-sm text-muted">{`from ${row.fromGrade.name}`}</span>
        )}
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Where it stands',
    cell: (row) => {
      const { label, tone } = applicationWords[row.status];
      return <Tag tone={tone}>{label}</Tag>;
    },
  },
  { key: 'sent', header: 'Sent', cell: (row) => formatInstantDay(row.sentAt, timeZone) },
  {
    key: 'decided',
    header: 'Answered',
    cell: (row) =>
      row.decidedAt === null ? <None words="Not yet" /> : formatInstantDay(row.decidedAt, timeZone),
  },
];

/** What members were asked for. On one member's own page their name is left out. */
export const chargeColumns = (withMember: boolean): readonly Column<ChargeSummary>[] => [
  {
    key: 'for',
    header: 'For',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={chargePath(row.id)}>
          {chargeWords(row)}
          {/* Members share a kind of charge, so the link says whose this one is. */}
          {withMember && (
            <>
              {' '}
              <span className="sr-only">for {nameOf(row.member.party)}</span>
            </>
          )}
        </Link>
        <span className="block text-sm text-muted">{chargeKindWords[row.kind]}</span>
      </span>
    ),
  },
  ...(withMember
    ? [
        {
          key: 'member',
          header: 'Member',
          cell: (row: ChargeSummary) => <MemberLink member={row.member} />,
        },
      ]
    : []),
  {
    key: 'status',
    header: 'Where it stands',
    cell: (row) => {
      const { label, tone } = chargeStanding(row);
      return <Tag tone={tone}>{label}</Tag>;
    },
  },
  { key: 'due', header: 'Due', cell: (row) => formatDay(row.dueOn) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (row) => money(row.amountMinor, row.currency),
  },
  {
    key: 'owed',
    header: 'Still to pay',
    align: 'end',
    cell: (row) =>
      row.owedMinor === 0 ? <None words="Nothing" /> : money(row.owedMinor, row.currency),
  },
];

/** "18 of 40", or "18" with no limit. */
export const placesTaken = ({
  taken,
  capacity,
}: Readonly<{ taken: number; capacity: number | null }>): string =>
  capacity === null ? count(taken) : `${count(taken)} of ${count(capacity)}`;

export const eventColumns = (currency: string): readonly Column<MemberEventSummary>[] => [
  {
    key: 'event',
    header: 'Event',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={eventPath(row.id)}>{row.title}</Link>
        {row.place !== '' && <span className="block text-sm text-muted">{row.place}</span>}
      </span>
    ),
  },
  {
    key: 'when',
    header: 'When',
    cell: (row) => (
      <span className="block max-w-56 min-w-32 wrap-anywhere whitespace-normal">
        {formatWhen(row)}
      </span>
    ),
  },
  {
    key: 'booking',
    header: 'Booking',
    cell: (row) =>
      row.cancelled ? (
        <Tag tone="neutral">Cancelled</Tag>
      ) : row.toRecord > 0 ? (
        <Tag tone="warning">{`${count(row.toRecord)} to record`}</Tag>
      ) : row.capacity !== null && row.taken >= row.capacity ? (
        <Tag tone="info">Full</Tag>
      ) : row.open ? (
        <Tag tone="success">Open</Tag>
      ) : (
        <Tag tone="neutral">Closed</Tag>
      ),
  },
  { key: 'places', header: 'Places taken', align: 'end', cell: (row) => placesTaken(row) },
  {
    key: 'price',
    header: 'Price',
    align: 'end',
    cell: (row) => formatPrice(row.priceMinor, currency),
  },
];
