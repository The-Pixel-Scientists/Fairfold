// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The builder's words for question types and for who sees an answer, as
// docs/CONTENT-STYLE.md writes them.

import { classifications } from '@pixel-scientists/domain/forms';
import type { Classification, FormField, Question } from '@pixel-scientists/domain/forms';

import type { ColumnType, QuestionKind } from './draft.ts';

/** The types a manager can choose, with what the people answering do for each. */
export const questionTypes = [
  { value: 'short_text', label: 'Short text', note: 'People type a short answer on one line.' },
  { value: 'long_text', label: 'Long text', note: 'People type as much as the limits allow.' },
  { value: 'number', label: 'Number', note: 'People enter a number.' },
  {
    value: 'currency',
    label: 'Amount of money',
    note: 'People enter an amount in the currency you choose.',
  },
  { value: 'date', label: 'Date', note: 'People enter a day, month and year.' },
  {
    value: 'email',
    label: 'Email address',
    note: 'People enter an email address, which is checked for its format.',
  },
  {
    value: 'phone',
    label: 'Phone number',
    note: 'People enter a phone number, which is checked for its format.',
  },
  {
    value: 'url',
    label: 'Web address',
    note: 'People enter a web address that starts with https://.',
  },
  { value: 'single_choice', label: 'Choose one', note: 'People choose one of the choices.' },
  {
    value: 'dropdown',
    label: 'Choose one from a list',
    note: 'People choose one of the choices from a list.',
  },
  {
    value: 'scale',
    label: 'Agree to disagree',
    note: 'People choose one step on a scale, such as from Strongly agree to Strongly disagree. You can change the words. Keep the choices in order.',
  },
  {
    value: 'multiple_choice',
    label: 'Choose several',
    note: 'People tick every choice that applies.',
  },
  {
    value: 'yes_no',
    label: 'Yes or no',
    note: 'People choose Yes or No. Later questions can depend on the answer.',
  },
  {
    value: 'uk_address',
    label: 'UK address',
    note: 'People enter an address in separate boxes, with a postcode that is checked.',
  },
  {
    value: 'address',
    label: 'Address in any country',
    note: 'People enter an address in separate boxes and choose its country. A UK postcode is checked; elsewhere the postcode may be left empty.',
  },
  {
    value: 'table',
    label: 'Table',
    note: 'People add rows of answers, such as the costs in a budget. You choose the columns.',
  },
  {
    value: 'file',
    label: 'File upload',
    note: 'People attach files, such as their latest accounts. You choose the types and sizes.',
  },
] as const satisfies readonly { value: QuestionKind; label: string; note: string }[];

/** What the outline calls a question's kind, as kindOf() gives it. */
export function typeLabel(type: FormField['type'] | QuestionKind): string {
  return questionTypes.find((item) => item.value === type)?.label ?? 'Text to read';
}

/** The types a table's column can be, in the words of the questions of the same type. */
export const columnTypes = [
  { value: 'short_text', label: 'Short text' },
  { value: 'number', label: 'Number' },
  { value: 'currency', label: 'Amount of money' },
  { value: 'dropdown', label: 'Choose one from a list' },
] as const satisfies readonly { value: ColumnType; label: string }[];

/** A megabyte, as the form's own messages count it. */
export const MB = 1024 * 1024;

/** A size limit in words, rounded down to a tenth of a megabyte, as the form's own messages say it. */
export function sizeInWords(bytes: number): string {
  return bytes >= MB
    ? `${String(Math.floor((bytes * 10) / MB) / 10)} MB`
    : `${String(Math.floor(bytes / 1024))} KB`;
}

interface Viewing {
  value: string;
  label: string;
  audiences: Question['audiences'];
  hint: string;
}

const everyone: Viewing = {
  value: 'everyone',
  label: 'Staff and reviewers',
  audiences: ['applicant', 'staff', 'reviewer'],
  hint: 'Everyone who works on the application sees the answer.',
};

/** Who sees an answer once the application is in. The applicant always sees their own. */
export const viewings: readonly Viewing[] = [
  everyone,
  {
    value: 'staff',
    label: 'Staff only, not reviewers',
    audiences: ['applicant', 'staff'],
    hint: 'Reviewers never see the answer. Use this for contact details.',
  },
  {
    value: 'reviewers',
    label: 'Reviewers only, not staff',
    audiences: ['applicant', 'reviewer'],
    hint: 'Staff do not see the answer on the application.',
  },
  {
    value: 'applicant',
    label: 'The applicant only',
    audiences: ['applicant'],
    hint: 'Neither staff nor reviewers see the answer.',
  },
  {
    value: 'totals',
    label: 'Only in totals',
    audiences: 'aggregate_only',
    hint: 'Staff and reviewers never see the answer. It counts only in reports, such as equality monitoring.',
  },
];

/**
 * Who sees an answer on a stand-alone form, which has no reviewers and no
 * application: the staff who read its responses, or nobody but the totals.
 */
export const formViewings: readonly Viewing[] = [
  {
    ...everyone,
    label: 'Staff who read the responses',
    hint: 'Staff who may read the form’s responses see the answer.',
  },
  {
    ...(viewings.find(({ value }) => value === 'totals') as Viewing),
    hint: 'Staff never see the answer. It counts only in the totals on the responses page.',
  },
];

/** The choice that matches a question's audiences, whatever order they are in. */
export function viewingOf(audiences: Question['audiences']): Viewing {
  const same = (other: Question['audiences']) =>
    typeof audiences === 'string' || typeof other === 'string'
      ? audiences === other
      : audiences.length === other.length && audiences.every((who) => other.includes(who));
  return viewings.find((viewing) => same(viewing.audiences)) ?? everyone;
}

const sensitivityWords: Record<Classification, { label: string; hint: string }> = {
  public: { label: 'Public', hint: 'Public: fine for anyone to see, such as a project title.' },
  internal: {
    label: 'Internal',
    hint: 'Internal: for the foundation and its reviewers, and not about a person.',
  },
  personal: { label: 'Personal', hint: 'Personal: about a named person.' },
  special_category: {
    label: 'Special category',
    hint: 'Special category: sensitive details, such as health or ethnicity. Staff and reviewers see these only in totals.',
  },
};

/** How sensitive an answer is, least first, in the engine's order. */
export const sensitivities = classifications.map((value) => ({
  value,
  ...sensitivityWords[value],
}));
