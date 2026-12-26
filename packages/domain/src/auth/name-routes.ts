// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own name at the active organisation, which colleagues read
// beside their work. An account starts with an email address and no name, so
// a colleague who joins from an invitation has to be able to add one. It is
// the name on their own person record there, the same one an applicant
// changes on the applicant site. Changing it needs no step-up.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';

const own = {
  audience: 'auth',
  module: 'platform',
  permission: null,
  scope: null,
  session: 'complete',
  path: '/auth/account/name',
} as const;

/** Line breaks and characters that hide or reorder text; Postgres also refuses NUL. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const part = (empty: string) =>
  z
    .string()
    .trim()
    .min(1, { error: empty })
    .max(100, { error: 'Use 100 characters or fewer.' })
    .refine((value) => !HIDDEN.test(value), {
      error: 'Remove any line breaks or hidden characters.',
    });

export const ownNameInputSchema = z.strictObject({
  givenName: part('Enter your first name.'),
  familyName: part('Enter your last name.'),
});

/** Null until the member, or somebody who keeps the shared record, has given one. */
export const ownNameSchema = z.strictObject({
  givenName: z.string().nullable(),
  familyName: z.string().nullable(),
});

export type OwnName = z.infer<typeof ownNameSchema>;

export const getOwnName = defineRoute({
  ...own,
  method: 'GET',
  summary: 'Read your own name, as colleagues at the organisation see it',
  responses: { 200: ownNameSchema },
});

export const changeOwnName = defineRoute({
  ...own,
  method: 'POST',
  summary: 'Give or change your own name, as colleagues at the organisation see it',
  body: ownNameInputSchema,
  responses: { 200: ownNameSchema },
});
