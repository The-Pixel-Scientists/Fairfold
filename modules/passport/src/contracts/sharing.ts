// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sharing a profile (ADR 0084). A funder asks: its request says what for,
// which sections and documents, and until when, and gives a code to use
// once. The organisation enters the code, chooses what goes, sees exactly
// what the funder will get and approves it. What it approved is fixed on
// both sides: the funder's copy never changes.

import { idSchema } from '@pixel-scientists/domain';
import { fileViewSchema } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { documentCodes } from './documents.ts';
import { passportMessages, says } from './messages.ts';
import { accountsChecks } from './profile.ts';
import { choice, cursorSchema, dateSchema, line, paragraphs, timestampSchema } from './schemas.ts';

/** The parts of a profile that go or stay as one. Documents are asked for one by one. */
export const profileSections = [
  'details',
  'contact',
  'people',
  'figures',
  'bank',
  'extra_details',
] as const;

export type ProfileSection = (typeof profileSections)[number];

/** Each section in words, the same on both sides of a share. */
export const profileSectionLabels = {
  details: 'What the organisation is and does',
  contact: 'Contact details and address',
  people: 'Trustees and people',
  figures: 'Income, spending and staff',
  bank: 'Bank account evidence',
  extra_details: 'Its own extra details',
} as const satisfies Record<ProfileSection, string>;

const sections = z
  .array(choice(profileSections, passportMessages.status))
  .max(profileSections.length)
  .refine((list) => new Set(list).size === list.length, says(passportMessages.sections));

export const askedDocumentSchema = z.strictObject({
  /** One of the kinds Fairfold knows, or null for one the funder names itself. */
  code: z.enum(documentCodes).nullable(),
  name: line(100, passportMessages.askedName),
  needed: z.boolean(),
});

export type AskedDocument = z.infer<typeof askedDocumentSchema>;

const asked = {
  sections,
  documents: z.array(askedDocumentSchema).max(30),
};

const asksSomething = (value: { sections: readonly unknown[]; documents: readonly unknown[] }) =>
  value.sections.length + value.documents.length > 0;
const asksNothing = { ...says(passportMessages.asked), path: ['sections'] };

export const profileRequestInputSchema = z
  .strictObject({
    organisationId: idSchema,
    /** The application it is for, or null for a request about the organisation itself. */
    applicationId: idSchema.nullable(),
    purpose: line(200, passportMessages.purpose),
    ...asked,
    /** The last day it can be answered, or null for the 14 days a code works. */
    closesOn: dateSchema.nullable(),
  })
  .refine(asksSomething, asksNothing);

export type ProfileRequestInput = z.infer<typeof profileRequestInputSchema>;

export const requestStatuses = ['open', 'received', 'refused', 'cancelled', 'closed'] as const;
export type RequestStatus = (typeof requestStatuses)[number];

const requestFields = {
  id: idSchema,
  organisationId: idSchema,
  organisationName: z.string().nullable(),
  applicationId: idSchema.nullable(),
  purpose: z.string(),
  status: z.enum(requestStatuses),
  closesOn: dateSchema,
  madeAt: timestampSchema,
  /** What came back, once something has. */
  receivedId: idSchema.nullable(),
  /** Whether the profile that came does not look like the organisation asked. */
  mayBeOther: z.boolean(),
};

export const profileRequestSummarySchema = z.strictObject(requestFields);

export type ProfileRequestSummary = z.infer<typeof profileRequestSummarySchema>;

/** The organisation asked and the one the profile describes, side by side. */
const organisationSideSchema = z.strictObject({
  name: z.string(),
  numbers: z.array(z.string()),
});

export const otherOrganisationSchema = z.strictObject({
  asked: organisationSideSchema,
  sent: organisationSideSchema,
});

export type OtherOrganisation = z.infer<typeof otherOrganisationSchema>;

export const profileRequestSchema = z.strictObject({
  ...requestFields,
  sections: z.array(z.enum(profileSections)),
  documents: z.array(askedDocumentSchema),
  /** Whether the organisation has opened it, so its code is spent. */
  opened: z.boolean(),
  /** Asked for without a code, through a connection made before. */
  askedAgain: z.boolean(),
  answeredAt: timestampSchema.nullable(),
  /** Both sides when the profile that came does not look like the organisation asked, or null. */
  otherOrganisation: otherOrganisationSchema.nullable(),
});

export type ProfileRequest = z.infer<typeof profileRequestSchema>;

/** The one time a code is shown. Only its hash is kept. */
export const requestCodeSchema = z.strictObject({
  request: profileRequestSchema,
  code: z.string(),
});

export type RequestCode = z.infer<typeof requestCodeSchema>;

export const requestQuerySchema = z.strictObject({
  status: choice(requestStatuses, passportMessages.status).optional(),
  organisation: idSchema.optional(),
  application: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type RequestQuery = z.infer<typeof requestQuerySchema>;

export const requestListSchema = z.strictObject({
  requests: z.array(profileRequestSummarySchema),
  nextCursor: cursorSchema.nullable(),
  /** How many stand at each status, over the whole list. */
  counts: z.array(z.strictObject({ status: z.enum(requestStatuses), count: z.number() })),
});

export type RequestList = z.infer<typeof requestListSchema>;

export const requestTemplateInputSchema = z
  .strictObject({
    name: line(100, passportMessages.templateName),
    ...asked,
    /** Offered to applicants on their own applications. One set at a time: choosing one lets go of the last. */
    forApplicants: z.boolean(),
  })
  .refine(asksSomething, asksNothing);

export type RequestTemplateInput = z.infer<typeof requestTemplateInputSchema>;

export const requestTemplateSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  sections: z.array(z.enum(profileSections)),
  documents: z.array(askedDocumentSchema),
  forApplicants: z.boolean(),
  updatedAt: timestampSchema,
});

export type RequestTemplate = z.infer<typeof requestTemplateSchema>;

export const requestTemplateListSchema = z.strictObject({
  templates: z.array(requestTemplateSchema),
});

// An applicant with a profile of their own, on an application they are making.

export const applicantShareStates = ['none', ...requestStatuses] as const;

export const applicantShareSchema = z.strictObject({
  /** Whether the funder takes a profile with this application. */
  offered: z.boolean(),
  /** What it asks for: of the request already made, or of the one a code would make. */
  sections: z.array(z.enum(profileSections)),
  documents: z.array(askedDocumentSchema),
  /** Where the latest request for this application stands, or none. */
  state: z.enum(applicantShareStates),
  /** Whether the organisation's workspace has the request, so it needs no code. */
  opened: z.boolean(),
  closesOn: dateSchema.nullable(),
});

export type ApplicantShare = z.infer<typeof applicantShareSchema>;

/** The one time an applicant is shown a code. */
export const applicantCodeSchema = z.strictObject({ code: z.string(), closesOn: dateSchema });

export type ApplicantCode = z.infer<typeof applicantCodeSchema>;

// What crosses.

const text = z.string().nullable();

/** Somebody in a shared profile: a name and what they do, never an address or a number. */
export const sharedPersonSchema = z.strictObject({
  name: text,
  role: z.string(),
  isTrustee: z.boolean(),
  isMainContact: z.boolean(),
  isSignatory: z.boolean(),
  startedOn: dateSchema.nullable(),
});

export type SharedPerson = z.infer<typeof sharedPersonSchema>;

/** The words and figures of a share, fixed when it is approved. People and documents travel beside it. */
export const sharedContentSchema = z.strictObject({
  name: z.string(),
  details: z
    .strictObject({
      otherName: text,
      legalForm: text,
      charityNumber: text,
      companyNumber: text,
      foundedOn: dateSchema.nullable(),
      purpose: text,
      activities: text,
      beneficiaries: text,
      worksIn: text,
    })
    .nullable(),
  contact: z
    .strictObject({
      email: text,
      phone: text,
      website: text,
      addressLine1: text,
      addressLine2: text,
      town: text,
      postcode: text,
      country: z.string(),
    })
    .nullable(),
  figures: z
    .array(
      z.strictObject({
        endedOn: dateSchema,
        currency: z.string(),
        incomeMinor: z.number(),
        spendingMinor: z.number(),
        reservesMinor: z.number().nullable(),
        employees: z.number().nullable(),
        volunteers: z.number().nullable(),
        accountsChecked: z.enum(accountsChecks),
      }),
    )
    .nullable(),
  bank: z
    .array(z.strictObject({ accountName: z.string(), bankName: z.string(), lastFour: z.string() }))
    .nullable(),
  extraDetails: z.array(z.strictObject({ label: z.string(), answer: text })).nullable(),
});

export type SharedContent = z.infer<typeof sharedContentSchema>;

/** How many years of figures go in a share, newest first. */
export const SHARED_YEARS = 3;

export const shareStatuses = ['waiting', 'approved', 'refused', 'closed'] as const;
export type ShareStatus = (typeof shareStatuses)[number];

export const openCodeSchema = z.strictObject({
  code: z
    .string()
    .trim()
    .max(60, says(passportMessages.code))
    // Typed as it was read out: spaces, hyphens and small letters are fine, and so is O for 0.
    .transform((value) =>
      value.replace(/[\s-]/g, '').toUpperCase().replaceAll('O', '0').replaceAll(/[IL]/g, '1'),
    )
    .pipe(z.string().regex(/^[0-9A-HJKMNP-TV-Z]{20}$/, says(passportMessages.code))),
});

const shareFields = {
  id: idSchema,
  connectionId: idSchema,
  funder: z.string(),
  purpose: z.string(),
  status: z.enum(shareStatuses),
  closesOn: dateSchema,
  openedAt: timestampSchema,
  decidedAt: timestampSchema.nullable(),
};

export const shareSummarySchema = z.strictObject(shareFields);
export type ShareSummary = z.infer<typeof shareSummarySchema>;

/** What answers one asked document: a version of one of ours, or that we do not have it. */
export const shareDocumentSchema = z.strictObject({
  position: z.number(),
  asked: askedDocumentSchema,
  documentId: idSchema.nullable(),
  versionId: idSchema.nullable(),
  title: text,
  number: z.number().nullable(),
  approvedOn: dateSchema.nullable(),
  expiresOn: dateSchema.nullable(),
  /** Said when there is nothing to give. */
  notHeld: z.boolean(),
  /** Whether the funder has its own copy of the file yet. */
  delivered: z.boolean(),
});

export type ShareDocument = z.infer<typeof shareDocumentSchema>;

const readingSchema = z.string().min(1).max(64);

export const shareSchema = z.strictObject({
  ...shareFields,
  asked: z.array(z.enum(profileSections)),
  /** The sections that go, of those asked for. */
  sections: z.array(z.enum(profileSections)),
  documents: z.array(shareDocumentSchema),
  /** Before a decision, what would go today. After one, what went. */
  content: sharedContentSchema.nullable(),
  people: z.array(sharedPersonSchema),
  decidedBy: text,
  reason: text,
  /** When somebody last chose what goes, or answered. */
  updatedAt: timestampSchema,
  /** Stands for everything above that would go, and is sent back with an approval. */
  reading: readingSchema,
});

export type Share = z.infer<typeof shareSchema>;

export const shareChoicesSchema = z.strictObject({
  sections,
  documents: z
    .array(
      z.strictObject({
        position: z.number().int().min(0).max(29),
        documentId: idSchema.nullable(),
        notHeld: z.boolean(),
      }),
    )
    .max(30),
});

export type ShareChoices = z.infer<typeof shareChoicesSchema>;

/** The page somebody approves: a choice or a detail changed since is not theirs to send. */
export const approveShareSchema = z.strictObject({ reading: readingSchema });

export type ApproveShare = z.infer<typeof approveShareSchema>;

export const refuseShareSchema = z.strictObject({
  /** Kept here, and never sent to the funder. */
  reason: paragraphs(500),
});

export const shareListSchema = z.strictObject({
  shares: z.array(shareSummarySchema),
  nextCursor: cursorSchema.nullable(),
});

export type ShareList = z.infer<typeof shareListSchema>;

export const shareQuerySchema = z.strictObject({
  status: choice(shareStatuses, passportMessages.status).optional(),
  connection: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type ShareQuery = z.infer<typeof shareQuerySchema>;

export const connectionSchema = z.strictObject({
  id: idSchema,
  funder: z.string(),
  /** Whether the funder may ask again without a code. */
  allowed: z.boolean(),
  firstOpenedAt: timestampSchema,
  shares: z.number(),
  lastSharedAt: timestampSchema.nullable(),
});

export type FunderConnection = z.infer<typeof connectionSchema>;

export const connectionListSchema = z.strictObject({ connections: z.array(connectionSchema) });

// The funder's copy.

export const receivedDocumentSchema = z.strictObject({
  id: idSchema,
  asked: askedDocumentSchema,
  title: text,
  approvedOn: dateSchema.nullable(),
  expiresOn: dateSchema.nullable(),
  notHeld: z.boolean(),
  /** Null until its copy has arrived, or once it has been erased. */
  file: fileViewSchema.nullable(),
});

export type ReceivedDocument = z.infer<typeof receivedDocumentSchema>;

export const receivedPersonSchema = z.strictObject({
  id: idSchema,
  ...sharedPersonSchema.shape,
  /** The person on record here a member has matched them to. */
  personId: idSchema.nullable(),
  updatedAt: timestampSchema,
});

export type ReceivedPerson = z.infer<typeof receivedPersonSchema>;

/**
 * The copy received from the same organisation before this one, to compare
 * with. A document is there when both requests asked for it, under its id in
 * this copy.
 */
export const earlierCopySchema = z.strictObject({
  id: idSchema,
  receivedAt: timestampSchema,
  sections: z.array(z.enum(profileSections)),
  content: sharedContentSchema,
  people: z.array(sharedPersonSchema),
  documents: z.array(
    z.strictObject({
      id: idSchema,
      title: text,
      approvedOn: dateSchema.nullable(),
      expiresOn: dateSchema.nullable(),
      notHeld: z.boolean(),
      /** Whether both copies came with the very same file. */
      sameFile: z.boolean(),
    }),
  ),
});

export type EarlierCopy = z.infer<typeof earlierCopySchema>;

export const receivedProfileSchema = z.strictObject({
  id: idSchema,
  requestId: idSchema,
  organisationId: idSchema,
  organisationName: text,
  applicationId: idSchema.nullable(),
  purpose: z.string(),
  receivedAt: timestampSchema,
  asked: z.array(z.enum(profileSections)),
  sections: z.array(z.enum(profileSections)),
  content: sharedContentSchema,
  people: z.array(receivedPersonSchema),
  documents: z.array(receivedDocumentSchema),
  /** A later copy from the same organisation, or null when this is the newest. */
  newerId: idSchema.nullable(),
  /** The copy before this one, or null when this is the first. */
  earlier: earlierCopySchema.nullable(),
  /** Both sides when this does not look like the organisation asked, or null. */
  otherOrganisation: otherOrganisationSchema.nullable(),
});

export type ReceivedProfile = z.infer<typeof receivedProfileSchema>;

export const linkPersonSchema = z.strictObject({ personId: idSchema.nullable() });

export const askAgainSchema = z.strictObject({
  purpose: line(200, passportMessages.purpose),
  closesOn: dateSchema.nullable(),
});

export type AskAgain = z.infer<typeof askAgainSchema>;
