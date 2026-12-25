// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a settings change records in `app.config_version` (architecture rule
// 10). The entity type names what changed and the entity id is the id of the
// row changed: `app.tenant`, `app.tenant_theme`, `app.portal_css`, `app.tenant_module`,
// `app.retention_policy` or `app.embed_origin`. The diff lists each changed
// field with its old and new values; a tenant's own word is recorded by its
// key, with null for the shipped default, and its default stages as the
// whole list of names; the logo is recorded by its type and
// SHA-256 digest, never its bytes. A retention period is recorded in days
// only. A funder's own
// tokens are diffed by token, with null where none was set (ADR 0046).
// Stored tokens that no longer pass the checks are cleared as a whole and
// recorded by a marker, never their values.
//
// The wave 1 tools' entries name their own rows. Where an entity holds items
// (checklist items, segment and report filters), a change is listed by path
// as grants' set-up is: a field name, then the item's id and its field. A
// diff holds configuration only, never personal data, so a filter is
// recorded by its field and operator and never the value it matches.
//
// A document template's publish records its version, kind and audience, and
// the merge field ids added or removed, never the body's text (ADR 0040).

import { z } from 'zod';

import { documentKinds, MAX_MERGE_FIELDS } from '../../documents/templates.ts';
import { projectionAudiences } from '../../forms/audience.ts';
import { fieldIdSchema } from '../../forms/definition.ts';
import { logoTypes, presets } from '../theme.ts';
import { fonts, tokenPaths } from '../theme-tokens.ts';
import { MAX_WORD_LENGTH, wordingKeys } from '../wording.ts';
import { embedOriginSchema } from './embed-origins.ts';

export const configEntityTypes = [
  'platform.tenant',
  'platform.theme',
  'platform.portal_css',
  'platform.module',
  'platform.retention',
  'platform.embed_origins',
  'platform.document_template',
  'crm.segment',
  'assure.checklist',
  'forms.form',
  'insight.report_definition',
  'insight.disclosure_rule',
  'impact.framework',
  'privacy.portal_setting',
] as const;

export type ConfigEntityType = (typeof configEntityTypes)[number];

function change<const F extends string, V extends z.ZodType>(field: F, value: V) {
  return z.strictObject({ field: z.literal(field), from: value, to: value });
}

/**
 * The changes at the paths `pattern` allows, each with its old and new
 * values; null where there was none. `max` is the most one version holds.
 */
function pathChanges(pattern: RegExp, max = 1000) {
  const value = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);
  return z
    .array(z.strictObject({ path: z.string().max(200).regex(pattern), from: value, to: value }))
    .min(1)
    .max(max);
}

/** An item's or filter's stable id: a uuid or a form field id. */
const ITEM = String.raw`(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|f_[a-z0-9]{1,32})`;
const UUID = String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`;
const FILTER = String.raw`filters\.${ITEM}\.(?:field|operator)`;
const text = z.string().max(2000);

const hexColour = z.string().regex(/^#[0-9a-f]{6}$/);
const tokenChange = z.strictObject({
  field: z.literal('token'),
  token: z.enum(tokenPaths),
  from: z.union([hexColour, z.number(), z.enum(Object.keys(fonts))]).nullable(),
  to: z.union([hexColour, z.number(), z.enum(Object.keys(fonts))]).nullable(),
});
/** One of a tenant's own words set, changed or, with `to` null, put back to its default. */
const wordChange = z.strictObject({
  field: z.literal('wording'),
  key: z.enum(wordingKeys),
  from: z.string().max(MAX_WORD_LENGTH).nullable(),
  to: z.string().max(MAX_WORD_LENGTH).nullable(),
});
const logo = z
  .strictObject({ type: z.enum(logoTypes), sha256: z.string().regex(/^[0-9a-f]{64}$/) })
  .nullable();

export const configDiffSchemas = {
  'platform.tenant': z
    .array(
      z.discriminatedUnion('field', [
        change('name', z.string()),
        change('timeZone', z.string()),
        change('fiscalYearStartMonth', z.int().min(1).max(12)),
        change('formats', z.string().max(5)),
        wordChange,
        change('defaultStages', z.array(z.string().max(MAX_WORD_LENGTH)).max(10)),
        change('navigation', z.array(z.string().max(120)).max(40)),
        change('customFields', z.array(z.string().max(120)).max(40)),
        change('consentPurposes', z.array(z.string().max(160)).max(30)),
      ]),
    )
    .min(1),
  'platform.theme': z
    .array(
      z.discriminatedUnion('field', [
        change('brandColour', hexColour),
        change('preset', z.enum(presets)),
        change('logo', logo),
        tokenChange,
        z.strictObject({ field: z.literal('tokens'), from: z.literal('unusable'), to: z.null() }),
      ]),
    )
    .min(1),
  // The published stylesheet's digest, null for none (ADR 0046).
  'platform.portal_css': z.tuple([
    change(
      'css',
      z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .nullable(),
    ),
  ]),
  'platform.module': z.tuple([change('enabled', z.boolean())]),
  // Changed only under platform.retention.manage, which takes step-up.
  'platform.retention': z.tuple([change('days', z.int().min(1).max(36_500))]),
  // One origin added (from null) or removed (to null); the entity id is its row's id.
  'platform.embed_origins': z.tuple([
    change('origin', embedOriginSchema.nullable()).refine(
      ({ from, to }) => (from === null) !== (to === null),
    ),
  ]),
  // The entity id is the template's; the first publish is from null.
  'platform.document_template': z
    .array(
      z.discriminatedUnion('field', [
        change('version', z.int().min(1).nullable()),
        change('kind', z.enum(documentKinds).nullable()),
        change('audience', z.enum(projectionAudiences).nullable()),
        z.strictObject({
          field: z.literal('mergeFields'),
          added: z.array(fieldIdSchema).max(MAX_MERGE_FIELDS),
          removed: z.array(fieldIdSchema).max(MAX_MERGE_FIELDS),
        }),
      ]),
    )
    .min(1),
  'crm.segment': pathChanges(new RegExp(`^(?:name|description|${FILTER})$`)),
  'assure.checklist': pathChanges(
    new RegExp(`^(?:name|description|items\\.${ITEM}\\.(?:label|help|kind|required|position))$`),
  ),
  'forms.form': z
    .array(
      z.discriminatedUnion('field', [
        change('title', text),
        change('description', text.nullable()),
        change('respondents', z.enum(['signed_in', 'anonymous', 'both'])),
        change(
          'kind',
          z.enum(['feedback', 'survey', 'registration', 'enquiry', 'interest', 'other']),
        ),
        change('opensAt', z.iso.datetime().nullable()),
        change('closesAt', z.iso.datetime().nullable()),
        // Changed only under forms.retention.manage, which takes step-up.
        change('retentionMonths', z.int().min(1)),
        change('confirmationMessage', text.nullable()),
        change('responseLimit', z.int().min(1).nullable()),
        change('waitingList', z.boolean()),
        change('oneEach', z.boolean()),
        change('closedMessage', text),
        change('sendReceipt', z.boolean()),
        change('followUp', z.boolean()),
        change('archivedAt', z.iso.datetime().nullable()),
      ]),
    )
    .min(1),
  'insight.report_definition': pathChanges(
    new RegExp(`^(?:name|description|source|measures\\.${ITEM}|groupBy\\.${ITEM}|${FILTER})$`),
  ),
  'insight.disclosure_rule': z
    .array(
      z.discriminatedUnion('field', [
        change('threshold', z.int().min(1)),
        change('minimumGroup', z.int().min(1)),
      ]),
    )
    .min(1),
  // The largest new framework: 2, with 2 for each of 50 outcomes and 6 for each of 150 indicators.
  'impact.framework': pathChanges(
    new RegExp(
      `^(?:name|description|outcomes\\.${UUID}\\.(?:name|description)|indicators\\.${UUID}\\.(?:outcome|name|unit|unitLabel|direction|aggregation))$`,
    ),
    1002,
  ),
  // How the portal takes requests about people's own data (ADR 0070).
  'privacy.portal_setting': z
    .array(
      z.discriminatedUnion('field', [
        change('takesRequests', z.boolean()),
        change('staffCheck', z.boolean()),
        change('introduction', text),
      ]),
    )
    .min(1),
} as const satisfies Record<ConfigEntityType, z.ZodType>;

export type ConfigDiff<T extends ConfigEntityType> = z.infer<(typeof configDiffSchemas)[T]>;
