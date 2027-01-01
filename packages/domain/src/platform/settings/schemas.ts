// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A tenant's settings, theme and modules as the console and the public
// tenant routes read and change them (ADR 0016, ADR 0019).

import { z } from 'zod';

import { formatCountrySchema } from '../formats.ts';
import { LOGO_MAX_BYTES } from '../logo.ts';
import { messages } from '../messages.ts';
import { readyModuleIds } from '../modules.ts';
import { brandColourSchema, presets } from '../theme.ts';
import { tokenSetSchema } from '../theme-tokens.ts';

/** The IANA time zones this runtime knows, for the settings screen's list. */
export const timeZones: readonly string[] = Intl.supportedValuesOf('timeZone');

export const timeZoneSchema = z
  .string()
  .refine((zone) => timeZones.includes(zone), { error: messages.chooseAllowedValue });

/**
 * A tenant's name, shown before sign-in and in emails. Control, format,
 * surrogate and line or paragraph separator characters could break a mail
 * header, hide text or reorder it, and Postgres refuses NUL. Every place
 * that sets a name, from settings to the operator command, uses this schema.
 */
export const tenantNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]*$/u, { error: messages.tenantNameHidden })
  .refine((name) => /[\p{L}\p{N}]/u.test(name), { error: messages.tenantNameVisible });

export const settingsSchema = z.strictObject({
  name: tenantNameSchema,
  timeZone: timeZoneSchema,
  /** 1 is January. */
  fiscalYearStartMonth: z.int().min(1).max(12),
  /** The country whose number and date formats the funder uses (ADR 0064). Left out, it stays as it is. */
  formats: formatCountrySchema.optional(),
});

export type Settings = z.infer<typeof settingsSchema>;

/** What the API answers: stored values, which may predate a runtime's list of zones. */
export const settingsResponseSchema = z.object({
  name: z.string(),
  timeZone: z.string(),
  fiscalYearStartMonth: z.int(),
  /** Left out by a server that does not report them. */
  formats: formatCountrySchema.optional(),
  /** When any of the organisation's own settings last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

const hexColour = z.string().regex(/^#[0-9a-f]{6}$/);

/** The theme tokens, and whether a logo exists. The logo itself has its own route. */
export const themeTokensSchema = z.object({
  brandColour: hexColour,
  preset: z.enum(presets),
  hasLogo: z.boolean(),
});

export type ThemeTokens = z.infer<typeof themeTokensSchema>;

/**
 * What the console's theme routes answer: the above, and the funder's own
 * tokens, null while a preset is in use (ADR 0046). Optional until the API
 * stores tokens (S03-14).
 */
export const themeSettingsSchema = themeTokensSchema.extend({
  tokens: tokenSetSchema.nullable().optional(),
  /** When any part of the look last changed (ADR 0089), null until some is saved. Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().nullable().optional(),
});

export type ThemeSettings = z.infer<typeof themeSettingsSchema>;

export const themeTokensChangeSchema = z.strictObject({ tokens: tokenSetSchema });

export const themeChangeSchema = z.strictObject({
  brandColour: brandColourSchema,
  preset: z.enum(presets),
});

/** Base64 of at most LOGO_MAX_BYTES once decoded; the API checks the bytes with checkLogo(). */
const BASE64_MAX_LENGTH = 4 * Math.ceil(LOGO_MAX_BYTES / 3);

function decodedLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

export const logoUploadSchema = z.strictObject({
  data: z
    .base64({ error: messages.logoUnreadable })
    .max(BASE64_MAX_LENGTH, { error: messages.logoTooLarge })
    .refine((data) => decodedLength(data) <= LOGO_MAX_BYTES, { error: messages.logoTooLarge }),
});

/** A switchable module and whether it is on; one with no stored state is on. Also the switch's body. */
export const moduleStateSchema = z.strictObject({
  module: z.enum(readyModuleIds),
  enabled: z.boolean(),
});

export const moduleListSchema = z.object({
  modules: z.array(
    moduleStateSchema.extend({
      /** When it was last switched (ADR 0089), null until it first is. Left out by a server that does not report it. */
      updatedAt: z.iso.datetime().nullable().optional(),
    }),
  ),
});

export type ModuleSwitch = z.infer<typeof moduleListSchema>['modules'][number];

export const publicTenantSchema = z.object({
  name: z.string(),
  theme: themeTokensSchema,
  /** Whether the portal also reads CSS of the funder's own (ADR 0046). Left out by a server that has none. */
  portalCss: z.boolean().optional(),
  /** The country whose number and date formats the funder's pages use. Left out by a server that does not report it. */
  formats: formatCountrySchema.optional(),
  /**
   * The tools with something anyone can read now, such as an open round or a
   * volunteering role. A tool that is off and one with nothing open are left
   * out alike.
   */
  open: z.array(z.enum(readyModuleIds)).default([]),
  /** Only on a hosted demo (ADR 0051), so its sign-in pages can point to the personas. */
  demo: z.literal(true).optional(),
});

export type PublicTenant = z.infer<typeof publicTenantSchema>;
