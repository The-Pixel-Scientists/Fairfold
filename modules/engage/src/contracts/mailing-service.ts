// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the funder's own mailing service, such as Mailchimp (ADR
// 0131). A funder links one account, fills one audience there, for one
// consent purpose, and chooses which of its crm lists and segments go, each
// as a tag. Only people who agreed to that purpose are sent. An unsubscribe
// on either side counts on both, and Fairfold never subscribes anyone who
// has left again.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { consentPurposeSchema } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

import { audienceSchema } from './mailings.ts';
import { engageMessages, says } from './messages.ts';
import { choice, countSchema, cursorSchema, line, timestampSchema } from './schemas.ts';

interface MailingServiceAbout {
  readonly label: string;
  /** Whether it needs a key, and so a server that can keep one sealed. */
  readonly takesKey: boolean;
  /** Where the people sent are kept, in the service's own account of it. Null where nothing is sent. */
  readonly keptIn: string | null;
}

/** The services Fairfold can link to. Another is one entry here and one adapter. */
export const mailingServices = {
  mailchimp: { label: 'Mailchimp', takesKey: true, keptIn: 'the United States' },
  practice: { label: 'A practice service', takesKey: false, keptIn: null },
} as const satisfies Readonly<Record<string, MailingServiceAbout>>;

export const mailingServiceKeys = ['mailchimp', 'practice'] as const;

export type MailingServiceKey = (typeof mailingServiceKeys)[number];

/** `new` is being read for the first time, and `ending` has its last people to deal with. */
export const serviceLinkStatuses = ['new', 'working', 'stopped', 'ending', 'ended'] as const;

export type ServiceLinkStatus = (typeof serviceLinkStatuses)[number];

/**
 * What became of an address at the service. `left` unsubscribed there,
 * `stopped` was unsubscribed by Fairfold because their consent here ended,
 * and `away` was archived or deleted there by someone at the funder.
 */
export const servicePersonStates = [
  'waiting',
  'sent',
  'left',
  'bounced',
  'stopped',
  'away',
  'refused',
  'replaced',
  'erased',
] as const;

export type ServicePersonState = (typeof servicePersonStates)[number];

/** Why a link stopped, or why it could not finish what it was doing when it ended. */
export const serviceProblems = [
  'key_refused',
  'not_allowed',
  'audience_gone',
  'no_key',
  'not_reached',
  'not_finished',
] as const;

export type ServiceProblem = (typeof serviceProblems)[number];

export const MAX_SERVICE_SHARES = 20;

/** The longest tag Mailchimp takes. */
export const MAX_TAG = 100;

/**
 * A Mailchimp key: 32 hexadecimal characters, then the data centre the
 * account is in. The data centre becomes part of the address called, so it
 * takes nothing but its own letters and digits.
 */
export const MAILCHIMP_KEY = /^[0-9a-f]{32}-[a-z]{2,4}[0-9]{1,4}$/;

const keySchema = z
  .string()
  .trim()
  .refine((value) => MAILCHIMP_KEY.test(value), says(engageMessages.serviceKey));

export const serviceLinkInputSchema = z.discriminatedUnion(
  'service',
  [
    z.strictObject({ service: z.literal('mailchimp'), apiKey: keySchema }),
    z.strictObject({ service: z.literal('practice') }),
  ],
  says(engageMessages.service),
);

export type ServiceLinkInput = z.infer<typeof serviceLinkInputSchema>;

export const serviceKeyInputSchema = z.strictObject({ apiKey: keySchema });

export type ServiceKeyInput = z.infer<typeof serviceKeyInputSchema>;

export const serviceAudienceInputSchema = z.strictObject({
  audienceId: z
    .string()
    .refine((value) => /^[A-Za-z0-9_-]{1,100}$/.test(value), says(engageMessages.serviceAudience)),
  purpose: z
    .string()
    .refine((value) => consentPurposeSchema.safeParse(value).success, says(engageMessages.purpose)),
});

export type ServiceAudienceInput = z.infer<typeof serviceAudienceInputSchema>;

export const serviceShareInputSchema = z.strictObject({
  audience: audienceSchema,
  tag: line(MAX_TAG, engageMessages.serviceTag),
});

export type ServiceShareInput = z.infer<typeof serviceShareInputSchema>;

export const serviceEstimateInputSchema = z.strictObject({ audience: audienceSchema });

export type ServiceEstimateInput = z.infer<typeof serviceEstimateInputSchema>;

const audienceThereSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Everyone in it as the service last said, whoever put them there. */
  people: countSchema,
});

export type AudienceThere = z.infer<typeof audienceThereSchema>;

export const serviceLinkSchema = z.object({
  id: idSchema,
  service: z.enum(mailingServiceKeys),
  accountName: z.string().nullable(),
  audienceId: z.string().nullable(),
  audienceName: z.string().nullable(),
  purpose: consentPurposeSchema.nullable(),
  status: z.enum(serviceLinkStatuses),
  problem: z.enum(serviceProblems).nullable(),
  /** When its key was last given. The rest of the link moves as people are sent. */
  keyChangedAt: timestampSchema,
  /** When everyone waiting had last been dealt with. */
  syncedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  endedAt: timestampSchema.nullable(),
});

export type ServiceLink = z.infer<typeof serviceLinkSchema>;

export const serviceShareSchema = z.object({
  id: idSchema,
  audience: audienceSchema,
  /** The list or segment's name. Null once it is gone. */
  name: z.string().nullable(),
  tag: z.string(),
  /** Set when the list or segment is gone, or is larger than Fairfold sends. */
  problem: z.enum(['gone', 'too_many']).nullable(),
  /** The people who have its tag there now. */
  people: countSchema,
});

export type ServiceShare = z.infer<typeof serviceShareSchema>;

const countsSchema = z.object({
  /** Everyone Fairfold still has something to do about. */
  toDo: countSchema,
  waiting: countSchema,
  sent: countSchema,
  left: countSchema,
  bounced: countSchema,
  stopped: countSchema,
  away: countSchema,
  refused: countSchema,
  replaced: countSchema,
  erased: countSchema,
  /** Subscribed there with no tag, because nothing that is shared has them in it any more. */
  untagged: countSchema,
});

export type ServiceCounts = z.infer<typeof countsSchema>;

export const serviceOverviewSchema = z.object({
  /** The open link, or else the last one that ended. Null where there has never been one. */
  link: serviceLinkSchema.nullable(),
  /** The audiences there are to choose from, until one is chosen. */
  audiences: z.array(audienceThereSchema),
  shares: z.array(serviceShareSchema),
  counts: countsSchema,
  /** Those the service should no longer have, or have subscribed, and still does, an ended link's too. */
  owed: z.object({ toDelete: countSchema, toStop: countSchema }),
  /**
   * Why a real service can't be linked here: the server has no secrets to keep a key and record
   * an unsubscribe with, or it is a demo anyone can sign in to. Null where one can.
   */
  cannotLink: z.enum(['secrets', 'demo']).nullable(),
});

export type ServiceOverview = z.infer<typeof serviceOverviewSchema>;

export const serviceEstimateSchema = z.object({
  /** Everyone on the list or in the segment. */
  people: countSchema,
  /** Those who would be sent. */
  allowed: countSchema,
  /** Those left out because they have not agreed, or took it back. */
  notAgreed: countSchema,
  /** Those left out because there is no email address to send. */
  noAddress: countSchema,
});

export type ServiceEstimate = z.infer<typeof serviceEstimateSchema>;

export const servicePeopleQuerySchema = z.strictObject({
  state: choice(servicePersonStates, engageMessages.servicePersonState).optional(),
  cursor: cursorSchema.optional(),
});

export type ServicePeopleQuery = z.infer<typeof servicePeopleQuerySchema>;

export const servicePersonSchema = z.object({
  id: idSchema,
  personId: idSchema,
  /** Null for a person with no name on record, as an erased one has none. */
  name: z.string().nullable(),
  /** False once the record is merged into another or erased. */
  current: z.boolean(),
  state: z.enum(servicePersonStates),
  /** Why, as a code the console has words for. */
  code: z.string().nullable(),
  tags: z.array(z.string()),
  /** Whether Fairfold still has something to do about them. */
  toDo: z.boolean(),
  sentAt: timestampSchema.nullable(),
  updatedAt: timestampSchema,
});

export type ServicePerson = z.infer<typeof servicePersonSchema>;

export const servicePeoplePageSchema = z.object({
  people: z.array(servicePersonSchema),
  nextCursor: cursorSchema.nullable(),
});

export type ServicePeoplePage = z.infer<typeof servicePeoplePageSchema>;

const base = { audience: 'console', module: 'engage', scope: 'tenant' } as const;
const read = { ...base, permission: 'engage.mailings.read' } as const;
const send = { ...base, permission: 'engage.mailings.send' } as const;
/** Where people's addresses go, and with whose key: a permission of its own, and the member confirms it is them. */
const manage = { ...base, permission: 'engage.service.manage', stepUp: true } as const;
const answer = { responses: { 200: serviceOverviewSchema } } as const;

export const mailingServiceRoutes = {
  getMailingService: defineRoute({
    ...read,
    method: 'GET',
    path: '/console/mailing-service',
    summary: 'Read the link to the mailing service, what is sent to it and how many people that is',
    ...answer,
  }),
  linkMailingService: defineRoute({
    ...manage,
    method: 'POST',
    path: '/console/mailing-service',
    summary: 'Link a mailing service with a key for its account',
    body: serviceLinkInputSchema,
    ...answer,
  }),
  setMailingServiceKey: defineRoute({
    ...manage,
    method: 'PUT',
    path: '/console/mailing-service/key',
    refusesStale: true,
    summary: 'Give the link a new key for the same account',
    body: serviceKeyInputSchema,
    ...answer,
  }),
  setMailingServiceAudience: defineRoute({
    ...manage,
    method: 'PUT',
    path: '/console/mailing-service/audience',
    summary: 'Choose the audience people go to there and what they must have agreed to',
    body: serviceAudienceInputSchema,
    ...answer,
  }),
  estimateMailingServiceShare: defineRoute({
    ...send,
    method: 'POST',
    path: '/console/mailing-service/estimate',
    summary: 'Count who a list or segment would send to the mailing service, and who it would not',
    body: serviceEstimateInputSchema,
    responses: { 200: serviceEstimateSchema },
  }),
  addMailingServiceShare: defineRoute({
    ...manage,
    method: 'POST',
    path: '/console/mailing-service/shares',
    summary: 'Send a list, a segment or everyone who agreed, with a tag',
    body: serviceShareInputSchema,
    ...answer,
  }),
  endMailingServiceShare: defineRoute({
    ...send,
    method: 'DELETE',
    path: '/console/mailing-service/shares/:shareId',
    params: z.strictObject({ shareId: idSchema }),
    summary: 'Stop sending a list or segment, and take its tag off there',
    ...answer,
  }),
  updateMailingService: defineRoute({
    ...send,
    method: 'POST',
    path: '/console/mailing-service/update',
    summary: 'Update the mailing service now, without waiting for the hourly update',
    ...answer,
  }),
  endMailingService: defineRoute({
    ...manage,
    method: 'POST',
    path: '/console/mailing-service/end',
    summary: 'End the link: bring back the last unsubscribes, then delete the key',
    ...answer,
  }),
  listMailingServicePeople: defineRoute({
    ...read,
    method: 'GET',
    path: '/console/mailing-service/people',
    summary: 'List the people sent to the mailing service with what became of each',
    query: servicePeopleQuerySchema,
    responses: { 200: servicePeoplePageSchema },
  }),
} as const;
