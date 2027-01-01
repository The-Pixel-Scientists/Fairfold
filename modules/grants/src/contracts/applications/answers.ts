// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the portal's application routes answer (ADR 0004). These are the
// applicant's answers only, built here and never from a staff schema. No
// stage, score, reviewer or decision field appears in them: the one decision
// field is `outcome`, which applicantOutcome() leaves null until release.
// Times on a round are local to its `timeZone`, as `2027-02-02T17:00`.

import { idSchema } from '@pixel-scientists/domain';
import { projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { fieldIdSchema, formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { moneySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { roundApplicants, roundHosts } from '../programme/entry.ts';
import { attachmentViewSchema } from '../attachments/answers.ts';
import { applicantRevisionSchema } from '../submissions/revisions.ts';

import { budgetRequestSchema, countriesRequestSchema } from '../programme/lists.ts';
import { submissionRouteSchema } from './lists.ts';
import { applicantOutcomeSchema, applicantStatusSchema } from './status.ts';

/** A round taking applications, as the list of rounds shows it. */
export const openRoundSchema = z.object({
  id: idSchema,
  title: z.string(),
  programme: z.object({ id: idSchema, title: z.string(), summary: z.string() }),
  closesAt: z.string(),
  timeZone: z.string(),
  awardMinimum: moneySchema,
  awardMaximum: moneySchema,
  /** Who applies (#209): organisations, or individuals as themselves. Absent, organisations. */
  applicants: z.enum(roundApplicants).optional(),
  /** For a round for individuals, whether a host organisation is asked for. Absent, none. */
  host: z.enum(roundHosts).optional(),
});

export type OpenRound = z.infer<typeof openRoundSchema>;

/** The rounds taking applications, closing soonest first. */
export const openRoundListSchema = z.object({ rounds: z.array(openRoundSchema) });

export type OpenRoundList = z.infer<typeof openRoundListSchema>;

/** A published form version, which an application pins when it starts. */
const formSchema = z.object({ id: idSchema, definition: formDefinitionSchema });

/** One open round, with what the programme is for and the form new applications use. */
export const openRoundDetailSchema = openRoundSchema.extend({
  programme: z.object({
    id: idSchema,
    title: z.string(),
    summary: z.string(),
    description: z.string(),
  }),
  form: formSchema,
});

export type OpenRoundDetail = z.infer<typeof openRoundDetailSchema>;

/** Where checkEligibility() leaves the saved answers: `stopped` names the question and why. */
export const eligibilitySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('eligible') }),
  z.object({ status: z.literal('stopped'), fieldId: fieldIdSchema, explanation: z.string() }),
  z.object({ status: z.literal('incomplete') }),
]);

export type Eligibility = z.infer<typeof eligibilitySchema>;

/**
 * One of the applicant's applications, as their list shows it. `closesAt` is
 * when this application closes, by effectiveClosingTime(), local to the
 * round's `timeZone`: later than the round's own when staff gave more time,
 * and nothing else about the adjustment. `submissionRoute` is `assisted`
 * when staff submitted it for the applicant; who did is never shown. Until
 * the server sends them (S12-15), an absent `closesAt` is the round's own and
 * an absent `submissionRoute` is `portal`.
 */
export const applicationSummarySchema = z.object({
  id: idSchema,
  round: z.object({
    id: idSchema,
    title: z.string(),
    programmeTitle: z.string(),
    /**
     * Whether the programme names winners, as a prize or a staged challenge
     * does, so that an award reads as a win. Absent from a server older than
     * migration 0218, which names none.
     */
    namesWinners: z.boolean().optional(),
    closesAt: z.string(),
    timeZone: z.string(),
  }),
  /** Who applies: the organisation, or the applicant themselves for an individual's application (#209). */
  organisation: z.object({ id: idSchema, name: z.string() }),
  /** Whether the caller applies for an organisation or as themselves (#209). Absent from an older server: an organisation. */
  appliesAs: z.enum(['organisation', 'individual']).optional(),
  closesAt: z.string().optional(),
  status: applicantStatusSchema,
  submissionRoute: submissionRouteSchema.optional(),
  /**
   * How the caller stands on it (#242): its applicant, or a colleague they
   * invited, and whether they may speak for the organisation by submitting,
   * withdrawing, accepting the agreement and sending reports. Absent from an
   * older server, where every application is the caller's own.
   */
  yourPart: z
    .object({ part: z.enum(['applicant', 'colleague']), maySubmit: z.boolean() })
    .optional(),
  /** When the answers were last saved. */
  updatedAt: z.iso.datetime(),
  submittedAt: z.iso.datetime().nullable(),
  outcome: applicantOutcomeSchema.nullable(),
});

export type ApplicationSummary = z.infer<typeof applicationSummarySchema>;

/** The applicant's applications, the most recently changed first. */
export const applicationListSchema = z.object({ applications: z.array(applicationSummarySchema) });

export type ApplicationList = z.infer<typeof applicationListSchema>;

/**
 * One application: its answers projected for the applicant from the pinned
 * form version, which comes with them, and where its eligibility stands.
 * `answersVersion` counts saves, and the next save names it as `basedOn`.
 */
export const applicationSchema = applicationSummarySchema.extend({
  form: formSchema,
  answers: projectedAnswersSchemas.applicant,
  answersVersion: z.int(),
  eligibility: eligibilitySchema,
  withdrawnAt: z.iso.datetime().nullable(),
  /**
   * Whether the round asks for a project budget, and how many lines this
   * application's has. Absent from a server older than migration 0192,
   * which is a round that asks for none.
   */
  budget: z.object({ request: budgetRequestSchema, lines: z.int() }).optional(),
  /**
   * Whether the round asks for countries, and how many this application
   * names in each list. Absent from a server older than migration 0197.
   */
  countries: z
    .object({ request: countriesRequestSchema, work: z.int(), benefit: z.int() })
    .optional(),
  /**
   * How many people the round asks the applicant to name to give a reference, and how many they
   * have. Absent from a server older than migration 0532, which asks for none.
   */
  referees: z.object({ wanted: z.int(), named: z.int() }).optional(),
  /**
   * Whether the round has equality monitoring questions to offer once the
   * application is sent. Absent from an older server, which means ask.
   */
  optionalQuestions: z.boolean().optional(),
  /**
   * The open request for changes, when staff have sent it back (migration
   * 0300): its answers change as a draft's do until the applicant sends
   * them. Absent from an older server, which sends none back.
   */
  revision: applicantRevisionSchema.nullable().optional(),
  /** When the applicant last sent changes the funder had asked for. Absent when they never have. */
  changesSentAt: z.iso.datetime().optional(),
  /**
   * Changes the applicant had made and not sent when staff last took a request for changes back
   * (migration 0740). They are no part of the application. Absent when there are none.
   */
  unsent: z
    .object({
      takenBackAt: z.iso.datetime(),
      /** The questions whose answers differed from those sent. */
      changed: z.array(fieldIdSchema),
      answers: projectedAnswersSchemas.applicant,
      files: z.array(attachmentViewSchema),
    })
    .optional(),
  /** Why one in progress cannot be submitted as its round stands now, in words. Absent when it can be. */
  stopped: z.string().optional(),
  /**
   * One in progress would be marked late if it were submitted now, or a
   * submitted one is marked late. Absent when not.
   */
  late: z.boolean().optional(),
});

export type Application = z.infer<typeof applicationSchema>;

/** A save's result: the version the next save is based on. */
export const answersSavedSchema = z.object({
  answersVersion: z.int(),
  updatedAt: z.iso.datetime(),
});

export type AnswersSaved = z.infer<typeof answersSavedSchema>;
