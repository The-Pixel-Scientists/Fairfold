// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pictures in stories (#400, ADR 0071). Every picture says in words what it
// shows, for people who cannot see it. It records why the funder may use it
// and, if anyone can be recognised, which of the story's people they are:
// each has to have agreed to their picture being used. The file is uploaded
// first, loses whatever the camera hid in it, and is scanned. Pictures are
// added and changed while the story is a draft; one can be taken away at any
// time, which deletes its file.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { engageMessages } from './messages.ts';
import { choice, line, optionalLine, timestampSchema } from './schemas.ts';

/** The largest picture kept, once the console has made it smaller. */
export const MAX_PICTURE_BYTES = 3 * 1024 * 1024;

export const MAX_STORY_PICTURES = 6;
export const MAX_ALT_TEXT = 300;
export const MAX_CAPTION = 300;
export const MAX_CREDIT = 150;

/** Why the funder may use a picture: it is its own, the owner agreed, or it has an open licence. */
export const usageRights = ['own', 'permission', 'licence'] as const;

export type UsageRight = (typeof usageRights)[number];

const words = {
  /** What the picture shows, in words. Required. */
  altText: line(MAX_ALT_TEXT, engageMessages.altText),
  caption: optionalLine(MAX_CAPTION),
  /** Who took it, shown with it. */
  credit: optionalLine(MAX_CREDIT),
  usageRight: choice(usageRights, engageMessages.usageRight),
  /** The story's own consents of everyone who can be recognised, or none if nobody can. */
  consentIds: z.array(idSchema).max(50),
  /** Whether anyone can be recognised. */
  showsPeople: z.boolean(),
};

export const pictureInputSchema = z.strictObject({ fileId: idSchema, ...words });

export type PictureInput = z.infer<typeof pictureInputSchema>;

export const pictureChangeSchema = z.strictObject(words);

export type PictureChange = z.infer<typeof pictureChangeSchema>;

export const storyPictureSchema = z.object({
  id: idSchema,
  altText: z.string(),
  caption: z.string(),
  credit: z.string(),
  usageRight: z.enum(usageRights),
  showsPeople: z.boolean(),
  consentIds: z.array(idSchema),
  /** Whether everyone who can be recognised agreed to their picture, and still does. */
  agreed: z.boolean(),
  /** When it was taken away and its file deleted. */
  removedAt: timestampSchema.nullable(),
  updatedAt: timestampSchema,
});

export type StoryPicture = z.infer<typeof storyPictureSchema>;
