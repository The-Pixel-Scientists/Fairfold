// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fairfold reads of Mailchimp's answers (ADR 0131), and nothing more of
// them: an answer in any other shape is a failure. The names are Mailchimp's.

import { z } from 'zod';

/** A schema whose answer is a `T`, for code that may not import Zod. */
export type Answers<T> = z.ZodType<T>;

const tagSchema = z.object({ name: z.string() });
/** A name as an account keeps it. Anything that is not words, as a field of another type sends, is no name. */
const nameSchema = z.string().nullish().catch(null);
export const memberSchema = z.object({
  status: z.string(),
  // An empty set of fields can come as an empty list.
  merge_fields: z
    .union([z.object({ FNAME: nameSchema, LNAME: nameSchema }), z.tuple([])])
    .nullish(),
  tags: z.array(tagSchema).nullish(),
  last_changed: z.string().nullish(),
});
/** How an address stands once it has been added. */
export const addedSchema = z.object({ status: z.string() });
export const membersSchema = z.object({
  members: z.array(
    z.object({ id: z.string(), status: z.string(), last_changed: z.string().nullish() }),
  ),
});
export const accountSchema = z.object({ account_name: z.string() });
export const listsSchema = z.object({
  lists: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      stats: z.object({ member_count: z.number() }).nullish(),
    }),
  ),
});
export const feedSchema = z.object({
  activity: z.array(z.object({ created_at_timestamp: z.string().nullish() })),
});
export const problemSchema = z.object({ title: z.string() });
