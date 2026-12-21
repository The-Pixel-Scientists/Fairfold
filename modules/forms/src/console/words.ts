// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Values of the contracts in the words staff read (docs/CONTENT-STYLE.md).

import type { WordingKey } from '@pixel-scientists/domain/platform';

import type { FormKind, Respondents, ResponseRoute, SpamReason } from '../contracts/index.ts';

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
