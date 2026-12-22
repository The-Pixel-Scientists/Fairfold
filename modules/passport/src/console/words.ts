// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates, amounts and choices in the words the screens use.

import { countryName, formatMoney, isCurrency } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  AccountsCheck,
  DocumentState,
  ProfileSection,
  RequestStatus,
  ShareStatus,
  Todo,
} from '../contracts/index.ts';
import {
  DOCUMENTS_PATH,
  documentPath,
  EDIT_PROFILE_PATH,
  PROFILE_PATH,
  sharePath,
} from './paths.ts';

type Status = { readonly label: string; readonly tone: TagTone };

const days = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-04-01`, or a time on that day, as "1 April 2026". */
export const formatDay = (date: string): string =>
  days.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));

export const money = (amountMinor: number, currency: string): string =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

export const count = (number: number, one: string, other = `${one}s`): string =>
  `${number.toLocaleString('en-GB')} ${number === 1 ? one : other}`;

export const sectionWords = {
  details: 'What the organisation is and does',
  contact: 'Contact details and address',
  people: 'Trustees and people',
  figures: 'Income, spending and staff',
  bank: 'Bank account evidence',
  extra_details: 'Its own extra details',
} as const satisfies Record<ProfileSection, string>;

export const accountsWords = {
  audited: 'Audited',
  examined: 'Independently examined',
  not_checked: 'Not checked by anyone outside',
} as const satisfies Record<AccountsCheck, string>;

export const documentStateWords = {
  current: { label: 'In date', tone: 'success' },
  running_out: { label: 'Runs out soon', tone: 'warning' },
  run_out: { label: 'Run out', tone: 'danger' },
} as const satisfies Record<DocumentState, Status>;

/** On the organisation's side. */
export const shareStatusWords = {
  waiting: { label: 'Waiting for you', tone: 'warning' },
  approved: { label: 'Shared', tone: 'success' },
  refused: { label: 'Refused', tone: 'neutral' },
  closed: { label: 'Closed unanswered', tone: 'neutral' },
} as const satisfies Record<ShareStatus, Status>;

/** On the funder's side. */
export const requestStatusWords = {
  open: { label: 'Waiting for them', tone: 'info' },
  received: { label: 'Received', tone: 'success' },
  refused: { label: 'They said no', tone: 'warning' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  closed: { label: 'Closed unanswered', tone: 'neutral' },
} as const satisfies Record<RequestStatus, Status>;

/** An address on as many lines as it has. */
export function addressLines(address: {
  readonly addressLine1: string | null;
  readonly addressLine2: string | null;
  readonly town: string | null;
  readonly postcode: string | null;
  readonly country: string;
}): string[] {
  const { addressLine1, addressLine2, town, postcode, country } = address;
  const lines = [addressLine1, addressLine2, town, postcode].filter((line) => line !== null);
  return lines.length === 0 ? [] : [...lines, countryName(country)];
}

const by = (on: string | null, words: string) => (on === null ? '' : ` ${words} ${formatDay(on)}.`);

/** What a line of the to-do list says, and where it is put right. */
export function todoWords({ kind, id, name, on }: Todo): {
  readonly title: string;
  readonly detail: string;
  readonly to: string | null;
} {
  const called = name ?? '';
  switch (kind) {
    case 'share_waiting':
      return {
        title: `Answer ${called}`,
        detail: `They asked for your profile.${by(on, 'Their request closes on')}`,
        to: id === null ? null : sharePath(id),
      };
    case 'document_run_out':
      return {
        title: `Replace ${called}`,
        detail: on === null ? 'It has run out.' : `It ran out on ${formatDay(on)}.`,
        to: id === null ? null : documentPath(id),
      };
    case 'document_running_out':
      return {
        title: `Renew ${called}`,
        detail: on === null ? 'It runs out soon.' : `It runs out on ${formatDay(on)}.`,
        to: id === null ? null : documentPath(id),
      };
    case 'document_missing':
      return {
        title: `Add: ${called}`,
        detail: 'Funders usually ask for one, and there is none here.',
        to: DOCUMENTS_PATH,
      };
    case 'details_missing':
      return {
        title: 'Finish your details',
        detail: 'Say what you are for, what you do, and give an email and postal address.',
        to: EDIT_PROFILE_PATH,
      };
    case 'no_main_contact':
      return {
        title: 'Choose a main contact',
        detail: 'Say whom a funder should talk to.',
        to: PROFILE_PATH,
      };
    case 'no_trustee':
      return {
        title: 'Add your trustees',
        detail: 'Nobody in the profile is marked as a trustee.',
        to: PROFILE_PATH,
      };
    case 'no_figures':
      return {
        title: "Add your last year's figures",
        detail: 'Funders ask for income and spending.',
        to: PROFILE_PATH,
      };
    case 'figures_old':
      return {
        title: "Add your latest year's figures",
        detail:
          on === null ? 'The newest are old.' : `The newest are for the year to ${formatDay(on)}.`,
        to: PROFILE_PATH,
      };
    case 'no_bank':
      return {
        title: 'Add evidence of your bank account',
        detail: 'The name on it, the bank and the last 4 digits. Never the whole number.',
        to: PROFILE_PATH,
      };
    case 'not_confirmed':
      return {
        title: 'Check that everything is still right',
        detail:
          on === null
            ? 'Nobody has confirmed this profile yet.'
            : `It was last confirmed on ${formatDay(on)}.`,
        to: null,
      };
  }
}
