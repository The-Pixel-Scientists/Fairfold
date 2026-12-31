// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A case: who it is about, where it has got to, who is on it, and
// everything done about it (ADR 0081). Each view is read only by someone on
// the case, and each read is audited.

import { idSchema } from '@pixel-scientists/domain';
import { projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { fileViewSchema } from '@pixel-scientists/domain/files';
import { answersSchema, formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { restrictionReasons } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { caseMessages, says } from './messages.ts';
import {
  choice,
  chosen,
  codeSchema,
  cursorSchema,
  dateSchema,
  day,
  line,
  moment,
  optionalLine,
  paragraphs,
  personSchema,
  picked,
  text,
  timestampSchema,
  whole,
} from './schemas.ts';

export const PAGE_SIZE = 25;

/** Where a case has got to. The steps are fixed, since the figures are made of them. */
export const caseStates = ['referred', 'waiting', 'open', 'closed', 'declined'] as const;

export type CaseState = (typeof caseStates)[number];

/** Where a case may go next from each. Closing is its own form. */
export const nextStates: Readonly<Record<CaseState, readonly CaseState[]>> = {
  referred: ['waiting', 'open', 'declined'],
  waiting: ['open', 'declined'],
  open: ['waiting'],
  closed: ['open'],
  declined: ['referred'],
};

/** Whether anyone may still add to a case. */
export const isLive = (state: CaseState): boolean => state !== 'closed' && state !== 'declined';

export const goalStates = ['active', 'met', 'partly_met', 'not_met', 'dropped'] as const;

export type GoalState = (typeof goalStates)[number];

export const flagLevels = ['note', 'caution', 'serious'] as const;

export type FlagLevel = (typeof flagLevels)[number];

export const appointmentStates = ['booked', 'attended', 'missed', 'cancelled'] as const;

export type AppointmentState = (typeof appointmentStates)[number];

export const outcomeResults = ['reached', 'partly', 'not_reached'] as const;

export type OutcomeResult = (typeof outcomeResults)[number];

/** Why a copy is withheld (Data Protection Act 2018, schedules 2 and 3), in short codes. */
export const copyExemptions = [
  'serious_harm',
  'about_others',
  'crime',
  'legal_advice',
  'other',
] as const;

export type CopyExemption = (typeof copyExemptions)[number];

// ------------------------------------------------------------------- lists

/** The address of the new referral form, for one taken in from a form response. */
export const takeInQuerySchema = z.strictObject({ response: idSchema.optional() });

/** What a list and a page both show at the top. */
export const caseSummarySchema = z.strictObject({
  id: idSchema,
  /** What people say instead of a name. */
  reference: z.string(),
  /** Their name as it is best said; empty once the case is erased. */
  clientName: z.string(),
  service: personSchema,
  state: z.enum(caseStates),
  priority: codeSchema,
  referredOn: dateSchema,
  /** Whose caseload it is in. */
  assigned: z.array(z.string()),
  /** The most serious concern open on it, or null. */
  flag: z.enum(flagLevels).nullable(),
  lastContactAt: timestampSchema.nullable(),
  nextAppointmentAt: timestampSchema.nullable(),
  reviewOn: dateSchema.nullable(),
  /** Past one of the service's own limits: waiting, out of touch, or due a review. */
  late: z.boolean(),
  restricted: z.boolean(),
  erased: z.boolean(),
});

export type CaseSummary = z.infer<typeof caseSummarySchema>;

export const casePageSchema = z.strictObject({
  cases: z.array(caseSummarySchema),
  /** How many the same choices find, of the cases the member can open. */
  total: z.int().min(0),
  nextCursor: cursorSchema.nullable(),
});

export type CasePage = z.infer<typeof casePageSchema>;

export const caseViews = ['mine', 'all'] as const;

export const caseAttention = ['late', 'flagged', 'nobody', 'review'] as const;

export type CaseAttention = (typeof caseAttention)[number];

export const caseQuerySchema = z.strictObject({
  /** `mine` for the member's caseload; `all` for every case they can open. */
  view: z.enum(caseViews).optional(),
  state: z.enum(caseStates).optional(),
  serviceId: idSchema.optional(),
  priority: codeSchema.optional(),
  /** A narrower question: late, with a serious concern, with nobody on it, or due a review. */
  only: z.enum(caseAttention).optional(),
  /** A reference, or part of a name. */
  q: z.string().trim().max(100).optional(),
  sort: z.enum(['newest', 'oldest', 'name']).optional(),
  cursor: cursorSchema.optional(),
});

export type CaseQuery = z.infer<typeof caseQuerySchema>;

// ------------------------------------------------------------- the page

export const clientSchema = z.strictObject({
  id: idSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  givenName: z.string(),
  familyName: z.string(),
  knownAs: z.string(),
  pronouns: z.string(),
  bornOn: dateSchema.nullable(),
  email: z.string(),
  /** Whether they agreed to be emailed reminders of their appointments at that address. */
  emailReminders: z.boolean(),
  phone: z.string(),
  address: z.string(),
  language: z.string(),
  contactAdvice: z.string(),
  emergencyContact: z.string(),
  /** The same person in CRM, for a member who can read both. */
  person: personSchema.nullable(),
  /** Their other cases that the member can open. */
  otherCases: z.array(
    z.strictObject({
      id: idSchema,
      reference: z.string(),
      service: z.string(),
      state: z.enum(caseStates),
    }),
  ),
});

export type CaseClient = z.infer<typeof clientSchema>;

/** One person or team on a case. `assigned` puts it in their caseload. */
export const onCaseSchema = z.strictObject({
  id: idSchema,
  kind: z.enum(['assigned', 'named']),
  member: personSchema.nullable(),
  team: personSchema.nullable(),
  /** The people a team brings, so it is plain who can open the case. */
  through: z.array(z.string().nullable()),
  since: timestampSchema,
});

export type OnCase = z.infer<typeof onCaseSchema>;

export const actionSchema = z.strictObject({
  id: idSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  title: z.string(),
  doneBy: z.enum(['staff', 'client', 'other']),
  member: personSchema.nullable(),
  otherName: z.string(),
  dueOn: dateSchema.nullable(),
  doneOn: dateSchema.nullable(),
});

export type CaseAction = z.infer<typeof actionSchema>;

export const goalSchema = z.strictObject({
  id: idSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  title: z.string(),
  detail: z.string(),
  state: z.enum(goalStates),
  dueOn: dateSchema.nullable(),
  endedOn: dateSchema.nullable(),
  actions: z.array(actionSchema),
});

export type CaseGoal = z.infer<typeof goalSchema>;

export const noteSchema = z.strictObject({
  id: idSchema,
  kind: codeSchema,
  happenedAt: timestampSchema,
  minutes: z.int().nullable(),
  body: z.string(),
  withClient: z.boolean(),
  /** Whether it names somebody else, so a copy of the case is read with care. */
  namesOthers: z.boolean(),
  /** The note it corrects, and the note that corrects it. */
  correctsId: idSchema.nullable(),
  correctedById: idSchema.nullable(),
  writtenAt: timestampSchema,
  writtenBy: personSchema,
});

export type CaseNote = z.infer<typeof noteSchema>;

export const appointmentSchema = z.strictObject({
  id: idSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  kind: codeSchema,
  startsAt: timestampSchema,
  minutes: z.int(),
  place: z.string(),
  member: personSchema,
  note: z.string(),
  state: z.enum(appointmentStates),
  /** The last reminder emailed to them, or still being sent. `startsAt` is the time it gave them. */
  reminder: z
    .strictObject({
      state: z.enum(['waiting', 'sent', 'failed']),
      startsAt: timestampSchema,
      at: timestampSchema,
    })
    .nullable(),
});

export type CaseAppointment = z.infer<typeof appointmentSchema>;

export const flagSchema = z.strictObject({
  id: idSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  kind: codeSchema,
  level: z.enum(flagLevels),
  detail: z.string(),
  reviewOn: dateSchema.nullable(),
  raisedAt: timestampSchema,
  raisedBy: personSchema,
  endedOn: dateSchema.nullable(),
  endedBy: personSchema.nullable(),
  endNote: z.string(),
  /** What it said before each change, the latest first, and who changed it then. */
  earlier: z.array(
    z.strictObject({
      id: idSchema,
      kind: codeSchema,
      level: z.enum(flagLevels),
      detail: z.string(),
      reviewOn: dateSchema.nullable(),
      changedAt: timestampSchema,
      changedBy: personSchema,
    }),
  ),
});

export type CaseFlag = z.infer<typeof flagSchema>;

export const documentSchema = z.strictObject({
  id: idSchema,
  title: z.string(),
  kind: codeSchema,
  file: fileViewSchema.nullable(),
  addedAt: timestampSchema,
  addedBy: personSchema,
});

export type CaseDocument = z.infer<typeof documentSchema>;

export const assessmentSummarySchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  version: z.int(),
  doneOn: dateSchema,
  finishedAt: timestampSchema.nullable(),
  by: personSchema,
});

export type AssessmentSummary = z.infer<typeof assessmentSummarySchema>;

export const caseOutcomeSchema = z.strictObject({
  outcomeId: idSchema,
  name: z.string(),
  result: z.enum(outcomeResults),
  note: z.string(),
});

export type CaseOutcome = z.infer<typeof caseOutcomeSchema>;

/** How a case had ended before it was opened again. */
export const earlierClosingSchema = z.strictObject({
  id: idSchema,
  closedOn: dateSchema,
  /** Null where it was not kept. */
  reason: codeSchema.nullable(),
  summary: z.string(),
  outcomes: z.array(caseOutcomeSchema),
});

export type EarlierClosing = z.infer<typeof earlierClosingSchema>;

export const copyRequestSchema = z.strictObject({
  id: idSchema,
  dueOn: dateSchema,
  state: z.enum(['waiting', 'released', 'withheld', 'erased']),
  exemption: z.enum(copyExemptions).nullable(),
  decidedAt: timestampSchema.nullable(),
  decidedBy: personSchema.nullable(),
});

export type CopyRequest = z.infer<typeof copyRequestSchema>;

/** Everything on a case but its notes, answers and history, which are read a page at a time. */
export const caseSchema = caseSummarySchema.extend({
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  client: clientSchema.nullable(),
  /** How many days before an appointment the service emails a client who agreed, or null for never. */
  reminderDays: z.int().nullable(),
  reason: z.string(),
  source: codeSchema,
  referrer: z.string(),
  referrerContact: z.string(),
  /** The partner organisation that referred them, for a member who can read CRM. */
  referrerOrganisation: personSchema.nullable(),
  fromForm: z.boolean(),
  openedOn: dateSchema.nullable(),
  closedOn: dateSchema.nullable(),
  endReason: codeSchema.nullable(),
  endSummary: z.string(),
  restrictionReason: z.enum(restrictionReasons).nullable(),
  on: z.array(onCaseSchema),
  goals: z.array(goalSchema),
  appointments: z.array(appointmentSchema),
  flags: z.array(flagSchema),
  documents: z.array(documentSchema),
  assessments: z.array(assessmentSummarySchema),
  outcomes: z.array(caseOutcomeSchema),
  /** The latest first. */
  earlierClosings: z.array(earlierClosingSchema),
  copyRequests: z.array(copyRequestSchema),
  noteCount: z.int().min(0),
  /** When the member's emergency access ends, if that is how they are reading this. */
  emergencyUntil: timestampSchema.nullable(),
  /** What the member may do, on this case as it is now. */
  can: z.strictObject({
    work: z.boolean(),
    allocate: z.boolean(),
    restrict: z.boolean(),
  }),
});

export type Case = z.infer<typeof caseSchema>;

// ------------------------------------------------------------------ inputs

const pastDate = (message: Parameters<typeof day>[0]) => day(message);

const clientBoxes = z.strictObject({
  givenName: line(100, caseMessages.givenName),
  familyName: optionalLine(100),
  knownAs: optionalLine(100),
  pronouns: optionalLine(40),
  bornOn: pastDate(caseMessages.bornOn).nullable(),
  email: optionalLine(254).refine(
    (value) => value === '' || z.email().safeParse(value).success,
    says(caseMessages.email),
  ),
  emailReminders: z.boolean(),
  phone: optionalLine(40),
  address: paragraphs(500),
  language: optionalLine(100),
  contactAdvice: paragraphs(1000),
  emergencyContact: paragraphs(500),
  /** Left out to keep what is there: a member who cannot read CRM cannot see the link. */
  personId: idSchema.nullable().optional(),
});

export const clientInputSchema = clientBoxes.refine(
  ({ email, emailReminders }) => !emailReminders || email !== '',
  { ...says(caseMessages.remindersEmail), path: ['email'] },
);

export type ClientInput = z.infer<typeof clientInputSchema>;

const referral = {
  priority: chosen(caseMessages.priority),
  source: chosen(caseMessages.source),
  reason: text(5000, caseMessages.reason),
  referrer: optionalLine(200),
  referrerContact: optionalLine(254),
  /** Left out to keep what is there. */
  referrerOrganisationId: idSchema.nullable().optional(),
};

export const caseInputSchema = z
  .strictObject({
    /** Someone already in Case Management, from a case the member can open. */
    clientId: idSchema.nullable(),
    /** Or somebody new. */
    client: clientInputSchema.nullable(),
    serviceId: picked(caseMessages.service),
    referredOn: day(caseMessages.referredOn),
    ...referral,
    /** The form response it is taken in from. */
    formResponseId: idSchema.nullable(),
  })
  .refine(({ clientId, client }) => (clientId === null) !== (client === null), {
    ...says(caseMessages.who),
    path: ['client'],
  });

export type CaseInput = z.infer<typeof caseInputSchema>;

/** The date of the referral is not here: the figures are counted from it. */
export const caseDetailsInputSchema = z.strictObject({
  ...referral,
  reviewOn: day(caseMessages.dueOn).nullable(),
});

export type CaseDetailsInput = z.infer<typeof caseDetailsInputSchema>;

export const caseMoveInputSchema = z.strictObject({
  to: choice(['referred', 'waiting', 'open', 'declined'], caseMessages.decision),
  on: day(caseMessages.dueOn),
  /** Why, when it is declined. */
  reason: codeSchema.nullable(),
});

export type CaseMoveInput = z.infer<typeof caseMoveInputSchema>;

export const caseCloseInputSchema = z.strictObject({
  on: day(caseMessages.endOn),
  reason: chosen(caseMessages.endReason),
  summary: text(5000, caseMessages.summary),
  /** One for each outcome of the service's framework, or none where it has no framework. */
  outcomes: z
    .array(
      z.strictObject({
        outcomeId: idSchema,
        result: choice(outcomeResults, caseMessages.result),
        note: paragraphs(1000),
      }),
    )
    .max(50),
});

export type CaseCloseInput = z.infer<typeof caseCloseInputSchema>;

export const caseTransferInputSchema = z.strictObject({
  serviceId: picked(caseMessages.service),
});

export type CaseTransferInput = z.infer<typeof caseTransferInputSchema>;

export const onCaseInputSchema = z
  .strictObject({
    kind: z.enum(['assigned', 'named']),
    memberId: idSchema.nullable(),
    teamId: idSchema.nullable(),
  })
  .refine(({ memberId, teamId }) => (memberId === null) !== (teamId === null), {
    ...says(caseMessages.person),
    path: ['memberId'],
  });

export type OnCaseInput = z.infer<typeof onCaseInputSchema>;

export const restrictionInputSchema = z.strictObject({
  restricted: z.boolean(),
  reason: choice(restrictionReasons, caseMessages.restrictReason),
});

export type RestrictionInput = z.infer<typeof restrictionInputSchema>;

export const noteInputSchema = z.strictObject({
  kind: chosen(caseMessages.contactKind),
  happenedAt: moment(caseMessages.happenedAt),
  minutes: whole(1, 1440, caseMessages.minutes).nullable(),
  body: text(20_000, caseMessages.note),
  withClient: z.boolean(),
  namesOthers: z.boolean(),
  correctsId: idSchema.nullable(),
});

export type NoteInput = z.infer<typeof noteInputSchema>;

export const goalInputSchema = z.strictObject({
  title: line(200, caseMessages.goal),
  detail: paragraphs(2000),
  state: choice(goalStates, caseMessages.goalState),
  dueOn: day(caseMessages.dueOn).nullable(),
});

export type GoalInput = z.infer<typeof goalInputSchema>;

export const actionInputSchema = z
  .strictObject({
    title: line(200, caseMessages.action),
    doneBy: choice(['staff', 'client', 'other'], caseMessages.doneBy),
    memberId: idSchema.nullable(),
    otherName: optionalLine(100),
    dueOn: day(caseMessages.dueOn).nullable(),
    doneOn: day(caseMessages.dueOn).nullable(),
  })
  .refine(({ doneBy, memberId }) => (doneBy === 'staff') === (memberId !== null), {
    ...says(caseMessages.staff),
    path: ['memberId'],
  })
  .refine(({ doneBy, otherName }) => (doneBy === 'other') === (otherName !== ''), {
    ...says(caseMessages.otherName),
    path: ['otherName'],
  });

export type ActionInput = z.infer<typeof actionInputSchema>;

export const appointmentInputSchema = z.strictObject({
  kind: chosen(caseMessages.appointmentKind),
  startsAt: moment(caseMessages.startsAt),
  minutes: whole(5, 1440, caseMessages.length),
  place: optionalLine(200),
  memberId: picked(caseMessages.staff),
  note: paragraphs(2000),
  state: z.enum(appointmentStates),
});

export type AppointmentInput = z.infer<typeof appointmentInputSchema>;

export const flagInputSchema = z.strictObject({
  kind: chosen(caseMessages.flagKind),
  level: choice(flagLevels, caseMessages.level),
  detail: text(2000, caseMessages.flagDetail),
  reviewOn: day(caseMessages.dueOn).nullable(),
});

export type FlagInput = z.infer<typeof flagInputSchema>;

export const flagEndInputSchema = z.strictObject({ note: text(1000, caseMessages.flagEnd) });

export type FlagEndInput = z.infer<typeof flagEndInputSchema>;

export const documentInputSchema = z.strictObject({
  fileId: idSchema,
  title: line(200, caseMessages.documentTitle),
  kind: chosen(caseMessages.documentKind),
});

export type DocumentInput = z.infer<typeof documentInputSchema>;

export const assessmentSchema = assessmentSummarySchema.extend({
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  definition: formDefinitionSchema,
  /** Read as the person who filled it in reads it: whoever is on the case works from all of it. */
  answers: projectedAnswersSchemas.respondent,
});

export type Assessment = z.infer<typeof assessmentSchema>;

export const assessmentStartInputSchema = z.strictObject({
  formId: picked(caseMessages.assessmentForm),
  doneOn: day(caseMessages.assessedOn),
});

export type AssessmentStartInput = z.infer<typeof assessmentStartInputSchema>;

export const assessmentSaveInputSchema = z.strictObject({
  doneOn: day(caseMessages.assessedOn),
  answers: answersSchema,
  /** A finished assessment never changes. */
  finish: z.boolean(),
});

export type AssessmentSaveInput = z.infer<typeof assessmentSaveInputSchema>;

export const copyDecisionInputSchema = z
  .strictObject({
    release: z.boolean(),
    exemption: choice(copyExemptions, caseMessages.exemption).nullable(),
  })
  .refine(({ release, exemption }) => release === (exemption === null), {
    ...says(caseMessages.exemption),
    path: ['exemption'],
  });

export type CopyDecisionInput = z.infer<typeof copyDecisionInputSchema>;

export const eraseInputSchema = z.strictObject({
  confirm: z.boolean().refine((value) => value, says(caseMessages.confirmErase)),
});

export const notePageSchema = z.strictObject({
  notes: z.array(noteSchema),
  nextCursor: cursorSchema.nullable(),
});

export type NotePage = z.infer<typeof notePageSchema>;

/** Everything held on a case, to be read before it is given to the person. */
export const caseCopySchema = z.strictObject({
  case: caseSchema,
  notes: z.array(noteSchema),
  assessments: z.array(assessmentSchema),
  madeAt: timestampSchema,
});

export type CaseCopy = z.infer<typeof caseCopySchema>;

// ----------------------------------------------------------- choices

/** What the forms offer: the organisation's own lists, services, people and teams. */
export const caseOptionsSchema = z.strictObject({
  services: z.array(
    personSchema.extend({
      /** The outcomes a case is closed against; empty for none. */
      outcomes: z.array(personSchema),
      waitDays: z.int(),
      contactDays: z.int(),
      reviewDays: z.int(),
    }),
  ),
  members: z.array(personSchema),
  teams: z.array(personSchema),
  assessmentForms: z.array(personSchema),
});

export type CaseOptions = z.infer<typeof caseOptionsSchema>;

/** A form response waiting for someone to take it in as a referral. */
export const waitingResponseSchema = z.strictObject({
  id: idSchema,
  service: personSchema,
  submittedAt: timestampSchema,
  /** What the answers put in each box, for a person to check before anything is saved. */
  boxes: z.strictObject({
    givenName: z.string(),
    familyName: z.string(),
    email: z.string(),
    phone: z.string(),
    reason: z.string(),
    referrer: z.string(),
  }),
});

export type WaitingResponse = z.infer<typeof waitingResponseSchema>;

export const waitingResponsesSchema = z.strictObject({
  responses: z.array(waitingResponseSchema),
  /** More are waiting than one page shows. */
  more: z.boolean(),
  /** False when no service's form sends its referrals to this member. */
  takesAny: z.boolean(),
});

export type WaitingResponses = z.infer<typeof waitingResponsesSchema>;

export const clientChoicesSchema = z.strictObject({
  clients: z.array(
    z.strictObject({
      id: idSchema,
      name: z.string(),
      bornOn: dateSchema.nullable(),
      /** The newest of their cases that the member can open. */
      reference: z.string(),
    }),
  ),
});

export type ClientChoices = z.infer<typeof clientChoicesSchema>;

/** Asking whether there is a restricted case, by a safeguarding lead who may then open it in an emergency. */
export const lookUpInputSchema = z
  .strictObject({
    /** `K7F-2QM`. */
    reference: optionalLine(20),
    /** The whole name, as first and family name. */
    name: optionalLine(201),
    bornOn: day(caseMessages.bornOn).nullable(),
  })
  .refine(({ reference, name }) => (reference === '') !== (name === ''), {
    ...says(caseMessages.lookUp),
    path: ['reference'],
  });

export type LookUpInput = z.infer<typeof lookUpInputSchema>;

/** That a case exists and which service has it. Never what it is about. */
export const lookUpSchema = z.strictObject({
  cases: z.array(
    z.strictObject({
      id: idSchema,
      reference: z.string(),
      service: z.string(),
      state: z.enum(caseStates),
    }),
  ),
});

export type LookUp = z.infer<typeof lookUpSchema>;
