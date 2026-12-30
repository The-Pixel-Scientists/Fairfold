// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Mailings: a message a funder's staff write once and send to everyone in
// an audience who has agreed to hear about its purpose (ADR 0033). A
// mailing is whatever the funder calls it: a newsletter, an announcement or
// an invitation. Every mailing is marketing, so it names one consent
// purpose from party's checked list, and the send path asks party about
// each person at the moment of sending.
//
// The audience is everyone who agreed to the purpose, or the people on a
// crm list or in a crm segment; an organisation there gives its current
// contacts. A draft may leave the subject, message, audience and purpose
// for later, and all four are there before it is sent. Once sent, a
// mailing never changes: what went out stays on record.

import { idSchema } from '@pixel-scientists/domain';
import { consentPurposeSchema } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

import { engageMessages, says } from './messages.ts';
import {
  choice,
  countSchema,
  cursorSchema,
  line,
  optionalLine,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

/** The limit of a message's words, under the sender's own limit. */
export const MAX_BODY = 20_000;

export const audienceKinds = ['everyone', 'list', 'segment'] as const;

export type AudienceKind = (typeof audienceKinds)[number];

/** Who a mailing goes to, before the consent check leaves anyone out. */
export const audienceSchema = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({ kind: z.literal('everyone') }),
    z.strictObject({ kind: z.literal('list'), id: idSchema }),
    z.strictObject({ kind: z.literal('segment'), id: idSchema }),
  ],
  says(engageMessages.audience),
);

export type Audience = z.infer<typeof audienceSchema>;

/**
 * A draft is written and changed. Queued, it waits for the worker; sending,
 * its deliveries are going out; sent, every delivery has an outcome. A
 * cancelled mailing sends nothing more.
 */
export const mailingStates = ['draft', 'queued', 'sending', 'sent', 'cancelled'] as const;

export type MailingState = (typeof mailingStates)[number];

export const mailingInputSchema = z.strictObject({
  /** For staff only; never sent. */
  name: line(200, engageMessages.mailingName),
  subject: optionalLine(200),
  body: paragraphs(MAX_BODY),
  audience: audienceSchema.nullable(),
  purpose: consentPurposeSchema.nullable(),
  /**
   * A form that takes signed-in answers, for the mailing to ask people to
   * answer: each email ends with a link to it, and a send leaves out anyone
   * who has already answered it.
   */
  formId: idSchema.nullable().default(null),
});

export type MailingInput = z.infer<typeof mailingInputSchema>;

/** What became of each delivery: waiting, sent, not allowed, or failed. */
export const deliveryStates = ['pending', 'sent', 'skipped', 'failed'] as const;

export type DeliveryState = (typeof deliveryStates)[number];

export const deliveryCountsSchema = z.object({
  pending: countSchema,
  sent: countSchema,
  skipped: countSchema,
  failed: countSchema,
});

export type DeliveryCounts = z.infer<typeof deliveryCountsSchema>;

/**
 * Why a person was left out or a send failed: party's skip code, the
 * sender's failure code, or `cancelled`. A code, never a sentence.
 */
export const outcomeCodeSchema = z.string().regex(/^[a-z][a-z_]{0,39}$/);

const mailingShape = {
  id: idSchema,
  name: z.string(),
  subject: z.string(),
  audience: audienceSchema.nullable(),
  purpose: consentPurposeSchema.nullable(),
  /** The form the mailing asks people to answer, if it asks them to answer one. */
  formId: idSchema.nullable(),
  state: z.enum(mailingStates),
  deliveries: deliveryCountsSchema,
  queuedAt: timestampSchema.nullable(),
  /** When a mailing sent later starts; null for one sent at once, or a draft. */
  sendAfter: timestampSchema.nullable(),
  completedAt: timestampSchema.nullable(),
  /** How often its failed emails were tried again, up to MAX_RETRIES. */
  retries: z.number().int().min(0).max(3),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
};

/** A mailing in a list, without its message. */
export const mailingSummarySchema = z.object(mailingShape);

export type MailingSummary = z.infer<typeof mailingSummarySchema>;

/**
 * How many deliveries ended each way, and why: `code` is null for one that
 * was sent or is waiting. Counts only, so a page can say why people were
 * left out without naming anyone.
 */
export const deliveryOutcomeSchema = z.object({
  state: z.enum(deliveryStates),
  code: outcomeCodeSchema.nullable(),
  people: countSchema,
});

export type DeliveryOutcome = z.infer<typeof deliveryOutcomeSchema>;

/**
 * What people did after it was sent to them, from party's suppressions:
 * unsubscribed from its purpose within 30 days, or their address bounced
 * within 7. Counts only.
 */
export const mailingReactionsSchema = z.object({
  unsubscribed: countSchema,
  bounced: countSchema,
});

export type MailingReactions = z.infer<typeof mailingReactionsSchema>;

/** How often a mailing's failed emails may be tried again. */
export const MAX_RETRIES = 3;

/** How long after a mailing finished its failed emails may be tried again; after that the news is stale. */
export const RETRY_WINDOW_DAYS = 7;

/** Whether a mailing that finished at `completedAt` may still try its failed emails again at `now`. */
export function withinRetryWindow(completedAt: string | Date | null, now: Date): boolean {
  if (completedAt === null) return true;
  const finished = new Date(completedAt).getTime();
  return now.getTime() - finished <= RETRY_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * The failures trying again can fix: the mail server could not be reached,
 * was slow, or turned the message away for the moment. A refused address or a
 * message the sender would not build fails the same way every time.
 */
export const retryableFailures = [
  'connection_failed',
  'tls_failed',
  'timeout',
  'auth_failed',
  'rejected',
  'failed',
  'not_set_up',
] as const;

/** Days after a send in which an unsubscribe counts against the mailing. */
export const UNSUBSCRIBE_WINDOW_DAYS = 30;
/** Days after a send in which a bounce counts against the mailing. */
export const BOUNCE_WINDOW_DAYS = 7;

export const mailingSchema = z.object({
  ...mailingShape,
  body: z.string(),
  /** Most people first. */
  outcomes: z.array(deliveryOutcomeSchema),
  reactions: mailingReactionsSchema,
});

/** Send now, or at a time in the next 90 days. */
export const sendInputSchema = z.strictObject({
  sendAt: timestampSchema.nullable().default(null),
});

export type SendInput = z.infer<typeof sendInputSchema>;

export type Mailing = z.infer<typeof mailingSchema>;

/** Newest first. */
export const mailingListSchema = z.object({
  mailings: z.array(mailingSummarySchema),
  /** True where there are more than the list holds: the newest are listed. */
  truncated: z.boolean().optional(),
});

export type MailingList = z.infer<typeof mailingListSchema>;

const namedSchema = z.object({ id: idSchema, name: z.string() });

/**
 * The crm lists and segments a mailing can go to, by name; neither has
 * archived ones. With them, the published forms that take signed-in answers,
 * which a mailing may ask people to answer: none while forms is off.
 */
/** A consent purpose a mailing can be about: archived ones only name what older mailings were about. */
export const purposeOptionSchema = z.object({
  key: consentPurposeSchema,
  label: z.string(),
  archived: z.boolean(),
});

export const audienceOptionsSchema = z.object({
  lists: z.array(namedSchema),
  segments: z.array(namedSchema),
  forms: z.array(namedSchema),
  purposes: z.array(purposeOptionSchema),
});

export type AudienceOptions = z.infer<typeof audienceOptionsSchema>;

/**
 * An estimate of who a mailing would reach if it were sent now. Only the
 * send path decides (ADR 0033): a person may agree or withdraw before then.
 */
export const audienceEstimateSchema = z.object({
  people: countSchema,
  allowed: countSchema,
  skipped: z.array(z.object({ code: outcomeCodeSchema, people: countSchema })),
});

export type AudienceEstimate = z.infer<typeof audienceEstimateSchema>;

/**
 * How many of the people a mailing reached have answered the form it asked
 * them to answer. Counts only: who answered is the form's to show.
 */
export const formRepliesSchema = z.object({
  formId: idSchema,
  /** Null when the form can no longer be read, as when forms is off. */
  title: z.string().nullable(),
  /** People the mailing was sent to. */
  sent: countSchema,
  /** Of them, those who have sent the form a signed-in response. */
  answered: countSchema,
});

export type FormReplies = z.infer<typeof formRepliesSchema>;

export const deliverySchema = z.object({
  id: idSchema,
  /** The person in the shared record; the address is never copied here. */
  personId: idSchema,
  state: z.enum(deliveryStates),
  code: outcomeCodeSchema.nullable(),
  attemptedAt: timestampSchema.nullable(),
  /** How often a failed email to this person was tried again. */
  retries: z.number().int().min(0).max(3),
});

/**
 * A delivery on the mailing's page, with the person's name from the shared
 * record: null when there is none, as for an erased person. `current` is
 * false once the record was merged into another or erased.
 */
export const namedDeliverySchema = deliverySchema.extend({
  name: z.string().nullable(),
  current: z.boolean(),
});

export type NamedDelivery = z.infer<typeof namedDeliverySchema>;

export type Delivery = z.infer<typeof deliverySchema>;

export const deliveryQuerySchema = z.strictObject({
  state: choice(deliveryStates, engageMessages.deliveryState).optional(),
  cursor: cursorSchema.optional(),
});

export const deliveryPageSchema = z.object({
  deliveries: z.array(namedDeliverySchema),
  nextCursor: cursorSchema.nullable(),
});

export type DeliveryPage = z.infer<typeof deliveryPageSchema>;

/** The person whose mailings to list. */
export const personDeliveryQuerySchema = z.strictObject({ person: idSchema });

/** The most mailings listed for one person, newest first. */
export const MAX_PERSON_DELIVERIES = 100;

/** The mailings sent, or meant, to one person, newest first. */
export const personDeliveryListSchema = z.object({
  deliveries: z.array(
    deliverySchema.omit({ personId: true, retries: true }).extend({
      mailingId: idSchema,
      mailingName: z.string(),
      subject: z.string(),
    }),
  ),
});

export type PersonDeliveryList = z.infer<typeof personDeliveryListSchema>;
