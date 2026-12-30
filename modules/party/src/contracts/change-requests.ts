// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Organisation change requests (#197, migration 0284). Once an
// organisation has applied, its contacts ask for a change of its name,
// type, address or website from the portal, and staff approve or decline
// it. An approval changes the record as a staff change does, so value
// history keeps it. Before the organisation applies, its contacts change
// their details straight away, as they always could.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { addressSchema } from './answers.ts';
import { legalFormSchema } from './lists.ts';
import { organisationDetailsInputSchema } from './records.ts';

export const changeRequestStates = {
  pending: 'Waiting for a decision',
  approved: 'Approved',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
} as const;

export type ChangeRequestState = keyof typeof changeRequestStates;

export const changeRequestStateSchema = z.enum(['pending', 'approved', 'declined', 'withdrawn']);

/** The fields a request may change, by value history field id, and how each reads. */
export const organisationChangeFields = {
  'organisation.name': 'Name',
  'organisation.legal_form': 'Type of organisation',
  'organisation.address_line1': 'Address line 1',
  'organisation.address_line2': 'Address line 2',
  'organisation.address_town': 'Town or city',
  'organisation.address_postcode': 'Postcode',
  'organisation.address_country_code': 'Country',
  'organisation.website': 'Website',
} as const;

export type OrganisationChangeField = keyof typeof organisationChangeFields;

const changeFieldSchema = z.enum(
  Object.keys(organisationChangeFields) as [OrganisationChangeField, ...OrganisationChangeField[]],
);

/** An organisation's details, as they are or as proposed; null once erased. */
export const organisationDetailsSchema = z.object({
  name: z.string(),
  legalForm: legalFormSchema,
  registeredAddress: addressSchema,
  website: z.string().nullable(),
});

export type OrganisationDetails = z.infer<typeof organisationDetailsSchema>;

/** A request as its applicant sees it. */
export const portalChangeRequestSchema = z.object({
  id: idSchema,
  state: changeRequestStateSchema,
  changedFields: z.array(changeFieldSchema),
  proposed: organisationDetailsSchema.nullable(),
  /** Why staff declined it, in their words; empty otherwise. */
  reason: z.string(),
  requestedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
});

export type PortalChangeRequest = z.infer<typeof portalChangeRequestSchema>;

export const portalChangeStatusSchema = z.object({
  /** True once the organisation has applied: a change then waits for staff. */
  needsApproval: z.boolean(),
  /** The newest request, whatever its state, or none. */
  latest: portalChangeRequestSchema.nullable(),
});

export type PortalChangeStatus = z.infer<typeof portalChangeStatusSchema>;

const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

export const changeRequestSummarySchema = z.object({
  id: idSchema,
  organisation: z.object({ id: idSchema, name: z.string(), current: z.boolean() }),
  state: changeRequestStateSchema,
  changedFields: z.array(changeFieldSchema),
  requestedBy: member,
  requestedAt: z.iso.datetime(),
  decidedBy: member.nullable(),
  decidedAt: z.iso.datetime().nullable(),
});

export type ChangeRequestSummary = z.infer<typeof changeRequestSummarySchema>;

export const changeRequestSchema = changeRequestSummarySchema.extend({
  /** The organisation's details now, beside what was asked for. */
  current: organisationDetailsSchema,
  proposed: organisationDetailsSchema.nullable(),
  reason: z.string(),
});

export type ChangeRequest = z.infer<typeof changeRequestSchema>;

export const changeRequestQuerySchema = z.strictObject({
  state: z.enum(['pending', 'decided', 'all']).default('pending'),
  organisation: idSchema.optional(),
});

export type ChangeRequestQuery = z.input<typeof changeRequestQuerySchema>;

/** The most change requests one list holds, newest first. */
export const MAX_LISTED_CHANGE_REQUESTS = 500;

export const changeRequestListSchema = z.object({
  requests: z.array(changeRequestSummarySchema),
  pending: z.int(),
  /** True when more match than the list holds, so the page can say so. */
  truncated: z.boolean().optional(),
});

export type ChangeRequestList = z.infer<typeof changeRequestListSchema>;

export const declineInputSchema = z.strictObject({
  reason: z.string().trim().min(1).max(1000),
});

export type DeclineInput = z.input<typeof declineInputSchema>;

const ownOrganisation = {
  audience: 'portal',
  module: 'party',
  permission: 'party.profile.manage',
  scope: 'own_organisation',
  params: z.strictObject({ organisationId: idSchema }),
} as const;

const read = {
  audience: 'console',
  module: 'party',
  permission: 'party.records.read',
  scope: 'tenant',
} as const;

const manage = { ...read, permission: 'party.records.manage' } as const;

const oneRequest = { params: z.strictObject({ requestId: idSchema }) } as const;

export const getMyOrganisationChange = defineRoute({
  ...ownOrganisation,
  method: 'GET',
  path: '/portal/organisations/:organisationId/change-request',
  summary: 'Read whether a change to your organisation needs approval, and your latest ask',
  responses: { 200: portalChangeStatusSchema },
});

export const askForOrganisationChange = defineRoute({
  ...ownOrganisation,
  method: 'POST',
  path: '/portal/organisations/:organisationId/change-request',
  summary: "Ask the funder to change your organisation's details, replacing any ask still waiting",
  body: organisationDetailsInputSchema,
  responses: { 200: portalChangeStatusSchema },
});

export const withdrawOrganisationChange = defineRoute({
  ...ownOrganisation,
  method: 'DELETE',
  path: '/portal/organisations/:organisationId/change-request',
  summary: 'Withdraw your ask for a change that is still waiting',
  responses: { 200: portalChangeStatusSchema },
});

export const listChangeRequests = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/organisation-change-requests',
  summary: 'List the changes applicants asked for to their organisations, newest first',
  query: changeRequestQuerySchema,
  responses: { 200: changeRequestListSchema },
});

export const getChangeRequest = defineRoute({
  ...read,
  ...oneRequest,
  method: 'GET',
  path: '/console/organisation-change-requests/:requestId',
  summary: 'Read a change asked for, beside the organisation as it is',
  responses: { 200: changeRequestSchema },
});

export const approveChangeRequest = defineRoute({
  ...manage,
  ...oneRequest,
  method: 'POST',
  path: '/console/organisation-change-requests/:requestId/approve',
  summary: "Approve a change, writing it to the organisation's record and its history",
  responses: { 200: changeRequestSchema },
});

export const declineChangeRequest = defineRoute({
  ...manage,
  ...oneRequest,
  method: 'POST',
  path: '/console/organisation-change-requests/:requestId/decline',
  summary: 'Decline a change, with a reason the applicant sees',
  body: declineInputSchema,
  responses: { 200: changeRequestSchema },
});

export const partyChangeRoutes = {
  getMyOrganisationChange,
  askForOrganisationChange,
  withdrawOrganisationChange,
  listChangeRequests,
  getChangeRequest,
  approveChangeRequest,
  declineChangeRequest,
} as const;

export const changeRequestMessages = {
  needsApproval:
    'Your organisation has applied, so changes to its details now go to the funder to check. Ask for the change instead.',
  nothingChanged: 'Nothing differs from the details we hold. Change at least one thing.',
  noneWaiting: 'There is no change waiting to withdraw.',
  decided: 'That change has already been decided.',
  closed:
    'That organisation was merged into another or erased, so the change cannot be made. Decline it.',
} as const;
