// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Partners and collaborators on applications and grants (#195, migration
// 0283). The applying organisation is the lead; each partner is another
// organisation (with a contact person if staff know one) or a person on
// their own, with a role whose words each funder sets, an optional share of
// the grant and a short note. Staff who can read submissions see partners
// on the application, on the grant and on each partner's CRM record; staff
// who can triage add, change and remove them.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/** The partner roles every funder starts with, and the words shipped for each. */
export const defaultPartnerRoles = {
  joint_applicant: 'Joint applicant',
  delivery_partner: 'Delivery partner',
  co_funder: 'Co-funder',
  adviser: 'Adviser',
  collaborator: 'Collaborator',
} as const;

export type PartnerRole = keyof typeof defaultPartnerRoles;

export const partnerRoleSchema = z.enum(
  Object.keys(defaultPartnerRoles) as [PartnerRole, ...PartnerRole[]],
);

const party = z.object({
  id: idSchema,
  /** Empty for an organisation or person whose name is gone, as after erasure. */
  name: z.string(),
  /** False once merged into another record or erased. */
  current: z.boolean(),
});

const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

export const partnerSchema = z.object({
  id: idSchema,
  /** A role as stored: a wording key segment. */
  role: z.string(),
  organisation: party.nullable(),
  person: party.nullable(),
  shareMinor: z.int().nullable(),
  note: z.string(),
  addedBy: member,
  addedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type Partner = z.infer<typeof partnerSchema>;

export const partnerListSchema = z.object({
  /** The applying organisation, which leads the work. */
  lead: z.object({ id: idSchema, name: z.string() }),
  partners: z.array(partnerSchema),
  /** The round's currency, which every amount here is in. */
  currency: currencySchema,
  /**
   * What the partners' shares add up to, and the award where there is one, both in minor units.
   * An award whose offer was withdrawn is none.
   */
  sharedMinor: z.int(),
  awardMinor: z.int().nullable(),
});

export type PartnerList = z.infer<typeof partnerListSchema>;

const share = z.int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().default(null);
const note = z.string().trim().max(1000).default('');

export const partnerInputSchema = z
  .strictObject({
    role: partnerRoleSchema,
    organisationId: idSchema.nullable().default(null),
    /** The partner organisation's contact, or a person who is a partner on their own. */
    personId: idSchema.nullable().default(null),
    shareMinor: share,
    note,
  })
  .refine((input) => input.organisationId !== null || input.personId !== null, {
    error: 'Choose an organisation or a person.',
    path: ['organisationId'],
  });

export type PartnerInput = z.input<typeof partnerInputSchema>;

export const partnerChangeSchema = z.strictObject({
  role: partnerRoleSchema,
  personId: idSchema.nullable().default(null),
  shareMinor: share,
  note,
});

export type PartnerChange = z.input<typeof partnerChangeSchema>;

/** Where an organisation or person is a partner, for their record in CRM. */
export const partnershipsQuerySchema = z
  .strictObject({ organisation: idSchema.optional(), person: idSchema.optional() })
  .refine((query) => (query.organisation === undefined) !== (query.person === undefined), {
    error: 'Give an organisation or a person, not both.',
  });

export type PartnershipsQuery = z.input<typeof partnershipsQuerySchema>;

export const partnershipSchema = z.object({
  partnerId: idSchema,
  role: z.string(),
  /** The round's currency, which the share and the award are in. */
  currency: currencySchema,
  shareMinor: z.int().nullable(),
  submission: z.object({
    id: idSchema,
    lead: z.object({ id: idSchema, name: z.string() }),
    programme: z.object({ id: idSchema, title: z.string() }),
    round: z.object({ id: idSchema, title: z.string() }),
    /** The award, once one is released; null before or without one. */
    awardMinor: z.int().nullable(),
    /** Whether the funder has withdrawn the offer since. Absent when it has not. */
    offerWithdrawn: z.literal(true).optional(),
  }),
});

export type Partnership = z.infer<typeof partnershipSchema>;

export const partnershipsSchema = z.object({ partnerships: z.array(partnershipSchema) });

export type Partnerships = z.infer<typeof partnershipsSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.applications.triage' } as const;

const submission = z.strictObject({ submissionId: idSchema });
const onePartner = z.strictObject({ submissionId: idSchema, partnerId: idSchema });

export const listPartners = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/partners',
  summary: 'List the lead organisation and partners on an application or grant',
  params: submission,
  responses: { 200: partnerListSchema },
});

export const addPartner = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/partners',
  summary: 'Add a partner organisation or person to an application or grant',
  params: submission,
  body: partnerInputSchema,
  responses: { 200: partnerListSchema },
});

export const changePartner = defineRoute({
  ...change,
  method: 'PUT',
  path: '/console/submissions/:submissionId/partners/:partnerId',
  refusesStale: true,
  summary: "Change a partner's role, contact, share or note",
  params: onePartner,
  body: partnerChangeSchema,
  responses: { 200: partnerListSchema },
});

export const removePartner = defineRoute({
  ...change,
  method: 'DELETE',
  path: '/console/submissions/:submissionId/partners/:partnerId',
  summary: 'Remove a partner from an application or grant',
  params: onePartner,
  responses: { 200: partnerListSchema },
});

export const listPartnerships = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/partnerships',
  summary: 'List the applications and grants an organisation or person is a partner on',
  query: partnershipsQuerySchema,
  responses: { 200: partnershipsSchema },
});

export const partnerRoutes = {
  listPartners,
  addPartner,
  changePartner,
  removePartner,
  listPartnerships,
} as const;

export const partnerMessages = {
  lead: 'That organisation leads this application, so it cannot be a partner on it too.',
  twice: 'That organisation or person is already a partner on this application.',
  unknownOrganisation: 'We could not find that organisation. Choose it again.',
  unknownPerson: 'We could not find that person. Choose them again.',
  erased: 'That record was erased, so it cannot be a partner.',
} as const;
