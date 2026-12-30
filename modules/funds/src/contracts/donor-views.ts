// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a fund's donor said about an award from it (ADR 0133). Staff record
// it: the donor does not sign in. It can be recorded before the award is
// decided, on the application, or after. The organisation decides, whatever
// the donor said, so a view warns whoever chooses the fund and blocks
// nothing. The latest one that has not been taken out is the donor's view.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { fundsMessages } from './messages.ts';
import { choice, dateSchema, dayInRange, paragraphs, timestampSchema } from './schemas.ts';

export const donorAnswers = ['suggested', 'agreed', 'declined', 'no_reply'] as const;

export type DonorAnswer = (typeof donorAnswers)[number];

export const donorAnswerLabels: Readonly<Record<DonorAnswer, string>> = {
  suggested: 'Suggested it',
  agreed: 'Agreed to it',
  declined: 'Would rather not',
  no_reply: 'Asked, with no reply',
};

export const donorViewInputSchema = z.strictObject({
  fundId: idSchema,
  answer: choice(donorAnswers, fundsMessages.donorAnswer),
  on: dayInRange,
  note: paragraphs(1000),
});

export type DonorViewInput = z.infer<typeof donorViewInputSchema>;

const named = z.object({ id: idSchema, name: z.string() });

export const donorViewSchema = z.object({
  id: idSchema,
  fund: named,
  /** Who said it. A fund whose donor has changed since keeps what the last one said. */
  donor: z.string(),
  answer: z.enum(donorAnswers),
  on: dateSchema,
  note: z.string(),
  /** Whether it is the one that stands for its fund: the latest of the donor it has now. */
  latest: z.boolean(),
  /** Who recorded it. Null where they have left. */
  addedBy: z.string().nullable(),
  addedAt: timestampSchema,
});

export type DonorView = z.infer<typeof donorViewSchema>;

/** What donors said about one award, the latest first, and the open funds with a donor to ask. */
export const donorViewsSchema = z.object({
  views: z.array(donorViewSchema),
  funds: z.array(named.extend({ donor: z.string(), asked: z.boolean() })),
});

export type DonorViews = z.infer<typeof donorViewsSchema>;

/** The view that stands for each fund: the latest day's, and the last recorded of that day. */
export function latestViews<
  T extends { readonly fundId: string; readonly on: string; readonly addedAt: string },
>(views: readonly T[]): ReadonlyMap<string, T> {
  const latest = new Map<string, T>();
  for (const view of views) {
    const so = latest.get(view.fundId);
    if (so === undefined || view.on > so.on || (view.on === so.on && view.addedAt > so.addedAt)) {
      latest.set(view.fundId, view);
    }
  }
  return latest;
}
