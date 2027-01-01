// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the console's submission routes answer (ADR 0004). These are staff
// answers only, never reused for applicants or reviewers. A submission is
// an application that has been submitted, and its id is the application's;
// drafts never appear. Answers are projected for staff, so aggregate-only
// answers never reach them.

import { idSchema } from '@pixel-scientists/domain';
import { projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { fieldIdSchema, fieldsOf, formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { organisationSnapshotSchema } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

import { outcomeSchema } from '../programme/lists.ts';
import {
  eligibilityOutcomeSchema,
  submissionRouteSchema,
  submissionStatusSchema,
} from '../applications/lists.ts';

/**
 * Whether the form a submission was made on asks any eligibility question.
 * A check is only ever recorded against those questions, so without one a
 * submission never has a check and nobody can make one.
 */
export const asksEligibility = (definition: z.infer<typeof formDefinitionSchema>): boolean =>
  fieldsOf(definition).some((field) => 'eligibility' in field && field.eligibility !== undefined);

/** Opaque to the apps: a page's `nextCursor`, sent back to read the next page. */
export const submissionCursorSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);

const stageRefSchema = z.object({ id: idSchema, name: z.string() });

/** A member, named from their person record; `name` is null when it has none. */
export const memberRefSchema = z.object({ membershipId: idSchema, name: z.string().nullable() });

export type MemberRef = z.infer<typeof memberRefSchema>;

/**
 * A submission in the list. `eligibility` is its latest recorded check, null
 * if none; `submissionRoute` says whether staff submitted it for the
 * applicant, and is `portal` when absent, until the server sends it (S12-15).
 */
export const submissionSummarySchema = z.object({
  id: idSchema,
  programme: z.object({ id: idSchema, title: z.string() }),
  round: z.object({ id: idSchema, title: z.string() }),
  stage: stageRefSchema,
  /** The applicant: the organisation, or the person for an individual's application (#209). */
  organisation: z.object({ id: idSchema, name: z.string() }),
  /** Whether an organisation or an individual applies. Absent from an older server: an organisation. */
  applicantKind: z.enum(['organisation', 'individual']).optional(),
  status: submissionStatusSchema,
  submittedAt: z.iso.datetime(),
  late: z.boolean(),
  eligibility: eligibilityOutcomeSchema.nullable(),
  /**
   * Whether its form asks any eligibility question, so that a check can be
   * made at all. Absent from an older server, which reads as asking some.
   */
  eligibilityAsked: z.boolean().optional(),
  submissionRoute: submissionRouteSchema.optional(),
  /**
   * The decision recorded on it, if any, and whether it has been sent to the
   * applicant. Absent from an older server, which reads as none.
   */
  decision: z.object({ outcome: outcomeSchema, released: z.boolean() }).nullable().optional(),
  /**
   * Whether it has been sent back to its applicant for changes they have not
   * yet sent (migration 0300). Absent from an older server, which sends none back.
   */
  withApplicant: z.boolean().optional(),
});

export type SubmissionSummary = z.infer<typeof submissionSummarySchema>;

/**
 * One page of submissions, the latest submitted first. `total` counts every
 * submission the filters match; `nextCursor` is null on the last page.
 */
export const submissionPageSchema = z.object({
  submissions: z.array(submissionSummarySchema),
  total: z.int(),
  nextCursor: submissionCursorSchema.nullable(),
});

export type SubmissionPage = z.infer<typeof submissionPageSchema>;

/**
 * An eligibility check as recorded, against the pinned form version.
 * `fieldId` is the question that stopped the applicant, set exactly when stopped.
 */
export const eligibilityCheckSchema = z.object({
  outcome: eligibilityOutcomeSchema,
  fieldId: fieldIdSchema.nullable(),
  checkedAt: z.iso.datetime(),
});

export type EligibilityCheck = z.infer<typeof eligibilityCheckSchema>;

/**
 * Another organisation's record with the same registered number, which has
 * applied to the same round or was declined and still has to wait before it
 * applies again. Applicants type the numbers, so one may be a mistake: this
 * is for staff to look at, and refuses nobody.
 */
export const sameNumberSchema = z.object({
  organisationId: idSchema,
  name: z.string(),
  identifier: z.string(),
  /** Its application in the same round; null when it has none. */
  submissionId: idSchema.nullable(),
  /** The day it may apply again; null when it need not wait. */
  waitUntil: z.iso.date().nullable(),
});

export type SameNumber = z.infer<typeof sameNumberSchema>;

/** Another application the same person sent in the round, and the name it was sent for. */
export const sentAlsoSchema = z.object({
  submissionId: idSchema,
  name: z.string(),
  withdrawn: z.boolean(),
});

export type SentAlso = z.infer<typeof sentAlsoSchema>;

/** A page in the console, within the funder's address: lower case segments only. */
export const consoleHrefSchema = z.string().regex(/^(?:\/[a-z0-9-]+)+$/);

/**
 * The organisation's record now, to compare with the snapshot and never to
 * merge into it, and the console page that shows it: null when no page
 * does, as when the crm tool is off.
 */
export const currentOrganisationSchema = organisationSnapshotSchema
  .pick({ name: true, legalForm: true, registeredAddress: true, website: true, identifiers: true })
  .extend({ href: consoleHrefSchema.nullable() });

export type CurrentOrganisation = z.infer<typeof currentOrganisationSchema>;

/** Who did it, by their person record's name; null when it has none. */
const bySchema = z.string().nullable();

/**
 * A change to a submission. Submitting puts it in the round's first stage,
 * so a `stage_changed` with no `from` follows it.
 */
export const submissionEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('submitted'), at: z.iso.datetime(), by: bySchema }),
  z.object({
    event: z.literal('stage_changed'),
    at: z.iso.datetime(),
    by: bySchema,
    from: stageRefSchema.nullable(),
    to: stageRefSchema,
  }),
  z.object({ event: z.literal('withdrawn'), at: z.iso.datetime(), by: bySchema }),
  /** Sent back for changes, then sent again by the applicant or taken back by staff. */
  z.object({
    event: z.enum(['sent_back', 'sent_again', 'taken_back']),
    at: z.iso.datetime(),
    by: bySchema,
  }),
]);

export type SubmissionEvent = z.infer<typeof submissionEventSchema>;

/**
 * One submission: its answers projected for staff from the pinned form
 * version, which comes with them; the organisation and the applicant who
 * made it, through the party contract; eligibility checks, newest first;
 * and its history, oldest first. Identifiers are as party stores them, each
 * marked verified by staff or not. `submittedBy` is the member who submitted
 * it for the applicant, set exactly when `submissionRoute` is `assisted` and
 * absent until the server sends it (S12-15); the applicant is still the
 * organisation and its contact.
 *
 * Details as submitted (ADR 0017): `organisationSnapshot` is the
 * organisation as it was at submission, null for a submission from before
 * snapshots were taken, and `currentOrganisation` its record now. Both are
 * absent until the server sends them (B11-03). The registered address is
 * personal data. A reviewer never reads this answer: theirs is
 * reviewSchema, which names no organisation.
 */
export const submissionSchema = submissionSummarySchema.extend({
  form: z.object({ id: idSchema, version: z.int(), definition: formDefinitionSchema }),
  /**
   * The questions on the round's newest published form that this application's version does not
   * have, by label, so it was never asked them. Absent when there are none.
   */
  notAsked: z.array(z.string()).optional(),
  answers: projectedAnswersSchemas.staff,
  /**
   * When these answers came to staff, where they have changed since the application was first
   * submitted. While the applicant is changing them, they are the ones last sent.
   */
  answersChangedAt: z.iso.datetime().optional(),
  organisation: z.object({
    id: idSchema,
    name: z.string(),
    legalForm: z.string(),
    identifiers: z.array(
      z.object({ scheme: z.string(), identifier: z.string(), verified: z.boolean() }),
    ),
  }),
  contact: z.object({
    personId: idSchema,
    givenName: z.string().nullable(),
    familyName: z.string().nullable(),
    /** Null once their personal data is erased, which leaves no address (#1127). */
    email: z.string().nullable(),
  }),
  /** The other applications the contact sent in this round. Absent when there are none. */
  sentAlso: z.array(sentAlsoSchema).optional(),
  /** Other organisations with the same registered number. Absent when there are none. */
  sameNumber: z.array(sameNumberSchema).optional(),
  submittedBy: memberRefSchema.nullable().optional(),
  /**
   * What the applicant reads with their outcome (ADR 0115): only once it is
   * released, and left out when nothing was written.
   */
  feedbackGiven: z.string().optional(),
  /** The organisation hosting an individual's work, where the round asks for one. */
  host: z
    .object({ id: idSchema, name: z.string(), href: z.string().nullable() })
    .nullable()
    .optional(),
  organisationSnapshot: organisationSnapshotSchema.nullable().optional(),
  currentOrganisation: currentOrganisationSchema.optional(),
  withdrawnAt: z.iso.datetime().nullable(),
  eligibilityChecks: z.array(eligibilityCheckSchema),
  history: z.array(submissionEventSchema),
});

export type Submission = z.infer<typeof submissionSchema>;

/** How many submissions moved; those already in the stage are left as they are. */
/**
 * What a move did: how many moved, and how many now wait for sign-off
 * because their path needs it (flow/flow.ts). An older server leaves out `waiting`.
 */
export const stageMoveResultSchema = z.object({ moved: z.int(), waiting: z.int().optional() });

export type StageMoveResult = z.infer<typeof stageMoveResultSchema>;
