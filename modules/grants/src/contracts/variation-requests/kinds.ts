// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The kinds of change a grant can have, as an organisation names them
// (ADR 0097). What each does is fixed: a report's date, the end date, money
// between budget lines, the award, or something only words describe. What
// each is called, how it is explained, and whether it is used are the
// organisation's own. A tenant that has saved nothing has what ships. A kind
// it stops using is offered to nobody, and an ask of that kind already made
// is still answered.

import { idSchema } from '@pixel-scientists/domain';
import { catalogueParams, inOurWords, LANGUAGE } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

export const variationRequestKinds = {
  report: { label: 'A later report date', about: 'Send a progress report later than planned.' },
  time: { label: 'More time', about: 'Finish the work later than planned.' },
  budget: {
    label: 'Move money between budget lines',
    about: 'Spend the same award differently.',
  },
  amount: { label: 'A different award', about: 'More or less money than was agreed.' },
  other: { label: 'Something else', about: 'Any other change to what was agreed.' },
} as const;

export type VariationRequestKind = keyof typeof variationRequestKinds;

/** A kind's name as it reads inside a sentence: "a later report date". A name that starts with capitals keeps them. */
export const labelInSentence = (label: string): string =>
  /^\p{Lu}(?!\p{Lu})/u.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;

/** Where in an application's conversations a change was asked for. */
export const askedInSchema = z.object({ conversationId: idSchema, messageId: idSchema });

export type AskedIn = z.infer<typeof askedInSchema>;

const kinds = Object.keys(variationRequestKinds) as [
  VariationRequestKind,
  ...VariationRequestKind[],
];

export const variationRequestKindSchema = z.enum(kinds);

export const changeKindMessages = {
  label: 'Give it a name.',
  labelTooLong: 'Keep the name to 60 characters or fewer.',
  aboutTooLong: 'Keep this to 200 characters or fewer.',
  hidden: 'Remove hidden characters.',
  labelOnce: 'Two kinds have this name. Give each its own.',
  every: 'Send every kind once.',
} as const;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const words = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .refine((value) => value.length <= max, { ...inOurWords(tooLong), abort: true })
    .refine((value) => !HIDDEN.test(value), inOurWords(changeKindMessages.hidden));

export const changeKindSchema = z.strictObject({
  kind: variationRequestKindSchema,
  label: words(60, changeKindMessages.labelTooLong).refine(
    (value) => value !== '',
    inOurWords(changeKindMessages.label),
  ),
  /** One line under the name, where somebody chooses between them. */
  about: words(200, changeKindMessages.aboutTooLong),
  used: z.boolean(),
});

export type ChangeKind = z.infer<typeof changeKindSchema>;

export const shippedChangeKinds: readonly ChangeKind[] = kinds.map((kind) => ({
  kind,
  ...variationRequestKinds[kind],
  used: true,
}));

export const changeKindsInputSchema = z.strictObject({
  kinds: z.array(changeKindSchema).superRefine((given, context) => {
    if (
      given.length !== kinds.length ||
      new Set(given.map(({ kind }) => kind)).size < kinds.length
    ) {
      context.addIssue({
        code: 'custom',
        message: changeKindMessages.every,
        params: catalogueParams,
      });
      return;
    }
    const seen = new Set<string>();
    given.forEach(({ label }, index) => {
      const name = label.toLocaleLowerCase(LANGUAGE);
      if (seen.has(name)) {
        context.addIssue({
          code: 'custom',
          path: [index, 'label'],
          message: changeKindMessages.labelOnce,
          params: catalogueParams,
        });
      }
      seen.add(name);
    });
  }),
});

export type ChangeKindsInput = z.input<typeof changeKindsInputSchema>;

export const savedChangeKindsSchema = z.strictObject({
  kinds: z.array(changeKindSchema),
  /** When they were last saved; null while they are what ships. */
  updatedAt: z.iso.datetime().nullable(),
});

export type SavedChangeKinds = z.infer<typeof savedChangeKindsSchema>;
