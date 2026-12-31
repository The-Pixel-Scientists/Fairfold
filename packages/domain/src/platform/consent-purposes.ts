// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a person can agree to be contacted about (ADR 0033): the funder's own
// consent purposes (migration 0362). app.tenant.consent_purposes holds them
// as {"purposes": [{"key", "label", "description", "archived"}]}; a tenant
// that has saved none has the default below. A key, once saved, stays: it is
// on consent rows, suppressions, mailings and unsubscribe links, so a funder
// that stops using a purpose archives it. An archived purpose is no longer
// offered to people or to new mailings, and what people chose for it stays on
// record, so an unsubscribe from an old email still works.

import { z } from 'zod';

/** The most purposes a funder keeps, archived ones included. */
export const MAX_CONSENT_PURPOSES = 30;

const MAX_LABEL = 80;
const MAX_DESCRIPTION = 200;

/** The purpose every funder starts with, and the one grant emails to applicants use. */
export const DEFAULT_CONSENT_PURPOSE = 'future_funding';

/** Small letters, digits and underscores, as the consent, suppression and mailing tables check. */
export const consentPurposeKeySchema = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, {
  error: 'A key starts with a small letter and has 2 to 40 small letters, digits or underscores',
});

const words = (max: number, what: string) =>
  z
    .string()
    .trim()
    .max(max, { error: `The ${what} must be ${String(max)} characters or fewer` })
    .regex(/^[^\p{Cc}\p{Cf}]*$/u, { error: `The ${what} must not hold hidden characters` });

/** One purpose as the admin defines it. */
export const consentPurposeDefinitionSchema = z.strictObject({
  key: consentPurposeKeySchema,
  label: words(MAX_LABEL, 'name').min(1, { error: 'Give the purpose a name' }),
  description: words(MAX_DESCRIPTION, 'description').min(1, {
    error: 'Say what people will hear about',
  }),
  archived: z.boolean().default(false),
});

export type ConsentPurposeDefinition = z.infer<typeof consentPurposeDefinitionSchema>;

/** Every purpose a funder has, in the order people see them. At least one is in use. */
export const consentPurposesSettingSchema = z
  .strictObject({
    purposes: z
      .array(consentPurposeDefinitionSchema)
      .min(1, { error: 'Keep at least one purpose' })
      .max(MAX_CONSENT_PURPOSES),
  })
  .superRefine(({ purposes }, issue) => {
    const keys = purposes.map(({ key }) => key);
    if (new Set(keys).size !== keys.length) {
      issue.addIssue({
        code: 'custom',
        path: ['purposes'],
        message: 'Each purpose needs its own key',
      });
    }
    if (purposes.every(({ archived }) => archived)) {
      issue.addIssue({
        code: 'custom',
        path: ['purposes'],
        message: 'Keep at least one purpose in use',
      });
    }
  });

/** What the API answers. */
export const consentPurposesResponseSchema = z.object({
  purposes: z.array(consentPurposeDefinitionSchema),
  /** When any of the organisation's own settings last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type ConsentPurposesSetting = z.infer<typeof consentPurposesSettingSchema>;

/** What a funder has before it saves its own. */
export const defaultConsentPurposes: readonly ConsentPurposeDefinition[] = [
  {
    key: DEFAULT_CONSENT_PURPOSE,
    label: 'Future funding opportunities',
    description: 'News about future funding rounds',
    archived: false,
  },
];

/** The purposes as stored, or the default where none are saved or the stored value does not pass. */
export function readConsentPurposes(stored: unknown): ConsentPurposeDefinition[] {
  const parsed = consentPurposesSettingSchema.safeParse(stored);
  return parsed.success ? parsed.data.purposes : [...defaultConsentPurposes];
}

/** A key's name for staff, or the key itself for one the funder no longer has. */
export function consentPurposeLabel(
  purposes: readonly ConsentPurposeDefinition[],
  key: string,
): string {
  return purposes.find((purpose) => purpose.key === key)?.label ?? key;
}

/**
 * Why a new list of purposes cannot replace the old, or null: a saved key can
 * be archived but never removed, because consent and mailings name it.
 */
export function consentPurposesChangeProblem(
  was: readonly ConsentPurposeDefinition[],
  now: readonly ConsentPurposeDefinition[],
): string | null {
  const kept = new Set(now.map(({ key }) => key));
  const removed = was.filter(({ key }) => !kept.has(key));
  return removed.length === 0
    ? null
    : `Archive ${removed.map(({ label }) => label).join(', ')} rather than removing it: what people chose for it stays on record`;
}
