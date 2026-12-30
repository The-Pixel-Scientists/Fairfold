// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Columns more than one page shows, so a person, a check or a shift reads
// the same on the landing page, its own list and a role's page.

import { Link, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { None, count } from '@pixel-scientists/ui/tool';

import { formatDay, formatInstantDay, formatShift } from '../contracts/index.ts';
import type { ApplicationSummary, EvidenceEntry, ShiftSummary } from '../contracts/index.ts';
import { rolePath, shiftPath } from './paths.ts';
import { VolunteerLink } from './PersonName.tsx';
import { evidenceStateWords, stageTones } from './words.ts';

export const applicationColumns = (timeZone: string): readonly Column<ApplicationSummary>[] => [
  {
    key: 'person',
    header: 'Person',
    rowHeader: true,
    cell: (row) => <VolunteerLink volunteerId={row.volunteerId} person={row.person} />,
  },
  {
    key: 'role',
    header: 'Role',
    cell: (row) => (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={rolePath(row.role.id)}>{row.role.title}</Link>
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
    header: 'At this stage since',
    cell: (row) => formatInstantDay(row.stageSince, timeZone),
  },
  {
    key: 'applied',
    header: 'Applied',
    cell: (row) => formatInstantDay(row.appliedAt, timeZone),
  },
  {
    key: 'missing',
    header: 'Still to see',
    align: 'end',
    cell: (row) => (row.missing === 0 ? <None words="Nothing" /> : count(row.missing)),
  },
];

export const evidenceColumns: readonly Column<EvidenceEntry>[] = [
  {
    key: 'person',
    header: 'Person',
    rowHeader: true,
    cell: (row) => <VolunteerLink volunteerId={row.volunteerId} person={row.person} />,
  },
  {
    key: 'requirement',
    header: 'What is asked for',
    cell: (row) => (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
        {row.requirement.name}
        {row.level !== '' && <span className="block text-sm text-muted">{row.level}</span>}
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Where it stands',
    cell: (row) => {
      const { label, tone } = evidenceStateWords[row.state];
      return <Tag tone={tone}>{label}</Tag>;
    },
  },
  {
    key: 'seen',
    header: 'Seen on',
    cell: (row) => (row.seenOn === null ? <None words="Not seen" /> : formatDay(row.seenOn)),
  },
  {
    key: 'expires',
    header: 'Lapses on',
    cell: (row) =>
      row.expiresOn === null ? <None words="Does not lapse" /> : formatDay(row.expiresOn),
  },
];

/** "3 of 5 taken", with how many are left to fill said in words. */
export function PlacesTaken({ shift }: { shift: Pick<ShiftSummary, 'places' | 'taken'> }) {
  const left = Math.max(shift.places - shift.taken, 0);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="tabular-nums">{`${count(shift.taken)} of ${count(shift.places)}`}</span>
      {left > 0 && <Tag tone="warning">{`${count(left)} to fill`}</Tag>}
    </span>
  );
}

export const shiftColumns = (timeZone: string): readonly Column<ShiftSummary>[] => [
  {
    key: 'when',
    header: 'When',
    rowHeader: true,
    cell: (row) => <Link to={shiftPath(row.id)}>{formatShift(row, timeZone)}</Link>,
  },
  {
    key: 'role',
    header: 'Role',
    cell: (row) => (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
        {row.role.title}
      </span>
    ),
  },
  {
    key: 'place',
    header: 'Where',
    cell: (row) =>
      row.place === '' ? (
        <None words="Not said" />
      ) : (
        <span className="block max-w-56 min-w-32 wrap-anywhere whitespace-normal">{row.place}</span>
      ),
  },
  {
    key: 'places',
    header: 'Places taken',
    cell: (row) =>
      row.status === 'cancelled' ? (
        <Tag tone="neutral">Cancelled</Tag>
      ) : (
        <PlacesTaken shift={row} />
      ),
  },
];
