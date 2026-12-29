// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stories: staff's words about work the funder supports, published only
// with the consent of the people in them. Each person's consent is recorded
// against the story with the day and how it was given. A story is published
// only while everyone recorded against it has consent that holds and is
// still on record. Withdrawing a consent takes a published story down at
// once, and the story keeps why. Once published its words never change;
// once taken down it stays down, and a new story is written to publish
// again.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { engageMessages, says } from './messages.ts';
import { storyPictureSchema } from './pictures.ts';
import { choice, countSchema, line, paragraphs, timestampSchema } from './schemas.ts';

/** The limit of a story's words. */
export const MAX_STORY = 20_000;

/** The most people one story records consent for. */
export const MAX_STORY_PEOPLE = 50;

export const storyStates = ['draft', 'published', 'withdrawn'] as const;

export type StoryState = (typeof storyStates)[number];

/** How a person gave consent. */
export const consentWays = ['in_writing', 'by_email', 'online_form', 'verbally'] as const;

export type ConsentWay = (typeof consentWays)[number];

/** Why a person's consent ended. */
export const consentEndings = ['person_asked', 'no_longer_accurate', 'recorded_in_error'] as const;

export type ConsentEnding = (typeof consentEndings)[number];

/** Why a published story was taken down. */
export const storyEndings = ['consent_withdrawn', 'person_gone', 'staff_decision'] as const;

export type StoryEnding = (typeof storyEndings)[number];

const dateSchema = z.iso.date();

export const storyInputSchema = z.strictObject({
  title: line(200, engageMessages.storyTitle),
  body: paragraphs(MAX_STORY),
});

export type StoryInput = z.infer<typeof storyInputSchema>;

export const consentInputSchema = z.strictObject({
  /** The person in the shared record who agreed to be in the story. */
  personId: idSchema,
  givenOn: z.iso.date(says(engageMessages.givenOn)),
  givenHow: choice(consentWays, engageMessages.consentWay),
  /** Whether they also agreed to their picture being used. */
  coversPictures: z.boolean().optional(),
});

export type ConsentInput = z.infer<typeof consentInputSchema>;

export const consentEndInputSchema = z.strictObject({
  withdrawnOn: z.iso.date(says(engageMessages.withdrawnOn)),
  reason: choice(consentEndings, engageMessages.consentEnding),
});

export type ConsentEndInput = z.infer<typeof consentEndInputSchema>;

export const storyConsentSchema = z.object({
  id: idSchema,
  personId: idSchema,
  /** Null when the record has no name to show. */
  personName: z.string().nullable(),
  /** False once the person is erased or merged away: their consent no longer holds. */
  current: z.boolean(),
  givenOn: dateSchema,
  givenHow: z.enum(consentWays),
  coversPictures: z.boolean(),
  withdrawnOn: dateSchema.nullable(),
  withdrawalReason: z.enum(consentEndings).nullable(),
});

export type StoryConsent = z.infer<typeof storyConsentSchema>;

const storyShape = {
  id: idSchema,
  title: z.string(),
  state: z.enum(storyStates),
  /** Everyone recorded against the story, and how many of their consents hold. */
  people: countSchema,
  consenting: countSchema,
  publishedAt: timestampSchema.nullable(),
  withdrawnAt: timestampSchema.nullable(),
  withdrawalReason: z.enum(storyEndings).nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
};

export const storySummarySchema = z.object(storyShape);

export type StorySummary = z.infer<typeof storySummarySchema>;

export const storySchema = z.object({
  ...storyShape,
  body: z.string(),
  consents: z.array(storyConsentSchema),
  /** In the order they were added, taken away ones included. */
  pictures: z.array(storyPictureSchema),
});

export type Story = z.infer<typeof storySchema>;

/** Newest first. */
export const storyListSchema = z.object({
  stories: z.array(storySummarySchema),
  /** True where there are more than the list holds: the newest are listed. */
  truncated: z.boolean().optional(),
});

export type StoryList = z.infer<typeof storyListSchema>;

/**
 * The stories that are published now, newest first: the words a funder's
 * own website or an agent may show. Only a story whose every consent holds
 * is here.
 */
export const publishedStoriesSchema = z.object({
  stories: z.array(
    z.object({
      id: idSchema,
      title: z.string(),
      body: z.string(),
      publishedAt: timestampSchema,
    }),
  ),
});

export type PublishedStories = z.infer<typeof publishedStoriesSchema>;
