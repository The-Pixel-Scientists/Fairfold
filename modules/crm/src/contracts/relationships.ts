// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Relationships with dates between people and organisations (issue 204,
// migration 0301). A link runs from a person or an organisation to an
// organisation: a trustee, a member of staff, an ambassador or an alumnus of
// an organisation, a partner or the parent of one, or a member of a network.
// Fairfold ships those seven kinds, each a key whose words a funder can
// change in its wording settings (`relationship.<key>`), and a funder adds
// its own kinds by name. A link has optional start and end dates and is
// current until it ends. Every link shows on both records and filters
// segments as `relationship`.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { catalogueParams } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { HIDDEN, dateSchema, timestampSchema } from './schemas.ts';

/** The shipped kinds, and the kind of party each may start from. */
export const relationshipKinds = {
  parent_organisation: { from: 'organisation', label: 'Parent organisation' },
  partner: { from: 'organisation', label: 'Partner' },
  alumni: { from: 'person', label: 'Alumni' },
  staff_member: { from: 'person', label: 'Staff member' },
  trustee: { from: 'person', label: 'Trustee' },
  ambassador: { from: 'person', label: 'Ambassador' },
  network_member: { from: 'any', label: 'Network member' },
} as const satisfies Record<string, { from: 'person' | 'organisation' | 'any'; label: string }>;

export type ShippedRelationshipKind = keyof typeof relationshipKinds;

export const shippedRelationshipKinds = Object.keys(relationshipKinds) as [
  ShippedRelationshipKind,
  ...ShippedRelationshipKind[],
];

export const relationshipFromKinds = ['person', 'organisation', 'any'] as const;

export type RelationshipFromKind = (typeof relationshipFromKinds)[number];

export const relationshipMessages = {
  kind: 'Choose what kind of relationship this is.',
  other: 'Choose the organisation.',
  label: 'Enter a name for this kind of relationship, of 60 characters or fewer.',
  labelHidden: 'Remove line breaks and hidden characters from the name.',
  labelTaken: 'There is already a kind of relationship with this name. Choose a different name.',
  dates: 'The end date must be the same as or after the start date.',
  doesNotFit: 'This kind of relationship does not fit this record. Choose another kind.',
  same: 'A record cannot have a relationship with itself. Choose another organisation.',
  open: 'This relationship is already recorded and has not ended. End it first, or change its dates.',
  notOrganisation: 'A relationship is always with an organisation. Choose an organisation.',
} as const;

const says = (message: (typeof relationshipMessages)[keyof typeof relationshipMessages]) => ({
  error: message,
  params: catalogueParams,
});

/** A shipped kind's key, or the id of one of the funder's own. */
export const relationshipKindRefSchema = z.union([z.enum(shippedRelationshipKinds), idSchema], {
  error: relationshipMessages.kind,
});

const labelSchema = z
  .string()
  .trim()
  .refine((value) => value.length >= 1 && value.length <= 60, {
    ...says(relationshipMessages.label),
    abort: true,
  })
  .refine((value) => !HIDDEN.test(value), says(relationshipMessages.labelHidden));

export const relationshipKindInputSchema = z.strictObject({
  label: labelSchema,
  from: z.enum(relationshipFromKinds),
});

export type RelationshipKindInput = z.input<typeof relationshipKindInputSchema>;

/** A kind a funder can choose: shipped (`id` is its key) or their own (`id` is its id). */
export const relationshipKindSchema = z.object({
  id: z.string(),
  label: z.string(),
  from: z.enum(relationshipFromKinds),
  shipped: z.boolean(),
  archived: z.boolean(),
});

export type RelationshipKind = z.infer<typeof relationshipKindSchema>;

export const relationshipKindListSchema = z.object({ kinds: z.array(relationshipKindSchema) });

export type RelationshipKindList = z.infer<typeof relationshipKindListSchema>;

const datesRefine = (value: { startsOn?: string | null; endsOn?: string | null }) =>
  value.startsOn === null ||
  value.startsOn === undefined ||
  value.endsOn === null ||
  value.endsOn === undefined ||
  value.endsOn >= value.startsOn;

export const relationshipInputSchema = z
  .strictObject({
    kind: relationshipKindRefSchema,
    /** The organisation at the other end. */
    organisationId: idSchema,
    startsOn: dateSchema.nullable().optional(),
    endsOn: dateSchema.nullable().optional(),
  })
  .refine(datesRefine, { ...says(relationshipMessages.dates), path: ['endsOn'] });

export type RelationshipInput = z.input<typeof relationshipInputSchema>;

export const relationshipDatesSchema = z
  .strictObject({
    startsOn: dateSchema.nullable(),
    endsOn: dateSchema.nullable(),
  })
  .refine(datesRefine, { ...says(relationshipMessages.dates), path: ['endsOn'] });

export type RelationshipDates = z.input<typeof relationshipDatesSchema>;

/** A link as seen from one party's record: the other party, which way it runs, and its dates. */
export const relationshipSchema = z.object({
  id: idSchema,
  kind: z.string(),
  kindLabel: z.string(),
  /** `from` when this record is the person or organisation the link starts from. */
  side: z.enum(['from', 'to']),
  other: z.object({
    id: idSchema,
    kind: z.enum(['person', 'organisation']),
    name: z.string().nullable(),
  }),
  startsOn: dateSchema.nullable(),
  endsOn: dateSchema.nullable(),
  current: z.boolean(),
  updatedAt: timestampSchema,
});

export type Relationship = z.infer<typeof relationshipSchema>;

export const relationshipListSchema = z.object({ relationships: z.array(relationshipSchema) });

export type RelationshipList = z.infer<typeof relationshipListSchema>;

const manage = {
  audience: 'console',
  module: 'crm',
  permission: 'crm.records.manage',
  scope: 'tenant',
} as const;
const read = { ...manage, permission: 'crm.records.read' } as const;
const party = z.strictObject({ partyId: idSchema });

export const listRelationshipKinds = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/crm/relationship-kinds',
  outside: { carries: 'internal' },
  summary: "List the kinds of relationship: Fairfold's and the funder's own",
  responses: { 200: relationshipKindListSchema },
});

export const addRelationshipKind = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/crm/relationship-kinds',
  summary: 'Add a kind of relationship of your own',
  body: relationshipKindInputSchema,
  responses: { 201: relationshipKindSchema },
});

export const archiveRelationshipKind = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/crm/relationship-kinds/:kindId/archive',
  summary: 'Stop offering one of your own kinds of relationship; links of that kind stay',
  params: z.strictObject({ kindId: idSchema }),
  responses: { 200: relationshipKindSchema },
});

export const listRelationships = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/crm/parties/:partyId/relationships',
  outside: { carries: 'personal' },
  summary: "List an organisation's or person's relationships, both ways, current first",
  params: party,
  responses: { 200: relationshipListSchema },
});

export const addRelationship = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/crm/parties/:partyId/relationships',
  outside: { carries: 'personal' },
  summary: 'Record a relationship from this organisation or person to an organisation',
  params: party,
  body: relationshipInputSchema,
  responses: { 201: relationshipSchema },
});

export const changeRelationshipDates = defineRoute({
  ...manage,
  method: 'PUT',
  path: '/console/crm/parties/:partyId/relationships/:relationshipId/dates',
  outside: { carries: 'personal' },
  summary: 'Change when a relationship started or ended; ending it keeps it on both records',
  refusesStale: true,
  params: z.strictObject({ partyId: idSchema, relationshipId: idSchema }),
  body: relationshipDatesSchema,
  responses: { 200: relationshipSchema },
});

export const relationshipRoutes = {
  listRelationshipKinds,
  addRelationshipKind,
  archiveRelationshipKind,
  listRelationships,
  addRelationship,
  changeRelationshipDates,
} as const;
