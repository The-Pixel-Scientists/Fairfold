// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The programme set-up's checked lists. The database checks the same
// values, so adding one is a contract change and a migration.

import {
  programmeKinds,
  wordingCatalogue,
  type WordingKey,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/** Whether a programme takes applications, with the words the console shows for it. */
export const programmeStatuses = {
  draft: 'Draft',
  open: 'Open',
  closed: 'Closed',
} as const;

export type ProgrammeStatus = keyof typeof programmeStatuses;

export const programmeStatusSchema = z.enum(
  Object.keys(programmeStatuses) as [ProgrammeStatus, ...ProgrammeStatus[]],
);

/** A programme's kind: grants, a prize or a staged challenge (migration 0218). Its words are the funder's own. */
export const programmeKindSchema = z.enum(programmeKinds);

export type { ProgrammeKind } from '@pixel-scientists/domain/platform';

/** What happens to an application submitted after a round closes, in the words the console shows. */
export const latePolicies = {
  refuse: {
    label: 'Refuse late applications',
    hint: 'Applicants cannot submit after the closing time.',
  },
  accept_and_flag: {
    label: 'Accept late applications and mark them as late',
    hint: 'Applicants can still submit, and you see which applications came in late.',
  },
} as const;

export type LatePolicy = keyof typeof latePolicies;

export const latePolicySchema = z.enum(Object.keys(latePolicies) as [LatePolicy, ...LatePolicy[]]);

/**
 * Whether a round's applicants give a project budget with their application
 * (migration 0192), with the words the console shows. Each funder chooses
 * for each round.
 */
export const budgetRequests = {
  none: {
    label: 'Do not ask for a budget',
    hint: 'Your team can still enter a budget for an application once it is submitted.',
  },
  optional: {
    label: 'Ask for a budget, and let applicants leave it out',
    hint: 'Applicants see a budget page in their application and can submit without filling it in.',
  },
  required: {
    label: 'Ask for a budget, and require it',
    hint: 'Applicants cannot submit until their budget has at least one line.',
  },
} as const;

export type BudgetRequest = keyof typeof budgetRequests;

export const budgetRequestSchema = z.enum(
  Object.keys(budgetRequests) as [BudgetRequest, ...BudgetRequest[]],
);

/**
 * Whether a round's applicants give the countries where their work happens
 * and whose people benefit (migration 0197), with the words the console
 * shows. Each funder chooses for each round.
 */
export const countriesRequests = {
  none: {
    label: 'Do not ask for countries',
    hint: 'Your team can still record countries for an application once it is submitted.',
  },
  optional: {
    label: 'Ask for countries, and let applicants leave them out',
    hint: 'Applicants see a countries page in their application and can submit without filling it in.',
  },
  required: {
    label: 'Ask for countries, and require them',
    hint: 'Applicants cannot submit until they name at least one country in each list.',
  },
} as const;

export type CountriesRequest = keyof typeof countriesRequests;

export const countriesRequestSchema = z.enum(
  Object.keys(countriesRequests) as [CountriesRequest, ...CountriesRequest[]],
);

/** A decision's outcome, each with its own email template. */
export const outcomes = {
  accepted: 'Accepted',
  waitlisted: 'Waitlisted',
  declined: 'Declined',
} as const;

export type Outcome = keyof typeof outcomes;

export const outcomeIds = Object.keys(outcomes) as [Outcome, ...Outcome[]];

export const outcomeSchema = z.enum(outcomeIds);

/** The kinds of review every funder starts with, in the order the console offers them. */
const defaultKinds = [
  'assessment',
  'due_diligence',
  'peer_review',
  'committee_readiness',
  'closeout',
] as const;

type DefaultReviewKind = (typeof defaultKinds)[number];

/**
 * The kind of review a stage holds: a stable key, with the words the console
 * shows. These five are the defaults every funder starts with, and a funder
 * can rename each one (the Wording settings). A stage may hold any key of the
 * same shape, so a funder's own kinds need no change to the database: the
 * rubric page takes a name and keeps it as a key, `site_visit` for "Site
 * visit". A stage is an assessment unless its rubric says otherwise; an
 * application moved through several stages gets a review of each kind.
 */
export const reviewKinds: Readonly<Record<string, string>> = Object.fromEntries(
  defaultKinds.map((kind) => [kind, wordingCatalogue[`review.${kind}`].default]),
);

/** The keys of the default kinds, in the order the console offers them. */
export const defaultReviewKinds: readonly string[] = defaultKinds;

export type ReviewKind = string;

/** The shape of a review kind's key, as migration 0133 checks it. */
export const REVIEW_KIND_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

export const reviewKindSchema = z.string().regex(REVIEW_KIND_PATTERN, {
  error:
    'Choose a kind of review: lower-case letters, digits and underscores, starting with a letter.',
});

const isDefaultKind = (kind: string): kind is DefaultReviewKind =>
  (defaultKinds as readonly string[]).includes(kind);

/**
 * The words for a kind of review: the funder's own word for a default kind
 * where `word` reads its wording, the shipped word otherwise, and for a kind
 * of the funder's own, the name it gave it, or its key in words where it
 * has none.
 */
export function reviewKindLabel(
  kind: string,
  word?: (key: WordingKey) => string,
  name?: string | null,
): string {
  if (isDefaultKind(kind)) {
    return word === undefined ? (reviewKinds[kind] ?? kind) : word(`review.${kind}`);
  }
  if (name !== undefined && name !== null && name !== '') return name;
  const words = kind.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The key for a kind of review a funder names itself: "Site visit" is
 * `site_visit`. Empty, or not a key, where the name has no letter to start
 * with or is too long; REVIEW_KIND_PATTERN says which.
 */
export function reviewKindKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** The stages every new round starts with, in order. */
export const defaultStageNames = ['Intake', 'Review', 'Decision'] as const;
