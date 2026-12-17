// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Mailing templates (#189): staff's reusable words for a mailing, with a
// name for staff, a subject and a message under the same rules as a
// mailing's own. A new mailing copies them and keeps no link, so changing
// a template never changes a mailing. Like a mailing, a template must not
// be about one person; the screen says so beside the box.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { MAX_BODY } from './mailings.ts';
import { engageMessages } from './messages.ts';
import { line, optionalLine, paragraphs, timestampSchema } from './schemas.ts';

/** The most templates a funder keeps. */
export const MAX_TEMPLATES = 200;

export const templateInputSchema = z.strictObject({
  /** For staff only; never sent. */
  name: line(200, engageMessages.templateName),
  subject: optionalLine(200),
  body: paragraphs(MAX_BODY),
});

export type TemplateInput = z.infer<typeof templateInputSchema>;

export const templateSchema = z.object({
  id: idSchema,
  name: z.string(),
  subject: z.string(),
  body: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Template = z.infer<typeof templateSchema>;

/** By name. */
export const templateListSchema = z.object({ templates: z.array(templateSchema) });

export type TemplateList = z.infer<typeof templateListSchema>;
