// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words and colours the pages use for what the code knows by kind. The
// organisation's own stage, reason and list names are shown as it wrote them.

import { formatNumber } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  OfferStatus,
  ReferenceState,
  SalaryPeriod,
  SheetStanding,
  StageKind,
  Step,
  VacancyStatus,
} from '../contracts/index.ts';

type Said = Readonly<{ label: string; tone: TagTone }>;

export const vacancyStatusWords: Readonly<Record<VacancyStatus, Said>> = {
  draft: { label: 'Draft', tone: 'neutral' },
  asked: { label: 'Waiting for approval', tone: 'info' },
  approved: { label: 'Ready to advertise', tone: 'warning' },
  open: { label: 'Taking applications', tone: 'success' },
  closed: { label: 'Closed to applications', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const stageTones: Readonly<Record<StageKind, TagTone>> = {
  sift: 'info',
  interview: 'info',
  offer: 'warning',
  hired: 'success',
  unsuccessful: 'neutral',
  withdrawn: 'neutral',
};

export const stageKindWords: Readonly<Record<StageKind, string>> = {
  sift: 'Shortlisting',
  interview: 'Interview',
  offer: 'Offer',
  hired: 'Hired',
  unsuccessful: 'Not taken further',
  withdrawn: 'Withdrew',
};

export const stepWords: Readonly<Record<Step, string>> = {
  sift: 'Shortlisting',
  interview: 'Interviews',
};

export const standingWords: Readonly<Record<SheetStanding, Said>> = {
  to_do: { label: 'To score', tone: 'warning' },
  started: { label: 'Started', tone: 'info' },
  enough: { label: 'Has enough scores', tone: 'neutral' },
  sent: { label: 'Sent', tone: 'success' },
};

export const offerWords: Readonly<Record<OfferStatus, Said>> = {
  made: { label: 'Waiting for an answer', tone: 'info' },
  accepted: { label: 'Accepted', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

export const referenceWords: Readonly<Record<ReferenceState, Said>> = {
  asked: { label: 'Waiting for them', tone: 'info' },
  expired: { label: 'Link has run out', tone: 'warning' },
  given: { label: 'Given', tone: 'success' },
  declined: { label: 'Cannot give one', tone: 'neutral' },
};

export const periodWords: Readonly<Record<SalaryPeriod, string>> = {
  year: 'A year',
  month: 'A month',
  day: 'A day',
  hour: 'An hour',
};

/** "3.5 out of 4". */
export const outOf = (average: number, top: number): string =>
  `${formatNumber(average, { maximumFractionDigits: 1 })} out of ${String(top)}`;

/** What someone is called where their name is hidden, gone or not on record. */
export const candidateName = ({
  name,
  number,
}: Readonly<{ name: string | null; number: number }>): string =>
  name ?? `Candidate ${String(number)}`;
