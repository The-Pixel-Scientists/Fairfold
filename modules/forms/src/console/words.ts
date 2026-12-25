// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Values of the contracts in the words staff read (docs/CONTENT-STYLE.md).

import type { WordingKey } from '@pixel-scientists/domain/platform';

import type {
  FollowUpState,
  Form,
  FormKind,
  PlaceState,
  Respondents,
  ResponseRoute,
  SpamReason,
  WatchChoice,
} from '../contracts/index.ts';

export const statusWords = { draft: 'Draft', published: 'Published' } as const;

export const respondentWords: Record<Respondents, string> = {
  signed_in: 'People who sign in',
  anonymous: 'Anyone, without signing in',
  both: 'Anyone, signed in or not',
};

export const routeWords: Record<ResponseRoute, string> = {
  signed_in: 'Signed in',
  anonymous: 'Anonymous',
};

export const spamWords: Record<SpamReason, string> = {
  automated: 'Sent by a script or bot',
  abusive: 'Abusive',
  unrelated: 'Not about this form',
  duplicate: 'A duplicate',
  test: 'A test',
};

export const placeWords: Record<PlaceState, string> = {
  held: 'Has a place',
  waiting: 'On the waiting list',
  given_up: 'Gave up their place',
};

export const placeTones = { held: 'success', waiting: 'warning', given_up: 'neutral' } as const;

/** A number of months in words: `1 month`, `12 months`. */
export const monthsWords = (months: number): string =>
  months === 1 ? '1 month' : `${String(months)} months`;

/** The wording key for each kind of form: the funder's own word, or the shipped one, through useWording(). */
export const kindKeys = {
  feedback: 'form_kind.feedback',
  survey: 'form_kind.survey',
  registration: 'form_kind.registration',
  enquiry: 'form_kind.enquiry',
  interest: 'form_kind.interest',
  other: 'form_kind.other',
} as const satisfies Record<FormKind, WordingKey>;

/** The wording key for how far staff have got with a response. */
export const followUpKeys = {
  new: 'form_follow_up.new',
  in_hand: 'form_follow_up.in_hand',
  done: 'form_follow_up.done',
} as const satisfies Record<FollowUpState, WordingKey>;

export const followUpTones = { new: 'warning', in_hand: 'info', done: 'success' } as const;

export const watchWords: Record<WatchChoice, string> = {
  off: 'Do not email me',
  soon: 'As they arrive',
  daily: 'Once a day, at 8am',
};

/** A member who has left, or whose name the funder does not hold. */
export const nameOf = (name: string | null): string => name ?? 'Someone who has left';

export type Standing = 'archived' | 'draft' | 'opens_later' | 'open' | 'full' | 'closed';

/** Whether people can answer a form now, and if not, why. */
export function standingOf(
  form: Pick<Form, 'archivedAt' | 'latestVersion' | 'opensAt' | 'closesAt' | 'responseLimit'>,
  placesTaken: number,
  now: number = Date.now(),
): Standing {
  if (form.archivedAt !== null) return 'archived';
  if (form.latestVersion === null) return 'draft';
  if (form.closesAt !== null && Date.parse(form.closesAt) <= now) return 'closed';
  if (form.opensAt !== null && Date.parse(form.opensAt) > now) return 'opens_later';
  return form.responseLimit !== null && placesTaken >= form.responseLimit ? 'full' : 'open';
}

export const standingWords: Record<Standing, string> = {
  archived: 'Archived',
  draft: 'Draft',
  opens_later: 'Opens later',
  open: 'Open',
  full: 'Full',
  closed: 'Closed',
};

export const standingTones = {
  archived: 'neutral',
  draft: 'neutral',
  opens_later: 'info',
  open: 'success',
  full: 'warning',
  closed: 'neutral',
} as const satisfies Record<Standing, string>;
