// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation sets Case Management up (ADR 0081): its lists, its
// services, and the assessments it designs. The lists below ship as a
// start. A code stays with every case that used it, so an item is renamed or
// put away, never deleted.

import { idSchema } from '@pixel-scientists/domain';
import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { z } from 'zod';

import { caseMessages, says } from './messages.ts';
import { MAX_REMINDER_DAYS } from './reminders.ts';
import {
  choice,
  codeSchema,
  line,
  optionalLine,
  paragraphs,
  personSchema,
  timestampSchema,
  whole,
} from './schemas.ts';

export const MAX_LIST_ITEMS = 40;

/** Each list, in the order the settings page shows them. */
export const caseListNames = [
  'priorities',
  'sources',
  'contactKinds',
  'appointmentKinds',
  'flagKinds',
  'documentKinds',
  'endReasons',
  'declineReasons',
] as const;

export type CaseListName = (typeof caseListNames)[number];

export const listItemSchema = z.strictObject({
  code: codeSchema,
  label: line(80, caseMessages.label),
  /** False once it is put away: kept on old cases, not offered on new ones. */
  inUse: z.boolean(),
});

export type CaseListItem = z.infer<typeof listItemSchema>;

const listSchema = z
  .array(listItemSchema)
  .min(1)
  .max(MAX_LIST_ITEMS)
  .refine(
    (items) => new Set(items.map(({ code }) => code)).size === items.length,
    says(caseMessages.listedOnce),
  )
  .refine((items) => items.some(({ inUse }) => inUse), says(caseMessages.listLength));

export const caseListsSchema = z.strictObject({
  priorities: listSchema,
  sources: listSchema,
  contactKinds: listSchema,
  appointmentKinds: listSchema,
  flagKinds: listSchema,
  documentKinds: listSchema,
  endReasons: listSchema,
  declineReasons: listSchema,
});

export type CaseLists = z.infer<typeof caseListsSchema>;

const items = (entries: Readonly<Record<string, string>>): CaseListItem[] =>
  Object.entries(entries).map(([code, label]) => ({ code, label, inUse: true }));

/** What ships, until an organisation changes its own. */
export const defaultCaseLists: CaseLists = {
  priorities: items({ low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' }),
  sources: items({
    self: 'Asked for help themselves',
    family: 'Family or friend',
    partner: 'Partner organisation',
    health: 'Health service',
    council: 'Council',
    school: 'School or college',
    police: 'Police or probation',
    our_team: 'Someone in our team',
    website: 'Form on our website',
    other: 'Somewhere else',
  }),
  contactKinds: items({
    meeting: 'Meeting in person',
    visit: 'Visit to them',
    phone: 'Phone call',
    video: 'Video call',
    message: 'Email or message',
    letter: 'Letter',
    attempted: 'Tried to reach them',
    other_agency: 'Spoke to another organisation',
    note: 'Note',
  }),
  appointmentKinds: items({
    first: 'First meeting',
    support: 'Support session',
    review: 'Review',
    visit: 'Visit to them',
    group: 'Group session',
  }),
  flagKinds: items({
    safeguarding_child: 'Safeguarding a child',
    safeguarding_adult: 'Safeguarding an adult',
    self_harm: 'Risk of self-harm',
    from_others: 'At risk from someone else',
    to_others: 'Risk to staff or others',
    health: 'Health or medication',
    contact: 'Unsafe to contact in some ways',
    access: 'Access needs',
  }),
  documentKinds: items({
    consent: 'Consent form',
    letter: 'Letter',
    identity: 'Proof of identity',
    report: 'Report',
    photo: 'Photo',
    other: 'Something else',
  }),
  endReasons: items({
    done: 'Got the help they wanted',
    chose_to_stop: 'Chose to stop',
    lost_touch: 'Lost touch',
    moved_away: 'Moved away',
    passed_on: 'Passed on to another service',
    died: 'Died',
    other: 'Another reason',
  }),
  declineReasons: items({
    not_right: 'Not the right service for them',
    no_room: 'No room to take them on',
    outside_area: 'Outside our area',
    did_not_agree: 'They did not agree to it',
    no_answer: 'Could not reach them',
    repeated: 'Already being helped',
    other: 'Another reason',
  }),
};

export const caseSettingsSchema = z.strictObject({
  lists: caseListsSchema,
  updatedAt: timestampSchema.nullable(),
});

export type CaseSettings = z.infer<typeof caseSettingsSchema>;

export const caseSettingsInputSchema = z.strictObject({ lists: caseListsSchema });

export type CaseSettingsInput = z.infer<typeof caseSettingsInputSchema>;

/**
 * Who can open a new case of a service. `people_on_it`: the people and teams
 * put on it, and nobody else. `everyone`: everyone who works on cases, until
 * someone restricts it.
 */
export const opensTo = ['people_on_it', 'everyone'] as const;

export type OpensTo = (typeof opensTo)[number];

/** The boxes a public form's answers can fill on a referral, by question id. */
export const formBoxes = [
  'givenName',
  'familyName',
  'email',
  'phone',
  'reason',
  'referrer',
] as const;

export type FormBox = (typeof formBoxes)[number];

const questionIdSchema = z.string().regex(/^f_[a-z0-9]{1,32}$/);

const formFieldsSchema = z.strictObject({
  givenName: questionIdSchema.nullable(),
  familyName: questionIdSchema.nullable(),
  email: questionIdSchema.nullable(),
  phone: questionIdSchema.nullable(),
  reason: questionIdSchema.nullable(),
  referrer: questionIdSchema.nullable(),
});

export type FormFields = z.infer<typeof formFieldsSchema>;

export const noFormFields: FormFields = {
  givenName: null,
  familyName: null,
  email: null,
  phone: null,
  reason: null,
  referrer: null,
};

export const serviceSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  description: z.string(),
  opensTo: z.enum(opensTo),
  intakeTeam: personSchema.nullable(),
  /** How many people are in the intake team now. None means new cases reach nobody but whoever adds them. */
  intakeCount: z.int().min(0),
  waitDays: z.int(),
  contactDays: z.int(),
  reviewDays: z.int(),
  keepMonths: z.int(),
  /** How many days before an appointment it emails the clients who agreed, or null for never. */
  reminderDays: z.int().nullable(),
  framework: personSchema.nullable(),
  form: personSchema.nullable(),
  formFields: formFieldsSchema,
  inUse: z.boolean(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type CaseService = z.infer<typeof serviceSchema>;

export const serviceListSchema = z.strictObject({ services: z.array(serviceSchema) });

export const serviceInputSchema = z
  .strictObject({
    name: line(100, caseMessages.serviceName),
    description: paragraphs(2000),
    opensTo: choice(opensTo, caseMessages.intakeTeam),
    intakeTeamId: idSchema.nullable(),
    /** The longest anyone should wait to start, and go without contact or a review. */
    waitDays: whole(1, 730, caseMessages.waitDays),
    contactDays: whole(1, 365, caseMessages.contactDays),
    reviewDays: whole(1, 730, caseMessages.reviewDays),
    /** How long after closing a case is kept before it is erased. */
    keepMonths: whole(1, 1200, caseMessages.keepMonths),
    reminderDays: whole(1, MAX_REMINDER_DAYS, caseMessages.reminderDays).nullable(),
    frameworkId: idSchema.nullable(),
    formId: idSchema.nullable(),
    formFields: formFieldsSchema,
    inUse: z.boolean(),
  })
  .refine(({ opensTo: who, intakeTeamId }) => who === 'everyone' || intakeTeamId !== null, {
    ...says(caseMessages.intakeTeam),
    path: ['intakeTeamId'],
  });

export type ServiceInput = z.infer<typeof serviceInputSchema>;

/** What the settings pages offer. A tool that is off, or that the member cannot read, offers none. */
export const setUpChoicesSchema = z.strictObject({
  teams: z.array(personSchema.extend({ count: z.int().min(0) })),
  frameworks: z.array(personSchema),
  forms: z.array(
    personSchema.extend({
      questions: z.array(z.strictObject({ id: questionIdSchema, label: z.string() })),
    }),
  ),
});

export type SetUpChoices = z.infer<typeof setUpChoicesSchema>;

export const assessmentFormSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  purpose: z.string(),
  inUse: z.boolean(),
  /** The version new assessments use, or null before the first is published. */
  version: z.int().nullable(),
  publishedAt: timestampSchema.nullable(),
  hasDraft: z.boolean(),
  /** When its name, purpose or whether it is in use last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type AssessmentForm = z.infer<typeof assessmentFormSchema>;

export const assessmentFormListSchema = z.strictObject({ forms: z.array(assessmentFormSchema) });

export const assessmentFormInputSchema = z.strictObject({
  name: line(100, caseMessages.assessmentName),
  purpose: optionalLine(300),
  inUse: z.boolean(),
});

export type AssessmentFormInput = z.infer<typeof assessmentFormInputSchema>;

export const assessmentDesignSchema = assessmentFormSchema.extend({
  /** The draft where there is one, otherwise the published version. */
  definition: formDefinitionSchema,
  /** When those questions last changed, which saving a draft sends back (ADR 0089). */
  definitionUpdatedAt: timestampSchema,
});

export type AssessmentDesign = z.infer<typeof assessmentDesignSchema>;

export const assessmentDraftInputSchema = z.strictObject({ definition: formDefinitionSchema });

export type AssessmentDraftInput = z.infer<typeof assessmentDraftInputSchema>;
