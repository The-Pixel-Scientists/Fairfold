// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words and colours the pages use for what the code knows by kind. The
// organisation's own stage, check and list names are shown as it wrote them.

import { currencySchema, formatMoney } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  BookingStatus,
  ClaimStatus,
  EvidenceEntry,
  EvidenceStatus,
  HoursStatus,
  RequirementKind,
  RoleStatus,
  StageKind,
  VolunteerState,
} from '../contracts/index.ts';

type Said = Readonly<{ label: string; tone: TagTone }>;

export const roleStatusWords: Readonly<Record<RoleStatus, Said>> = {
  draft: { label: 'Draft', tone: 'neutral' },
  open: { label: 'Open', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
};

export const stageTones: Readonly<Record<StageKind, TagTone>> = {
  applying: 'info',
  active: 'success',
  paused: 'warning',
  ended: 'neutral',
};

export const stageKindWords: Readonly<Record<StageKind, string>> = {
  applying: 'Applying',
  active: 'Active',
  paused: 'Paused',
  ended: 'Ended',
};

export const volunteerStateWords: Readonly<Record<VolunteerState, string>> = {
  active: 'Active in a role',
  applying: 'Applying',
  paused: 'Taking a break',
  none: 'In no role now',
  left: 'Left',
};

export const requirementKindWords: Readonly<Record<RequirementKind, string>> = {
  check: 'Check',
  training: 'Training',
  reference: 'Reference',
  agreement: 'Agreement',
};

export const evidenceStateWords: Readonly<Record<EvidenceEntry['state'], Said>> = {
  missing: { label: 'Not asked for yet', tone: 'danger' },
  lapsed: { label: 'Lapsed', tone: 'danger' },
  soon: { label: 'Lapses soon', tone: 'warning' },
  asked: { label: 'Asked for', tone: 'info' },
  good: { label: 'Seen', tone: 'success' },
  not_accepted: { label: 'Not accepted', tone: 'neutral' },
};

export const evidenceStatusWords: Readonly<Record<EvidenceStatus, string>> = {
  asked: 'Asked for, not seen yet',
  seen: 'Seen and accepted',
  not_accepted: 'Seen and not accepted',
};

export const bookingWords: Readonly<Record<BookingStatus, Said>> = {
  booked: { label: 'Has a place', tone: 'info' },
  attended: { label: 'Came', tone: 'success' },
  missed: { label: 'Did not come', tone: 'warning' },
  cancelled: { label: 'Gave it up', tone: 'neutral' },
};

export const hoursWords: Readonly<Record<HoursStatus, Said>> = {
  logged: { label: 'Waiting to be confirmed', tone: 'info' },
  confirmed: { label: 'Confirmed', tone: 'success' },
  returned: { label: 'Sent back', tone: 'warning' },
};

export const claimWords: Readonly<Record<ClaimStatus, Said>> = {
  claimed: { label: 'To check', tone: 'info' },
  returned: { label: 'Sent back', tone: 'warning' },
  asked: { label: 'Waiting for approval', tone: 'info' },
  approved: { label: 'To pay', tone: 'warning' },
  refused: { label: 'Refused', tone: 'danger' },
  paid: { label: 'Paid', tone: 'success' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

export const count = (n: number): string => n.toLocaleString('en-GB');

/** "1 person", "24 people". */
export const counted = (n: number, one: string, other: string): string =>
  `${count(n)} ${n === 1 ? one : other}`;

export function money(amountMinor: number, currency: string): string {
  const known = currencySchema.safeParse(currency);
  return known.success ? formatMoney({ amountMinor, currency: known.data }) : count(amountMinor);
}

const month = (value: string, how: 'short' | 'long') =>
  new Date(`${value}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    month: how,
    ...(how === 'long' ? { year: 'numeric' } : {}),
  });

/** "Mar". */
export const shortMonth = (value: string): string => month(value, 'short');
/** "March 2027". */
export const longMonth = (value: string): string => month(value, 'long');
