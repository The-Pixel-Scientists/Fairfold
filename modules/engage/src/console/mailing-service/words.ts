// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words for the link to the mailing service: how it stands, what stopped
// it and what became of each person. A code the page does not know is still
// said in words.

import type { TagTone } from '@pixel-scientists/ui';

import { mailingServices } from '../../contracts/index.ts';
import type {
  MailingServiceKey,
  ServiceLinkStatus,
  ServiceOverview,
  ServicePerson,
  ServicePersonState,
  ServiceProblem,
  ServiceShare,
} from '../../contracts/index.ts';

/** The service as a sentence names it. */
export const serviceName = (service: MailingServiceKey): string =>
  service === 'practice' ? 'the practice service' : mailingServices[service].label;

export const linkStatusWords: Readonly<
  Record<ServiceLinkStatus, { label: string; tone: TagTone }>
> = {
  new: { label: 'Reading the account', tone: 'info' },
  working: { label: 'Working', tone: 'success' },
  stopped: { label: 'Stopped', tone: 'danger' },
  ending: { label: 'Ending', tone: 'info' },
  ended: { label: 'Ended', tone: 'neutral' },
};

/** What stopped the link, and what to do about it. */
export const problemWords: Readonly<Record<ServiceProblem, (service: string) => string>> = {
  key_refused: (service) =>
    `${service} did not accept the key. It may have been deleted there. Make a new one in the same account and enter it here.`,
  not_allowed: (service) =>
    `${service} says this account may not do that. Sign in there and look for a message about the account or its plan, then update now.`,
  audience_gone: (service) =>
    `The audience is no longer in ${service}. End this link, then link again and choose another.`,
  no_key: () =>
    'This server can no longer open the key. Ask whoever runs it whether its connection secret changed, then enter the key again.',
  not_reached: (service) =>
    `Fairfold could not reach ${service} with this key. Check that you copied all of it: the last few characters say where your account is. Then enter it again.`,
  not_finished: (service) => `${service} did not answer in time.`,
};

export const personStateWords: Readonly<
  Record<ServicePersonState, { label: string; tone: TagTone }>
> = {
  waiting: { label: 'Waiting to go', tone: 'info' },
  sent: { label: 'Subscribed there', tone: 'success' },
  left: { label: 'Unsubscribed there', tone: 'neutral' },
  bounced: { label: 'Email bounced', tone: 'warning' },
  stopped: { label: 'Unsubscribed by Fairfold', tone: 'neutral' },
  away: { label: 'Taken out there', tone: 'warning' },
  refused: { label: 'Not accepted', tone: 'warning' },
  replaced: { label: 'Old address', tone: 'neutral' },
  erased: { label: 'Deleted there', tone: 'neutral' },
};

const codes: Readonly<Record<string, string>> = {
  agreed_since:
    'They have agreed here again since. Only they can sign up there again, on a sign-up form of yours.',
  left_before: 'They had already unsubscribed or bounced there, so they were not signed up again.',
  archived:
    'Somebody archived them there, and they may have unsubscribed first. No mailing from Fairfold on this subject goes to them either, until they agree again or you unarchive them there.',
  archived_here:
    'Fairfold archived this address when their record changed, and it is theirs again. Unarchive them there to carry on.',
  may_have_left:
    'They were archived or deleted there before, and may have unsubscribed first, so Fairfold does not sign them up. They go once they agree again.',
  gone: 'Somebody deleted them there, and they may have unsubscribed first. No mailing from Fairfold on this subject goes to them either, until they agree again.',
  deleted_before: 'They were deleted for good there before, so only they can sign up again.',
  unconfirmed: 'They were asked there to confirm their address, and have not yet.',
  not_subscribed:
    'They are in the audience already without being subscribed, as a shop customer can be. Fairfold never changes that, so they have to sign up there.',
  not_taken: 'The service would not take this address. Check it on their record.',
  not_deleted: 'They were erased here, but are not yet deleted there.',
  not_stopped: 'They should not be subscribed there any more, but could not be unsubscribed.',
};

const states: Readonly<Record<ServicePersonState, string>> = {
  waiting: 'They go within the hour.',
  sent: '',
  left: 'Their consent here has ended too.',
  bounced: 'The service could not deliver to this address, and stopped trying.',
  stopped: 'Their consent here ended, so they were unsubscribed there.',
  away: 'They were taken out there, so Fairfold leaves them out.',
  refused: 'The service would not take them.',
  replaced: 'Their address changed here, so the old one was archived there.',
  erased: 'They were erased here, so they were deleted there.',
};

/** The word for where somebody stands. One the service should no longer have is not called deleted. */
export const personStanding = ({
  state,
  code,
}: Pick<ServicePerson, 'state' | 'code'>): { label: string; tone: TagTone } =>
  code === 'not_deleted'
    ? { label: 'Not deleted there', tone: 'danger' }
    : code === 'not_stopped'
      ? { label: 'Still subscribed there', tone: 'danger' }
      : personStateWords[state];

/** Who still has to be deleted or unsubscribed there, or nothing where nobody has. */
export const owedWords = (
  { toDelete, toStop }: ServiceOverview['owed'],
  people: (count: number) => string,
): string =>
  [
    ...(toDelete > 0 ? [`${people(toDelete)} erased here`] : []),
    ...(toStop > 0 ? [`${people(toStop)} who should be unsubscribed`] : []),
  ].join(' and ');

/** Why somebody is where they are, in a sentence, or nothing where the state says it all. */
export const personReason = ({ state, code }: Pick<ServicePerson, 'state' | 'code'>): string =>
  (code === null ? undefined : codes[code]) ?? states[state];

export const shareName = ({ audience, name }: Pick<ServiceShare, 'audience' | 'name'>): string =>
  audience.kind === 'everyone'
    ? 'Everyone who agreed'
    : name === null
      ? `A ${audience.kind} that is no longer available`
      : `${name} (${audience.kind})`;

export const shareProblemWords: Readonly<Record<NonNullable<ServiceShare['problem']>, string>> = {
  gone: 'No longer available, so nobody new goes and nobody is changed.',
  too_many: 'More than 50,000 people, so nobody new goes and nobody is changed.',
};
