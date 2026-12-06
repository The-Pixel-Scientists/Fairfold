// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words the engage pages use for a mailing's state, its audience and
// what became of a delivery. A code the page does not know is still said in
// words, never shown raw.

import { consentPurposeLabels } from '@pixel-scientists/party/contracts';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  Audience,
  AudienceOptions,
  DeliveryState,
  Mailing,
  MailingState,
} from '../contracts/index.ts';

export const stateWords: Readonly<Record<MailingState, { label: string; tone: TagTone }>> = {
  draft: { label: 'Draft', tone: 'neutral' },
  queued: { label: 'Waiting to send', tone: 'info' },
  sending: { label: 'Sending', tone: 'info' },
  sent: { label: 'Sent', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'warning' },
};

/** What people agreed to hear about, in the words they were asked in. */
export const purposeLabel = (purpose: Mailing['purpose']): string | null =>
  purpose === null ? null : consentPurposeLabels[purpose];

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
