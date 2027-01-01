// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Registers, matches, reasons and dates in the words the screens use. Nothing
// here says a match is a sanction or a block: a member decides.

import {
  formatDay as writeDay,
  momentWords,
  formatMoney,
  formatNumber,
  isCurrency,
} from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  AnswerConcerns,
  CheckQueue,
  Match,
  MatchOutcome,
  MatchReason,
  Registry,
  duplicateSignals,
  flagDismissReasons,
  visitTypes,
} from '../contracts/index.ts';

export const registryWords = {
  charity_commission: 'Charity Commission',
  companies_house: 'Companies House',
  oscr: 'OSCR',
  ccni: 'CCNI',
} as const satisfies Record<Registry, string>;

/** The credit each register's licence asks for beside its information, or null where none is asked. */
export const registryCredit = (registry: Registry, year: string): string | null =>
  ({
    charity_commission:
      'Contains information from the Charity Commission for England and Wales, licensed under the Open Government Licence v3.0.',
    companies_house: null,
    oscr: `© Crown Copyright and database right ${year}. Contains information from the Scottish Charity Register supplied by the Office of the Scottish Charity Regulator and licensed under the Open Government Licence v3.0.`,
    ccni: 'Contains information from the Charity Commission for Northern Ireland, licensed under the Open Government Licence v3.0.',
  })[registry];

export const statusWords = {
  registered: 'Registered',
  removed: 'Removed',
  active: 'Active',
  dissolved: 'Dissolved',
  in_liquidation: 'In liquidation',
  other: 'Other, so check the register',
} as const;

const unfavourable = new Set(['removed', 'dissolved', 'in_liquidation']);

/** Never green for a status we have no word for, which may be a company in administration. */
export const statusTone = (status: string | undefined): 'danger' | 'warning' | 'success' =>
  status !== undefined && unfavourable.has(status)
    ? 'danger'
    : status === 'other'
      ? 'warning'
      : 'success';

export const officerRoleWords = {
  trustee: 'Trustee',
  director: 'Director',
  secretary: 'Secretary',
  person_with_significant_control: 'Person with significant control',
  other: 'Other role',
} as const;

export const outcomeWords = {
  not_a_match: 'Not a match',
  needs_information: 'Needs more information',
  confirmed: 'Confirmed match',
} as const satisfies Record<MatchOutcome, string>;

export const reasonWords = {
  different_name: 'The names are different',
  different_date_of_birth: 'The dates of birth are different',
  different_nationality: 'The nationalities are different',
  different_country: 'The countries are different',
  different_entity_kind: 'One is a person and the other is an organisation',
  identity_unclear: 'It is not clear who this is',
  details_missing: 'Details are missing',
  identity_confirmed: 'The identity is confirmed',
} as const satisfies Record<MatchReason, string>;

export const nameSourceWords = {
  party: 'Party record',
  registered_name: 'Registered name',
  officer: 'Officer or trustee',
} as const;

export const entryKindWords = {
  individual: 'Individual',
  entity: 'Organisation',
  ship: 'Ship',
} as const;

export const statusLabel = (status: 'open' | MatchOutcome): string =>
  status === 'open' ? 'Open' : outcomeWords[status];

/** A lookup older than this is called out of date. */
export const STALE_AFTER_DAYS = 30;

const DAY_MS = 86_400_000;

export const daysSince = (iso: string, now: number = Date.now()): number =>
  Math.max(0, Math.floor((now - Date.parse(iso)) / DAY_MS));

export const isStale = (iso: string, now?: number): boolean =>
  daysSince(iso, now) > STALE_AFTER_DAYS;

/** The nightly clean-up deletes officers' names this long after a lookup (migration 0495). */
export const OFFICERS_KEPT_DAYS = 365;

export const officersGone = (iso: string, now?: number): boolean =>
  daysSince(iso, now) >= OFFICERS_KEPT_DAYS;

export function age(iso: string, now?: number): string {
  const days = daysSince(iso, now);
  return days === 0 ? 'Today' : days === 1 ? '1 day' : `${String(days)} days`;
}

const DAY = 86_400_000;

/** How far `date` is from `today`, both calendar dates: "Today", "In 3 days", "2 days ago". */
export function untilWords(today: string, date: string): string {
  const days = Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY,
  );
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 0 ? `In ${String(days)} days` : `${String(-days)} days ago`;
}

/** "4 March 2024" for `2024-03-04`, "March 2024" for a month, and a year as written. */
export function formatDay(date: string): string {
  return /^\d{4}-\d{2}$/.test(date)
    ? writeDay(`${date}-01`, { month: 'long', year: 'numeric' })
    : writeDay(date);
}

/** "3 December 2026 at 14:05" in the browser's time zone, which is the member's own. */
export function formatMoment(iso: string): string {
  const { day, time } = momentWords(new Date(iso), undefined, undefined, true);
  return `${day} at ${time}`;
}

export const percent = (similarity: number): string => `${String(Math.round(similarity * 100))}%`;

export const listOf = (values: readonly string[]): string =>
  values.length === 0 ? 'Not given' : values.join(', ');

export const signalWords = {
  shared_bank_details: 'Has the same bank details as',
  shared_identifier: 'Shares a verified identifier with',
  similar_name: 'Has a similar name to',
  shared_contact_point: 'Shares a contact email or phone with',
} as const satisfies Record<(typeof duplicateSignals)[number], string>;

export const answerKindWords = {
  yes_no: 'Yes or no',
  date: 'Date',
  short_text: 'Short text',
  file: 'File',
} as const;

export const yesNoWords = { yes: 'Yes', no: 'No', not_applicable: 'Not applicable' } as const;

/** What a visit made left to do, for a list of visits. */
export const followUpWords = (open: number): string =>
  open === 0
    ? 'No open follow-ups'
    : `${String(open)} open ${open === 1 ? 'follow-up' : 'follow-ups'}`;

export const visitTypeWords = {
  in_person: 'In person',
  video_call: 'Video call',
  phone_call: 'Phone call',
} as const satisfies Record<(typeof visitTypes)[number], string>;

/** A sum in its currency's main unit, as the content style guide writes it: "£25,000". */
export const money = (minor: number, currency: string): string =>
  isCurrency(currency)
    ? formatMoney({ amountMinor: minor, currency })
    : `${formatNumber(minor / 100, { minimumFractionDigits: 2 })} ${currency}`;

export const incomeSourceWords = {
  registry: 'From the register',
  annual_accounts: 'Annual accounts',
  management_accounts: 'Management accounts',
  applicant_stated: 'Stated by the applicant',
} as const;

/** How a match's state is coloured: a confirmed one is red wherever it shows. */
export const matchTones = {
  open: 'info',
  needs_information: 'warning',
  confirmed: 'danger',
  not_a_match: 'neutral',
} as const satisfies Record<Match['status'], TagTone>;

export const signalTitles = {
  screening: 'Confirmed sanctions match',
  country: 'Country risk',
  size: 'Grant size against income',
  reports: 'Earlier reports outstanding',
} as const;

export const checkStatusWords = {
  in_progress: { text: 'In progress', tone: 'info' },
  complete: { text: 'Complete', tone: 'success' },
  expiring: { text: 'Runs out soon', tone: 'warning' },
  expired: { text: 'Run out, renew it', tone: 'danger' },
} as const;

/**
 * A finished check in words: every question answered is not every answer
 * good, so one with a No or a day gone by is never plain green.
 */
export function finishedWords(
  { no, ranOut }: AnswerConcerns,
  { text, tone }: { readonly text: string; readonly tone: TagTone } = checkStatusWords.complete,
): { text: string; tone: TagTone } {
  if (no + ranOut === 0) return { text, tone };
  return {
    text: [
      text,
      ...(no === 0 ? [] : [`${String(no)} answered No`]),
      ...(ranOut === 0 ? [] : [`${String(ranOut)} ${ranOut === 1 ? 'date' : 'dates'} passed`]),
    ].join(', '),
    tone: tone === 'success' ? 'warning' : tone,
  };
}

/** Where a saved check stands, with what its answers may hide once it is finished. */
export const checkWords = (check: CheckQueue['checks'][number]) =>
  check.status === 'in_progress'
    ? checkStatusWords.in_progress
    : finishedWords(check.concerns, checkStatusWords[check.status]);

export const ratingTones = { low: 'success', medium: 'warning', high: 'danger' } as const;

/** Why a duplicate flag was dismissed, in words. */
export const dismissReasonWords = {
  different_organisation: 'They are different organisations',
  different_person: 'They are different people',
  related_but_separate: 'Related, but separate records',
  duplicate_allowed: 'A duplicate that is allowed',
  shared_account: 'They share the account on purpose, and we have checked why',
} as const satisfies Record<(typeof flagDismissReasons)[number], string>;
