// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words and colours the pages use for what the code knows by kind. The
// organisation's own grades, reasons and lists are shown as it wrote them.

import type { WordingKey } from '@pixel-scientists/domain/platform';
import { eventKinds } from '@pixel-scientists/engage/contracts';
import type { AttendanceStatus } from '@pixel-scientists/engage/contracts';
import { useWording } from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { formatDay } from '../contracts/index.ts';
import type {
  ApplicationStatus,
  ChargeKind,
  ChargeStatus,
  ChargeSummary,
  Member,
  Party,
  ReviewStatus,
  Standing,
} from '../contracts/index.ts';

type Said = Readonly<{ label: string; tone: TagTone }>;

export const standingWords: Readonly<Record<Standing, Said>> = {
  applying: { label: 'Applying', tone: 'info' },
  unpaid: { label: 'Waiting for first payment', tone: 'warning' },
  current: { label: 'Up to date', tone: 'success' },
  late: { label: 'Late to renew', tone: 'warning' },
  over: { label: 'Time to renew has run out', tone: 'danger' },
  lapsed: { label: 'Lapsed', tone: 'neutral' },
  left: { label: 'Left', tone: 'neutral' },
  refused: { label: 'Not accepted', tone: 'neutral' },
};

export const applicationWords: Readonly<Record<ApplicationStatus, Said>> = {
  waiting: { label: 'Waiting for an answer', tone: 'warning' },
  asked: { label: 'With a colleague to approve', tone: 'info' },
  accepted: { label: 'Accepted', tone: 'success' },
  refused: { label: 'Not accepted', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

export const chargeKindWords: Readonly<Record<ChargeKind, string>> = {
  subscription: 'Subscription',
  joining: 'Joining fee',
  event: 'Event',
  other: 'Something else',
};

/** What a charge was for. Erasing a member takes its words, so then its kind is all that is left. */
export const chargeWords = ({ words, kind }: Pick<ChargeSummary, 'words' | 'kind'>): string =>
  words || chargeKindWords[kind];

/** What stands in for a goal or an activity whose words were erased with the member. */
export const NO_WORDS = 'No longer on record';

export const chargeStatusWords: Readonly<Record<ChargeStatus, Said>> = {
  open: { label: 'To pay', tone: 'info' },
  paid: { label: 'Paid', tone: 'success' },
  written_off: { label: 'Written off', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const reviewWords: Readonly<Record<ReviewStatus, Said>> = {
  asked: { label: 'Asked for', tone: 'neutral' },
  sent: { label: 'To check', tone: 'warning' },
  returned: { label: 'Sent back', tone: 'info' },
  met: { label: 'Met', tone: 'success' },
  not_met: { label: 'Not met', tone: 'danger' },
  excused: { label: 'Excused', tone: 'neutral' },
};

/** How far a member's term goes: "Up to 3 March 2027". */
export const termWords = ({ endsOn, forLife }: Pick<Member, 'endsOn' | 'forLife'>): string =>
  forLife ? 'For life' : endsOn === null ? 'No term yet' : `Up to ${formatDay(endsOn)}`;

/** What a message to a member was about. The email itself says only that there is news. */
export const noticeWords: Readonly<Record<string, string>> = {
  application: 'An answer to their application',
  renewal: 'Time to renew',
  reminder: 'A reminder to renew',
  charge: 'Something to pay',
  ended: 'Their membership ending',
  event: 'A change to a place at an event',
  development: 'A review of their development record',
};

export const noticeStatusWords = {
  pending: { label: 'Being sent', tone: 'info' },
  sent: { label: 'Sent', tone: 'success' },
  skipped: { label: 'Nobody to send it to', tone: 'warning' },
  failed: { label: 'Could not be sent', tone: 'danger' },
} as const satisfies Readonly<Record<Member['emails'][number]['status'], Said>>;

/** What an amount is shown as: `open` and late reads as late. */
export const chargeStanding = ({
  status,
  overdue,
}: Readonly<{ status: ChargeStatus; overdue: boolean }>): Said =>
  overdue ? { label: 'Late', tone: 'danger' } : chargeStatusWords[status];

/** What a member is called where their name is gone or not on record. */
export const nameOf = ({ name, kind }: Pick<Party, 'name' | 'kind'>): string =>
  name ??
  (kind === 'person' ? 'A person no longer on record' : 'An organisation no longer on record');

/** What the organisation calls a kind of event; one Fairfold does not ship shows as it is stored. */
export function useEventKindWord(): (kind: string) => string {
  const word = useWording();
  return useCallback(
    (kind: string) =>
      (eventKinds as readonly string[]).includes(kind)
        ? word(`event_kind.${kind}` as WordingKey)
        : kind,
    [word],
  );
}

/** What the organisation calls coming, speaking and not coming. */
export function useAttendanceWord(): (status: AttendanceStatus) => string {
  const word = useWording();
  return useCallback(
    (status: AttendanceStatus) => word(`attendance.${status}` as WordingKey),
    [word],
  );
}
