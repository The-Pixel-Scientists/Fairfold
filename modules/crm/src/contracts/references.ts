// SPDX-License-Identifier: AGPL-3.0-or-later
//
// External references (ADR 0008, ADR 0017): the id an organisation or person
// has in another system, kept for a later sync through `connect`. A
// reference is a pointer only: no credentials, tokens or sync state, and it
// never links or changes the party. One system and id is held once in the
// funder's records; a second answers 409. `other` may name one of the
// systems the funder brings data from (ADR 0067), so two of them can use the
// same number.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { catalogueParams } from '@pixel-scientists/domain/platform';
import { partyKindSchema } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

import { crmMessages, says } from './messages.ts';
import { choice, timestampSchema } from './schemas.ts';

export const externalSystems = ['twenty', 'salesforce', 'other', 'orcid'] as const;

export type ExternalSystem = (typeof externalSystems)[number];

/** Letters, digits, dots, hyphens, underscores and colons, starting with a letter or digit. */
export const EXTERNAL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

export const EXTERNAL_URL_MAX = 500;

/** An https address with a host name and no user name or password, of at most EXTERNAL_URL_MAX characters. */
export function isExternalUrl(value: string): boolean {
  if (value.length > EXTERNAL_URL_MAX || !value.startsWith('https://') || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.hostname.includes('.')
  );
}

/** An ORCID iD as ORCID writes it: four groups of four, the last character a digit or X. */
export const ORCID = /^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$/;

/** Whether an ORCID iD's last character is its ISO 7064 MOD 11-2 check digit. */
export function isOrcidChecksum(value: string): boolean {
  const digits = value.replaceAll('-', '');
  let total = 0;
  for (const digit of digits.slice(0, 15)) total = (total + Number(digit)) * 2;
  const result = (12 - (total % 11)) % 11;
  return digits.at(15) === (result === 10 ? 'X' : String(result));
}

/** An ORCID iD as typed, bare or as its orcid.org address, written as ORCID writes it. */
export function normaliseOrcid(value: string): string {
  const bare = value
    .trim()
    .replace(/^https?:\/\/(?:www\.)?orcid\.org\//i, '')
    .replace(/\s+/g, '')
    .toUpperCase();
  return /^[0-9]{15}[0-9X]$/.test(bare) ? bare.replace(/(.{4})(?=.)/g, '$1-') : bare;
}

/** An ORCID iD's own address at orcid.org. */
export const orcidUrl = (id: string) => `https://orcid.org/${id}`;

/** One of the funder's own systems by its name, in any case (ADR 0067). */
const sourceNameSchema = z.string().trim().min(1).max(60);

export const externalReferenceInputSchema = z
  .strictObject({
    system: choice(externalSystems, crmMessages.externalSystem),
    externalId: z.string().trim(),
    /** For `other`, which of the funder's own systems, by the name it has under Bring data in. */
    source: sourceNameSchema.optional(),
    url: z.string().trim().refine(isExternalUrl, says(crmMessages.externalUrl)).optional(),
  })
  .overwrite((input) =>
    input.system === 'orcid'
      ? { system: input.system, externalId: normaliseOrcid(input.externalId) }
      : input,
  )
  .superRefine((input, ctx) => {
    if (input.system === 'orcid') {
      if (!ORCID.test(input.externalId) || !isOrcidChecksum(input.externalId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['externalId'],
          message: crmMessages.orcid,
          params: catalogueParams,
        });
      }
      return;
    }
    if (input.source !== undefined && input.system !== 'other') {
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: crmMessages.referenceSource,
        params: catalogueParams,
      });
    }
    if (!EXTERNAL_ID.test(input.externalId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['externalId'],
        message: crmMessages.externalId,
        params: catalogueParams,
      });
    }
  });

export type ExternalReferenceInput = z.input<typeof externalReferenceInputSchema>;

export const externalReferenceSchema = z.strictObject({
  id: idSchema,
  system: z.enum(externalSystems),
  /** For `other`, the funder's name for the system, where the reference has one. */
  source: z.string().nullable(),
  externalId: z.string(),
  url: z.string().nullable(),
  addedAt: timestampSchema,
});

export type ExternalReference = z.infer<typeof externalReferenceSchema>;

const references = {
  audience: 'console',
  module: 'crm',
  permission: 'crm.records.manage',
  scope: 'tenant',
} as const;

export const listExternalReferences = defineRoute({
  ...references,
  permission: 'crm.records.read',
  method: 'GET',
  path: '/console/crm/parties/:partyId/external-references',
  outside: { carries: 'personal' },
  summary: "List an organisation's or person's external references",
  params: z.strictObject({ partyId: idSchema }),
  responses: {
    200: z.strictObject({
      references: z.array(externalReferenceSchema),
      /** The funder's own systems, by name, for a new reference to one. */
      sources: z.array(z.string()),
    }),
  },
});

/** The organisation or person holding an id from another system, by our own id; null where none does. */
export const externalReferenceMatchSchema = z.strictObject({
  match: z.strictObject({ partyId: idSchema, kind: partyKindSchema }).nullable(),
});

export type ExternalReferenceMatch = z.infer<typeof externalReferenceMatchSchema>;

/**
 * Finds a record by its id in another system, so that a program keeping two
 * systems in step can tell whether to add a record or change one (ADR 0066).
 */
export const findByExternalReference = defineRoute({
  ...references,
  permission: 'crm.records.read',
  method: 'POST',
  path: '/console/crm/external-references/match',
  outside: { carries: 'personal', reads: true },
  summary: 'Find the organisation or person that has an id in another system',
  body: z.strictObject({
    system: z.enum(externalSystems),
    /** Left out, only a reference that names no system of the funder's own matches. */
    source: sourceNameSchema.optional(),
    externalId: z.string().regex(EXTERNAL_ID),
  }),
  responses: { 200: externalReferenceMatchSchema },
});

export const addExternalReference = defineRoute({
  ...references,
  method: 'POST',
  idempotent: true,
  path: '/console/crm/parties/:partyId/external-references',
  outside: { carries: 'personal' },
  summary: 'Add the id an organisation or person has in another system',
  params: z.strictObject({ partyId: idSchema }),
  body: externalReferenceInputSchema,
  responses: { 201: externalReferenceSchema },
});

export const removeExternalReference = defineRoute({
  ...references,
  method: 'DELETE',
  path: '/console/crm/parties/:partyId/external-references/:referenceId',
  summary: 'Remove an external reference',
  params: z.strictObject({ partyId: idSchema, referenceId: idSchema }),
  responses: { 204: null },
});

export const referenceRoutes = {
  listExternalReferences,
  findByExternalReference,
  addExternalReference,
  removeExternalReference,
} as const;
