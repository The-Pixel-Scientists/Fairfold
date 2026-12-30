// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own words for its kinds of fund. Each type has one of
// four treatments, the terms the charities SORP reports funds under, which
// is what the checks and the totals read. Everything else about a type is
// the organisation's to choose. A type is archived, never removed, so a
// fund never loses its type.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { fundsMessages, says } from './messages.ts';
import { choice, line, paragraphs, timestampSchema, whole } from './schemas.ts';

export const treatments = ['unrestricted', 'designated', 'restricted', 'endowment'] as const;

export type Treatment = (typeof treatments)[number];

export const treatmentLabels: Readonly<Record<Treatment, string>> = {
  unrestricted: 'Unrestricted',
  designated: 'Designated',
  restricted: 'Restricted',
  endowment: 'Endowment',
};

/** What each treatment means, for whoever sets up a type. */
export const treatmentHints: Readonly<Record<Treatment, string>> = {
  unrestricted: 'The trustees may spend it on anything the charity is for.',
  designated: 'Unrestricted money the trustees have set aside for a purpose, and may take back.',
  restricted: 'The donor said what it is for, so it can only be spent on that.',
  endowment: 'Capital the charity must keep or invest, and may only spend as the gift allows.',
};

/** Whether a donor's wishes bind how the money is spent. */
export const isBound = (treatment: Treatment): boolean =>
  treatment === 'restricted' || treatment === 'endowment';

export const MAX_FUND_TYPES = 30;
export const DEFAULT_WARN_DAYS = 90;

export const fundTypeSchema = z.object({
  key: z
    .string()
    .refine((value) => /^[a-z][a-z0-9_]{1,39}$/.test(value), says(fundsMessages.typeKey)),
  label: line(60, fundsMessages.typeLabel),
  treatment: choice(treatments, fundsMessages.treatment),
  description: paragraphs(500),
  archived: z.boolean(),
});

export type FundType = z.infer<typeof fundTypeSchema>;

export const shippedFundTypes: readonly FundType[] = treatments.map((treatment) => ({
  key: treatment,
  label: treatmentLabels[treatment],
  treatment,
  description: treatmentHints[treatment],
  archived: false,
}));

export const fundSettingsInputSchema = z
  .strictObject({
    types: z
      .array(fundTypeSchema.strict())
      .min(1)
      .max(MAX_FUND_TYPES, says(fundsMessages.typeLimit)),
    /** Days ahead that a fund's last day to spend counts as coming up. */
    warnDays: whole(1, 730, fundsMessages.warnDays),
    /** Where income goes that nobody named a fund for. None leaves it in no fund. */
    incomeFundId: idSchema.nullable(),
  })
  .superRefine(({ types }, ctx) => {
    const once = (path: 'key' | 'label', read: (type: FundType) => string) => {
      const seen = new Set<string>();
      types.forEach((type, index) => {
        if (seen.has(read(type))) {
          ctx.addIssue({
            code: 'custom',
            path: ['types', index, path],
            message: fundsMessages.typeOnce,
            params: says(fundsMessages.typeOnce).params,
          });
        }
        seen.add(read(type));
      });
    };
    once('key', (type) => type.key);
    once('label', (type) => type.label.toLowerCase());
    if (types.every((type) => type.archived)) {
      ctx.addIssue({
        code: 'custom',
        path: ['types'],
        message: fundsMessages.typeOpen,
        params: says(fundsMessages.typeOpen).params,
      });
    }
  });

export type FundSettingsInput = z.infer<typeof fundSettingsInputSchema>;

export const fundSettingsSchema = z.object({
  types: z.array(fundTypeSchema),
  warnDays: z.int(),
  incomeFundId: idSchema.nullable(),
});

export type FundSettings = z.infer<typeof fundSettingsSchema>;

/** As they are read, with when they were last saved: null until the organisation saves some. */
export const savedFundSettingsSchema = fundSettingsSchema.extend({
  updatedAt: timestampSchema.nullable(),
});

export type SavedFundSettings = z.infer<typeof savedFundSettingsSchema>;

export const shippedFundSettings: FundSettings = {
  types: [...shippedFundTypes],
  warnDays: DEFAULT_WARN_DAYS,
  incomeFundId: null,
};
