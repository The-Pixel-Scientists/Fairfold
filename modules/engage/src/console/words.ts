// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words the engage pages use for a mailing's state, its audience and
// what became of a delivery. A code the page does not know is still said in
// words, never shown raw.

import type { TagTone } from '@pixel-scientists/ui';

import type {
  Audience,
  AudienceOptions,
  ConsentEnding,
  ConsentWay,
  DeliveryState,
  Mailing,
  MailingState,
  StoryEnding,
  StoryState,
  UsageRight,
} from '../contracts/index.ts';

export const stateWords: Readonly<Record<MailingState, { label: string; tone: TagTone }>> = {
  draft: { label: 'Draft', tone: 'neutral' },
  queued: { label: 'Waiting to send', tone: 'info' },
  sending: { label: 'Sending', tone: 'info' },
  sent: { label: 'Sent', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'warning' },
};

/** What people agreed to hear about, in the funder's words; the key for one it no longer has. */
export const purposeLabel = (
  purpose: Mailing['purpose'],
  options: Pick<AudienceOptions, 'purposes'>,
): string | null =>
  purpose === null ? null : (options.purposes.find(({ key }) => key === purpose)?.label ?? purpose);

export const EVERYONE = 'Everyone who agreed';

/** Who a mailing goes to, by the name of its list or segment. Null when none is chosen yet. */
export function audienceLabel(audience: Audience | null, options: AudienceOptions): string | null {
  if (audience === null) return null;
  if (audience.kind === 'everyone') return EVERYONE;
  const named = (audience.kind === 'list' ? options.lists : options.segments).find(
    ({ id }) => id === audience.id,
  );
  if (named === undefined) {
    return audience.kind === 'list'
      ? 'A list that is no longer available'
      : 'A segment that is no longer available';
  }
  return `${named.name} (${audience.kind})`;
}

const reasons: Readonly<Record<string, string>> = {
  no_consent: 'Have not agreed to hear about this',
  consent_withdrawn: 'Agreed before, then changed their mind',
  suppressed: 'Asked not to be contacted',
  person_erased: 'Their personal data has been erased',
  no_contact_point: 'No email address on their record',
  cancelled: 'The mailing was cancelled before it reached them',
  not_set_up: 'This server is not set up to send marketing email',
};

/** Why people were left out or a send failed, for a row of counts. */
export function reasonWords(state: DeliveryState, code: string | null): string {
  if (state === 'sent') return 'Sent';
  if (state === 'pending') return 'Waiting to send';
  const known = code === null ? undefined : reasons[code];
  if (known !== undefined) return known;
  return state === 'failed' ? 'The email could not be sent' : 'Left out by the contact check';
}

/** `2026-04` as "Apr" under a column, or "April 2026" in full. */
const monthFormat = (month: 'short' | 'long', year?: 'numeric') => {
  const format = new Intl.DateTimeFormat('en-GB', {
    month,
    ...(year === undefined ? {} : { year }),
    timeZone: 'UTC',
  });
  return (value: string) => format.format(new Date(`${value}-01T00:00:00Z`));
};

export const shortMonth = monthFormat('short');
export const monthName = monthFormat('long', 'numeric');

export const people = (count: number) =>
  `${count.toLocaleString('en-GB')} ${count === 1 ? 'person' : 'people'}`;

const moment = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

/** "4 March 2024 at 9am" in the browser's time zone, which is the member's own. */
export function formatMoment(iso: string): string {
  const parts = Object.fromEntries(
    moment.formatToParts(new Date(iso)).map(({ type, value }) => [type, value]),
  );
  const minutes = parts['minute'] === '00' ? '' : `:${parts['minute'] ?? ''}`;
  const period = (parts['dayPeriod'] ?? '').toLowerCase();
  return `${parts['day'] ?? ''} ${parts['month'] ?? ''} ${parts['year'] ?? ''} at ${parts['hour'] ?? ''}${minutes}${period}`;
}

export const storyStateWords: Readonly<Record<StoryState, { label: string; tone: TagTone }>> = {
  draft: { label: 'Draft', tone: 'neutral' },
  published: { label: 'Published', tone: 'success' },
  withdrawn: { label: 'Taken down', tone: 'warning' },
};

export const usageRightLabels: Readonly<Record<UsageRight, string>> = {
  own: 'We took it, or it was made for us',
  permission: 'Whoever owns it said we may use it',
  licence: 'It has a licence that lets anyone use it',
};

export const consentWayLabels: Readonly<Record<ConsentWay, string>> = {
  in_writing: 'In writing',
  by_email: 'By email',
  online_form: 'On an online form',
  verbally: 'Spoken, and noted at the time',
};

export const consentEndingLabels: Readonly<Record<ConsentEnding, string>> = {
  person_asked: 'They asked to withdraw it',
  no_longer_accurate: 'The story no longer describes them accurately',
  recorded_in_error: 'It was recorded in error',
};

export const storyEndingLabels: Readonly<Record<StoryEnding, string>> = {
  consent_withdrawn: 'Someone in it withdrew their consent',
  person_gone: 'Someone in it is no longer on record',
  staff_decision: 'Taken down by a member of staff',
};

const days = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-04-01` as "1 April 2026". Anything else comes back as it was. */
export function formatDay(date: string): string {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  return parsed === null || Number.isNaN(parsed.getTime()) ? date : days.format(parsed);
}
