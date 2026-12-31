// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Members, the people who look after an organisation's membership, their
// terms and their applications. A member's status is what someone decided;
// their standing also says where they are in their term. Nothing changes a
// status by itself: someone whose term ended long ago is listed for staff to
// lapse.

import { idSchema } from '@pixel-scientists/domain';
import { projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { attendanceStatuses } from '@pixel-scientists/engage/contracts';
import { z } from 'zod';

import { membershipMessages, says } from './messages.ts';
import {
  choice,
  countSchema,
  cursorSchema,
  daySchema,
  namedSchema,
  optionalLine,
  pageOf,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

export const memberStatuses = ['applying', 'member', 'lapsed', 'left', 'refused'] as const;

export type MemberStatus = (typeof memberStatuses)[number];

/**
 * Where someone stands. A member with no term yet is `unpaid`; one whose
 * term has ended is `late` for the organisation's days of grace, then `over`.
 */
export const standings = [
  'applying',
  'unpaid',
  'current',
  'late',
  'over',
  'lapsed',
  'left',
  'refused',
] as const;

export type Standing = (typeof standings)[number];

export const partyKinds = ['person', 'organisation'] as const;

export type PartyKind = (typeof partyKinds)[number];

/** Work on a member that their standing does not say. */
export const waitingFor = ['renewal', 'contact'] as const;

export const applicationKinds = ['join', 'change'] as const;

export const applicationStatuses = [
  'waiting',
  'asked',
  'accepted',
  'refused',
  'withdrawn',
] as const;

export type ApplicationStatus = (typeof applicationStatuses)[number];

export const sources = ['portal', 'staff'] as const;

export type Source = (typeof sources)[number];

export const MAX_BULK = 100;
export const MAX_CONTACTS = 10;
export const MAX_NOTE = 4000;
export const MAX_MESSAGE = 2000;
export const MAX_WORDS = 1000;

/** A person or an organisation, as the shared record names them. */
export const partySchema = z.object({
  id: idSchema,
  kind: z.enum(partyKinds),
  /** Null when the record has no name to show. */
  name: z.string().nullable(),
  /** False once they are erased or merged away. */
  current: z.boolean(),
});

export type Party = z.infer<typeof partySchema>;

/** A member named in another record. */
export const memberLabelSchema = z.object({
  id: idSchema,
  party: partySchema,
  number: z.string().nullable(),
});

export type MemberLabel = z.infer<typeof memberLabelSchema>;

const memberShape = {
  ...memberLabelSchema.shape,
  status: z.enum(memberStatuses),
  standing: z.enum(standings),
  grade: namedSchema,
  joinedOn: daySchema.nullable(),
  /** The last day of the latest term, or null for life or before the first. */
  endsOn: daySchema.nullable(),
  forLife: z.boolean(),
  owedMinor: countSchema,
  overdueMinor: countSchema,
};

export const memberSummarySchema = z.object(memberShape);

export type MemberSummary = z.infer<typeof memberSummarySchema>;

/** The words of a name are personal, so the search goes in the body and never in a URL. */
export const memberQuerySchema = z.strictObject({
  words: z.string().trim().max(100).optional(),
  grade: idSchema.optional(),
  standing: z.enum(standings).optional(),
  kind: z.enum(partyKinds).optional(),
  /** Only those who owe something. */
  owing: z.boolean().optional(),
  /**
   * Those someone should see to: `renewal` for a term that ends within the
   * organisation's time to renew, `contact` for a member organisation with
   * nobody to write to.
   */
  waiting: z.enum(waitingFor).optional(),
  cursor: cursorSchema.optional(),
});

export type MemberQuery = z.infer<typeof memberQuerySchema>;

export const memberPageSchema = z.object({
  ...pageOf(memberSummarySchema).shape,
  currency: z.string(),
});

export type MemberPage = z.infer<typeof memberPageSchema>;

export const termSchema = z.object({
  id: idSchema,
  grade: namedSchema,
  startsOn: daySchema,
  endsOn: daySchema.nullable(),
});

export type Term = z.infer<typeof termSchema>;

const applicationShape = {
  id: idSchema,
  member: memberLabelSchema,
  kind: z.enum(applicationKinds),
  grade: namedSchema,
  fromGrade: namedSchema.nullable(),
  status: z.enum(applicationStatuses),
  source: z.enum(sources),
  sentAt: timestampSchema,
  decidedAt: timestampSchema.nullable(),
};

export const applicationSummarySchema = z.object(applicationShape);

export type ApplicationSummary = z.infer<typeof applicationSummarySchema>;

export const applicationSchema = z.object({
  ...applicationShape,
  message: z.string(),
  answers: z
    .object({ definition: formDefinitionSchema, answers: projectedAnswersSchemas.staff })
    .nullable(),
  /** What the grade asks for, to read the application against. */
  criteria: z.string(),
  /** What the applicant reads with the answer. */
  decisionWords: z.string(),
  decidedBy: z.string().nullable(),
  /** Whether the organisation has a second person approve, and who asked. */
  needsApproval: z.boolean(),
  askedBy: z.string().nullable(),
  askedByMe: z.boolean(),
  /** What accepting it would ask the member for. */
  wouldOwe: z.array(z.object({ words: z.string(), amountMinor: countSchema })),
  currency: z.string(),
  /** The address the answer would go to, or null for nobody to write to. */
  writesTo: z.string().nullable(),
});

export type Application = z.infer<typeof applicationSchema>;

export const applicationQuerySchema = z.strictObject({
  words: z.string().trim().max(100).optional(),
  /** `open` for those still to decide. */
  status: z.enum(['open', ...applicationStatuses]).optional(),
  grade: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type ApplicationQuery = z.infer<typeof applicationQuerySchema>;

export const applicationPageSchema = pageOf(applicationSummarySchema);

export type ApplicationPage = z.infer<typeof applicationPageSchema>;

/** Who is joining: one of the two, and the people who look after an organisation's membership. */
const partyShape = {
  kind: choice(partyKinds, membershipMessages.party),
  partyId: idSchema,
  gradeId: idSchema,
  contactIds: z.array(idSchema).max(MAX_CONTACTS),
};

/** An application that arrived another way, such as on paper. */
export const applicationInputSchema = z.strictObject({
  ...partyShape,
  message: paragraphs(MAX_MESSAGE),
});

export type ApplicationInput = z.infer<typeof applicationInputSchema>;

export const memberNumberSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9/-]{1,30}$/, says(membershipMessages.number));

/** What is said about a term someone is part way through. */
export const termShape = {
  /** Their own number, or null for the next one. */
  number: memberNumberSchema.nullable(),
  joinedOn: z.iso.date(says(membershipMessages.joinedOn)),
  startsOn: z.iso.date(says(membershipMessages.startsOn)),
  /** Null for life. */
  endsOn: z.iso.date(says(membershipMessages.endsOn)).nullable(),
};

type InTerm = {
  readonly joinedOn: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
};

/** Refuses a term that starts before they joined, or ends before it starts. */
export const termsInOrder = <T extends z.ZodType<InTerm>>(schema: T) =>
  schema
    .refine((input) => input.joinedOn <= input.startsOn, {
      ...says(membershipMessages.startsOn),
      path: ['startsOn'],
    })
    .refine((input) => input.endsOn === null || input.endsOn >= input.startsOn, {
      ...says(membershipMessages.endsOn),
      path: ['endsOn'],
    });

/** Someone who is a member already, brought in with the term they are part way through. */
export const memberInputSchema = termsInOrder(
  z.strictObject({ ...partyShape, ...termShape, note: paragraphs(MAX_NOTE) }),
);

export type MemberInput = z.infer<typeof memberInputSchema>;

export const memberChangeSchema = z.strictObject({
  note: paragraphs(MAX_NOTE),
  contactIds: z.array(idSchema).max(MAX_CONTACTS),
});

export type MemberChange = z.infer<typeof memberChangeSchema>;

export const gradeChangeSchema = z.strictObject({ gradeId: idSchema });

export const decideApplicationSchema = z.strictObject({
  outcome: choice(['accept', 'refuse'], membershipMessages.outcome),
  /** What the applicant reads with the answer. */
  words: paragraphs(MAX_WORDS),
});

export type DecideApplication = z.infer<typeof decideApplicationSchema>;

const memberIds = z
  .array(idSchema)
  .min(1, says(membershipMessages.members))
  .max(MAX_BULK, says(membershipMessages.members));

export const memberIdsSchema = z.strictObject({ memberIds });

export const leaveInputSchema = z.strictObject({
  reasonId: idSchema.nullable(),
  leftOn: z.iso.date(says(membershipMessages.leftOn)),
});

export type LeaveInput = z.infer<typeof leaveInputSchema>;

/** What an action on several members did, and how many it did not fit. */
export const doneSchema = z.object({ done: countSchema, skipped: countSchema });

export type Done = z.infer<typeof doneSchema>;

export const contactSchema = z.object({
  personId: idSchema,
  name: z.string().nullable(),
  /** Whether the shared record still says they are a contact of the organisation. */
  current: z.boolean(),
});

export type Contact = z.infer<typeof contactSchema>;

/** A place at an event for members, on a member's own page. */
export const memberPlaceSchema = z.object({
  id: idSchema,
  eventId: idSchema,
  title: z.string(),
  startsOn: daySchema,
  /** Who had it: the member, or someone from a member organisation. */
  person: z.string().nullable(),
  attendance: z.enum(attendanceStatuses).nullable(),
  cancelled: z.boolean(),
});

export type MemberPlace = z.infer<typeof memberPlaceSchema>;

/** What somebody would leave behind, said before a membership is ended. */
export const leavingSchema = z.object({
  /** What has been paid for each term, soonest first, for the caller to compare with the day they leave. */
  paid: z.array(z.object({ words: z.string(), coversFrom: daySchema, paidMinor: countSchema })),
  /** Places at events still to come, soonest first. Leaving does not give them up. */
  places: z.array(
    z.object({ title: z.string(), startsOn: daySchema, person: z.string().nullable() }),
  ),
});

export type Leaving = z.infer<typeof leavingSchema>;

export const memberSchema = z.object({
  ...memberShape,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  currency: z.string(),
  postNominals: z.string(),
  endedOn: daySchema.nullable(),
  leavingReason: z.string().nullable(),
  /** The day what they wrote was cleared, when its time was up. */
  clearedOn: daySchema.nullable(),
  note: z.string(),
  contacts: z.array(contactSchema),
  terms: z.array(termSchema),
  applications: z.array(applicationSummarySchema),
  /** Whether the next term has been asked for already. */
  renewalAsked: z.boolean(),
  canRenew: z.boolean(),
  /** The latest events they had a place at, newest first. */
  places: z.array(memberPlaceSchema),
  leaving: leavingSchema,
  /** Whether they chose to be in the directory. */
  listed: z.boolean(),
  /** Whether a certificate can be made for them now. */
  certificate: z.boolean(),
  /** What this member has logged in the current development year, for a person. */
  development: z
    .object({ done: z.number(), target: z.number().nullable(), unit: z.string() })
    .nullable(),
  emails: z.array(
    z.object({
      id: idSchema,
      kind: z.string(),
      status: z.enum(['pending', 'sent', 'skipped', 'failed']),
      at: timestampSchema,
    }),
  ),
});

export type Member = z.infer<typeof memberSchema>;

export const partyQuerySchema = z.strictObject({ kind: z.enum(partyKinds), partyId: idSchema });

/** One person's or organisation's membership, for their page in the shared record. */
export const partyMembershipSchema = z.object({
  /** Their own membership, and those of organisations whose membership they look after. */
  members: z.array(memberSummarySchema),
  currency: z.string(),
});

export type PartyMembership = z.infer<typeof partyMembershipSchema>;

/** The grades and lists a page chooses from. */
export const memberChoicesSchema = z.object({
  grades: z.array(
    z.object({
      ...namedSchema.shape,
      who: z.enum(['person', 'organisation', 'either']),
      months: z.int().nullable(),
      priceMinor: countSchema,
      joiningMinor: countSchema,
    }),
  ),
  leavingReasons: z.array(namedSchema),
  paymentMethods: z.array(namedSchema),
  writeOffReasons: z.array(namedSchema),
  activityKinds: z.array(namedSchema),
  currency: z.string(),
  /** Whether the reader may add people to the shared record. */
  mayAddPeople: z.boolean(),
  /** The next number a new member would be given. */
  nextNumber: z.string(),
  today: daySchema,
  /** The first day of the current development year, or null where the organisation does not record any. */
  developmentStarts: daySchema.nullable(),
});

export type MemberChoices = z.infer<typeof memberChoicesSchema>;

/** Organisations found by name, to add one as a member. */
export const organisationSearchSchema = z.strictObject({
  words: optionalLine(100).refine((value) => value.length >= 2, says(membershipMessages.search)),
});

export const organisationsFoundSchema = z.object({
  organisations: z.array(namedSchema),
});

export type OrganisationsFound = z.infer<typeof organisationsFoundSchema>;

/** The people the shared record says are contacts of an organisation. */
export const organisationContactsSchema = z.object({ people: z.array(namedSchema) });

export type OrganisationContacts = z.infer<typeof organisationContactsSchema>;
