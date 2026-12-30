// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References for an applicant (ADR 0117): who an applicant names, who staff
// ask, the organisation's own questions, and the page a referee answers on.
// A referee has no account. Their link's key is the only thing that lets
// them in, so it travels in a request's body and never in an address the
// server sees.
//
// Every way a link can stop working reads the same: answered, run out,
// taken back, or for an application that is over. So a link says nothing
// about anyone to somebody who should not have it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { emailSchema } from '@pixel-scientists/domain/auth';
import {
  catalogueParams,
  holdsAddress,
  inOurWords,
  LANGUAGE,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/** References one application can have. */
export const MAX_APPLICANT_REFERENCES = 6;
/** Links one referee may be sent, the first among them. */
export const MAX_REFEREE_LINKS = 5;
/** The days a link works for, as migration 0532 sets them. */
export const REFEREE_LINK_DAYS = 21;
/** How long before their link stops a referee who has not answered is reminded, once. */
export const REFEREE_REMINDER_DAYS = 7;
export const MAX_REFERENCE_PROJECT = 300;
export const MAX_REFEREE_ANSWER = 4000;
export const MAX_REFERENCE_QUESTIONS = 20;
export const MAX_REFERENCE_QUESTION = 300;
/** The most referees a round can ask an applicant to name. */
export const MAX_REFEREES_WANTED = 3;

export const referenceMessages = {
  name: 'Enter their name.',
  nameTooLong: 'Keep their name to 200 characters or fewer.',
  nameOnly:
    'Enter only their name. Put a space after each full stop, and leave out any slash, web address or email address.',
  knowsYou: 'Say how they know you, such as a partner on your last project.',
  knowsTooLong: 'Keep this to 200 characters or fewer.',
  projectTooLong: 'Keep this to 300 characters or fewer.',
  hidden: 'Remove hidden characters.',
  oneAnswer: 'Answer at least one question before you send your reference.',
  answerTooLong: 'Keep each answer to 4,000 characters or fewer.',
  question: 'Enter a question, or take it out.',
  questionTooLong: 'Keep the question to 300 characters or fewer.',
  questionOnce: 'You already ask this. Give each question its own words.',
  wanted: 'Choose from none to 3 referees.',
  /** What an applicant reads who has not named as many as the round asks for. */
  required: 'Name the people who can give you a reference.',
} as const;

/** What the API refuses, in words for whoever asked. */
export const referenceRefusals = {
  over: 'This application is not open any more, so nobody can be asked about it.',
  noQuestions: 'Add the questions you ask a referee first, then ask for a reference.',
  full: 'You have asked for as many references as one application can have.',
  twice: 'This address has already been asked about this application.',
  answered: 'They have already answered. Read the reference again to see what they said.',
  links: 'They have been sent as many links as one person can have.',
  changed: 'Answer each question the page shows. Open the link in your email again.',
  told: 'Tell the applicant that you are asking this person, then tick the box to say so.',
  sent: 'Your application has been sent, so the people you named stay on it. Contact us if you need to change one.',
  enough: 'You have named as many people as this round asks for.',
  asked: 'We have already asked them, so they cannot be taken out now.',
  self: 'Give the email address of someone else, not your own.',
  applying: 'This is the address of someone who works on this application. Ask somebody else.',
  working:
    'This is an address of someone who works on this application, so it cannot be a referee’s. Give somebody else’s.',
  erased: 'The applicant’s details have been erased, so nobody can be asked about them.',
  named: 'You have already named someone with this email address.',
} as const;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const words = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .refine((value) => value.length <= max, { ...inOurWords(tooLong), abort: true })
    .refine((value) => !HIDDEN.test(value), inOurWords(referenceMessages.hidden));

const needed = (max: number, tooLong: string, empty: string) =>
  words(max, tooLong).refine((value) => value !== '', inOurWords(empty));

/** The task whoever asked is given once a referee answers. It names nobody. */
export const referenceTasks = {
  given: 'Read a new reference',
  declined: 'Find another referee: one has said no',
} as const;

/** A name is a name: it holds no web or email address. */
const refereeName = needed(200, referenceMessages.nameTooLong, referenceMessages.name).refine(
  (value) => !holdsAddress(value),
  inOurWords(referenceMessages.nameOnly),
);

// The questions.

export const shippedReferenceQuestions: readonly string[] = [
  'How do you know them, and for how long?',
  'What have you seen them do well?',
  'Would you trust them to look after a grant and do what they say they will?',
  'Is there anything else we should know?',
];

export const referenceQuestionsInputSchema = z.strictObject({
  /** In the order they are asked. None means nobody can be asked. */
  questions: z
    .array(
      needed(MAX_REFERENCE_QUESTION, referenceMessages.questionTooLong, referenceMessages.question),
    )
    .max(MAX_REFERENCE_QUESTIONS)
    .superRefine((questions, context) => {
      const asked = new Set<string>();
      questions.forEach((question, index) => {
        const same = question.toLocaleLowerCase(LANGUAGE);
        if (asked.has(same)) {
          context.addIssue({
            code: 'custom',
            path: [index],
            message: referenceMessages.questionOnce,
            params: catalogueParams,
          });
        }
        asked.add(same);
      });
    }),
});

export type ReferenceQuestionsInput = z.infer<typeof referenceQuestionsInputSchema>;

export const referenceQuestionsSchema = z.object({
  questions: z.array(z.string()),
  /** When they were last saved; null while they are what ships. */
  updatedAt: z.iso.datetime().nullable(),
});

export type ReferenceQuestions = z.infer<typeof referenceQuestionsSchema>;

// Who an applicant names.

const refereeSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  capacity: z.string(),
  /** Whether the applicant wants to be told before anyone writes to them. */
  askFirst: z.boolean(),
});

export type NamedReferee = z.infer<typeof refereeSchema>;

export const nameRefereeInputSchema = z.strictObject({
  name: refereeName,
  email: emailSchema,
  capacity: needed(200, referenceMessages.knowsTooLong, referenceMessages.knowsYou),
  askFirst: z.boolean(),
});

export type NameRefereeInput = z.infer<typeof nameRefereeInputSchema>;

/** What an applicant sees of their own referees. */
export const myRefereesSchema = z.object({
  /** How many the round asks for. */
  wanted: z.int(),
  /** Whether the application is still open, so that they can change. */
  open: z.boolean(),
  /**
   * `asked` once we have written to them, and what came of it. They stay from
   * then on, unless they said no. What they wrote is never here.
   */
  referees: z.array(
    refereeSchema.extend({
      asked: z.boolean(),
      answer: z.enum(['given', 'declined']).nullable(),
    }),
  ),
});

export type MyReferees = z.infer<typeof myRefereesSchema>;

// Who staff ask.

export const applicantReferenceStates = ['asked', 'expired', 'given', 'declined'] as const;

export type ApplicantReferenceState = (typeof applicantReferenceStates)[number];

export const applicantReferenceSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  capacity: z.string(),
  state: z.enum(applicantReferenceStates),
  askedAt: z.iso.datetime(),
  askedBy: z.string().nullable(),
  /** Whoever asked said that they had told the applicant. Absent from an older server. */
  applicantTold: z.boolean().optional(),
  /** How many links they have been sent. */
  asks: z.int(),
  /** What the referee is told of the project. Absent from an older server. */
  project: z.string().optional(),
  /** When they were reminded of the link that is out. Absent from an older server. */
  remindedAt: z.iso.datetime().nullable().optional(),
  /** Whether that reminder was turned away, so they never had it. */
  reminderFailed: z.boolean().optional(),
  /** When their link stops working, while one is out. */
  linkEndsAt: z.iso.datetime().nullable(),
  answeredAt: z.iso.datetime().nullable(),
  /** What they were asked and what they wrote. Empty until they answer. */
  answers: z.array(z.object({ question: z.string(), answer: z.string() })),
});

export type ApplicantReference = z.infer<typeof applicantReferenceSchema>;

export const applicantReferenceListSchema = z.object({
  /** Whether anyone can still be asked about this application. */
  open: z.boolean(),
  /** How many referees the round asks applicants to name. */
  wanted: z.int(),
  references: z.array(applicantReferenceSchema),
  /** Who the applicant has named and nobody has asked yet. */
  named: z.array(refereeSchema),
  /** What someone asked now would be asked. */
  questions: z.array(z.string()),
});

export type ApplicantReferenceList = z.infer<typeof applicantReferenceListSchema>;

export const askRefereeInputSchema = z.strictObject({
  name: refereeName,
  email: emailSchema,
  /** How they know the applicant. */
  capacity: words(200, referenceMessages.knowsTooLong),
  /** What the project is, for the page their link opens. The email never has it. */
  project: words(MAX_REFERENCE_PROJECT, referenceMessages.projectTooLong).optional(),
  /**
   * Who the applicant named, where that is who is asked. A corrected address
   * is kept on the name too. With another name and another address, it is
   * someone the applicant did not name.
   */
  namedRefereeId: idSchema.optional(),
  /**
   * Whoever asks has told the applicant. Needed for someone the applicant did
   * not name, for someone they asked to hear about first, and for an address
   * they did not give.
   */
  applicantTold: z.boolean().optional(),
});

export type AskRefereeInput = z.infer<typeof askRefereeInputSchema>;

const triage = {
  audience: 'console',
  module: 'grants',
  scope: 'tenant',
  permission: 'grants.applications.triage',
} as const;
const list = '/console/submissions/:submissionId/references';
const ofSubmission = z.strictObject({ submissionId: idSchema });
const ofReference = z.strictObject({ submissionId: idSchema, referenceId: idSchema });

export const listApplicantReferences = defineRoute({
  ...triage,
  method: 'GET',
  path: list,
  params: ofSubmission,
  summary: "Read an application's references, recording the read",
  responses: { 200: applicantReferenceListSchema },
});

export const askReferee = defineRoute({
  ...triage,
  method: 'POST',
  idempotent: true,
  path: list,
  params: ofSubmission,
  summary: 'Email someone a link to give an applicant a reference',
  body: askRefereeInputSchema,
  responses: { 201: applicantReferenceListSchema },
});

export const askRefereeAgain = defineRoute({
  ...triage,
  method: 'POST',
  path: `${list}/:referenceId/link`,
  params: ofReference,
  summary: 'Email a referee a new link, which ends the one before',
  responses: { 200: applicantReferenceListSchema },
});

export const removeApplicantReference = defineRoute({
  ...triage,
  method: 'DELETE',
  path: `${list}/:referenceId`,
  params: ofReference,
  summary: 'Remove a reference, what it says and who gave it',
  responses: { 200: applicantReferenceListSchema },
});

export const removeNamedReferee = defineRoute({
  ...triage,
  method: 'DELETE',
  path: '/console/submissions/:submissionId/referees/:refereeId',
  params: z.strictObject({ submissionId: idSchema, refereeId: idSchema }),
  summary: 'Take out someone an applicant named, whom nobody has asked',
  responses: { 200: applicantReferenceListSchema },
});

const manage = { ...triage, permission: 'grants.programmes.manage' } as const;

export const getReferenceQuestions = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/reference-questions',
  summary: 'Read what a referee is asked about an applicant',
  responses: { 200: referenceQuestionsSchema },
});

export const setReferenceQuestions = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/reference-questions',
  summary: 'Set what a referee is asked about an applicant, from the next one asked',
  body: referenceQuestionsInputSchema,
  responses: { 200: referenceQuestionsSchema },
});

const mine = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
} as const;
const ofApplication = z.strictObject({ applicationId: idSchema });

export const getMyReferees = defineRoute({
  ...mine,
  method: 'GET',
  path: '/portal/applications/:applicationId/referees',
  params: ofApplication,
  summary: 'Read who the applicant has named to give a reference',
  responses: { 200: myRefereesSchema },
});

export const nameReferee = defineRoute({
  ...mine,
  method: 'POST',
  path: '/portal/applications/:applicationId/referees',
  params: ofApplication,
  summary: 'Name someone who can give a reference, which emails nobody',
  body: nameRefereeInputSchema,
  responses: { 200: myRefereesSchema },
});

export const removeReferee = defineRoute({
  ...mine,
  method: 'DELETE',
  path: '/portal/applications/:applicationId/referees/:refereeId',
  params: z.strictObject({ applicationId: idSchema, refereeId: idSchema }),
  summary: 'Take out a referee nobody has asked yet',
  responses: { 200: myRefereesSchema },
});

export const applicantReferenceRoutes = {
  listApplicantReferences,
  askReferee,
  askRefereeAgain,
  removeApplicantReference,
  removeNamedReferee,
  getReferenceQuestions,
  setReferenceQuestions,
  getMyReferees,
  nameReferee,
  removeReferee,
} as const;

// The referee's own page.

const refereeKey = z.string().max(200);
/**
 * Whose page the link was opened on: the first part of the page's address. It chooses nothing,
 * since the key alone says where to look. The two have to agree.
 */
const refereePage = z.string().max(100);

/** What the page shows whoever holds the link. */
export const applicantRefereePageSchema = z.strictObject({
  organisation: z.string(),
  referee: z.string(),
  applicant: z.string(),
  programme: z.string(),
  /** Whether the applicant gave their name, or the organisation chose to ask. */
  named: z.boolean(),
  /** What the organisation says of the project. Empty where it says nothing. */
  project: z.string(),
  linkEndsAt: z.iso.datetime(),
  timeZone: z.string(),
  questions: z.array(z.string()),
});

export type ApplicantRefereePage = z.infer<typeof applicantRefereePageSchema>;

const answer = z
  .string()
  .overwrite((value) => value.replace(/\r\n?/g, '\n'))
  .trim()
  .refine((value) => value.length <= MAX_REFEREE_ANSWER, {
    ...inOurWords(referenceMessages.answerTooLong),
    abort: true,
  })
  .refine((value) => !HIDDEN_IN_TEXT.test(value), inOurWords(referenceMessages.hidden));

/** One answer to each question the page showed, in its order. An empty one was left out. */
export const giveApplicantReferenceSchema = z.strictObject({
  key: refereeKey,
  openedOn: refereePage,
  answers: z
    .array(answer)
    .min(1)
    .max(MAX_REFERENCE_QUESTIONS)
    .refine(
      (answers) => answers.some((given) => given !== ''),
      inOurWords(referenceMessages.oneAnswer),
    ),
});

export type GiveApplicantReference = z.infer<typeof giveApplicantReferenceSchema>;

const holder = z.strictObject({ key: refereeKey, openedOn: refereePage });

const open = {
  audience: 'public',
  module: 'grants',
  permission: null,
  scope: null,
  method: 'POST',
} as const;

export const readApplicantRefereePage = defineRoute({
  ...open,
  path: '/public/applicant-references/page',
  summary: 'Read what a referee is asked about an applicant, the key from their link in the body',
  body: holder,
  responses: { 200: applicantRefereePageSchema },
});

export const giveApplicantReference = defineRoute({
  ...open,
  path: '/public/applicant-references/answers',
  summary: 'Give an applicant a reference, once, with the key from a link',
  body: giveApplicantReferenceSchema,
  responses: { 200: z.strictObject({ given: z.literal(true) }) },
});

export const declineApplicantReference = defineRoute({
  ...open,
  path: '/public/applicant-references/refusal',
  summary: 'Say that a referee cannot give an applicant a reference, with the key from their link',
  body: holder,
  responses: { 200: z.strictObject({ declined: z.literal(true) }) },
});

/** Every route with no permission here, for the API's checks and review. */
export const publicApplicantReferenceRoutes = {
  readApplicantRefereePage,
  giveApplicantReference,
  declineApplicantReference,
} as const;
