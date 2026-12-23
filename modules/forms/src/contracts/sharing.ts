// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How people reach a form: its page on the portal, and, for a form anyone can
// answer, a frame on the funder's own website (ADR 0035). `embed` is null
// when this install serves no embeds, which only its operator can change. The
// websites allowed to show a frame are the funder's own list, kept in
// settings by someone with `platform.settings.manage`; whoever builds forms
// reads it here so they know where the code will work.

import { defineRoute } from '@pixel-scientists/domain/api';
import { MAX_EMBED_ORIGINS } from '@pixel-scientists/domain/platform/settings';
import { z } from 'zod';

import { classified, idSchema } from './schemas.ts';

export const formEmbedSchema = classified(
  z.strictObject({
    /** What the frame loads. */
    address: z.url(),
    /** The script that fits the frame to the form. The frame works without it. */
    script: z.url(),
    /** The websites the browser lets show the frame, such as `https://www.example.org`. */
    websites: z.array(z.string()).max(MAX_EMBED_ORIGINS),
  }),
  { address: 'public', script: 'public', websites: 'internal' },
);

export type FormEmbed = z.infer<typeof formEmbedSchema>;

export const formSharingSchema = classified(
  z.strictObject({
    published: z.boolean(),
    /** Whether the published version, and the form as it is now set, take answers from anyone. */
    anyone: z.boolean(),
    /** The form's page on the portal. */
    link: z.url(),
    embed: formEmbedSchema.nullable(),
  }),
  { published: 'internal', anyone: 'internal', link: 'public', embed: 'internal' },
);

export type FormSharing = z.infer<typeof formSharingSchema>;

export const getFormSharing = defineRoute({
  audience: 'console',
  module: 'forms',
  scope: 'tenant',
  permission: 'forms.forms.manage',
  method: 'GET',
  path: '/console/forms/:formId/sharing',
  summary: "Read a form's address, and the address and websites of its frame",
  params: z.strictObject({ formId: idSchema }),
  responses: { 200: formSharingSchema },
});

export const sharingRoutes = { getFormSharing } as const;
