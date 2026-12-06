// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The programme set-up's checked lists. The database checks the same
// values, so adding one is a contract change and a migration.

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

/** A decision's outcome, each with its own email template. */
export const outcomes = {
  accepted: 'Accepted',
  waitlisted: 'Waitlisted',
  declined: 'Declined',
} as const;

export type Outcome = keyof typeof outcomes;

export const outcomeIds = Object.keys(outcomes) as [Outcome, ...Outcome[]];

export const outcomeSchema = z.enum(outcomeIds);

/**
 * The kind of review a stage holds: a stable key, with the words the console
 * shows. These five are the defaults every funder starts with; a stage may
 * hold any key of the same shape, so a funder's own kinds need no change to
 * the database. A stage is an assessment unless its rubric says otherwise;
 * an application moved through several stages gets a review of each kind.
 */
export const reviewKinds: Readonly<Record<string, string>> = {
  assessment: 'Assessment',
  due_diligence: 'Due diligence',
  peer_review: 'Peer review',
  committee_readiness: 'Ready for committee',
  closeout: 'Closeout',
};

/** The keys of the default kinds, in the order the console offers them. */
export const defaultReviewKinds = Object.keys(reviewKinds);

export type ReviewKind = string;

/** The shape of a review kind's key, as migration 0133 checks it. */
export const REVIEW_KIND_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

export const reviewKindSchema = z.string().regex(REVIEW_KIND_PATTERN, {
  error:
    'Choose a kind of review: lower-case letters, digits and underscores, starting with a letter.',
});

/** The words for a kind of review: its default label, or its key in words. */
export function reviewKindLabel(kind: string): string {
  const label = reviewKinds[kind];
  if (label !== undefined) return label;
  const words = kind.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The stages every new round starts with, in order. */
export const defaultStageNames = ['Intake', 'Review', 'Decision'] as const;
