// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Rights requests people send from the portal (#398, ADR 0070). The request
// is about the person signed in, whom the server finds from their session:
// nobody can send one about somebody else. Sending needs step-up, so the
// person has just confirmed their sign-in, which is the identity check
// unless the funder has said that staff check as well. The clock starts the
// moment it is sent. The person reads where it stands, writes to the funder
// about it and may withdraw it; everything else about a request is staff's.
//
// `privacy.requests.send` is held by everyone with a portal account. Staff
// with `privacy.requests.manage` read and answer the messages, and choose
// whether the portal takes requests and what it says.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { requestFileSchema } from './files.ts';
import { privacyMessages as m } from './messages.ts';
import { clockSchema, identityChecks, requestKinds, requestParamsSchema } from './requests.ts';
import { choice, dateSchema, paragraphs, timestampSchema } from './schemas.ts';

/** The most messages one request holds, both sides together. */
export const MAX_REQUEST_MESSAGES = 200;

export const requestMessageInputSchema = z.strictObject({
  body: paragraphs(4000, m.requestMessage),
});

export type RequestMessageInput = z.infer<typeof requestMessageInputSchema>;

/** A message on a request, in the order they were written. Erasure clears its text. */
export const requestMessageSchema = z.strictObject({
  id: idSchema,
  side: z.enum(['person', 'staff']),
  body: z.string(),
  sentAt: timestampSchema,
});

export type RequestMessage = z.infer<typeof requestMessageSchema>;

const kindsForPerson: Readonly<Record<(typeof requestKinds)[number], string>> = {
  access: 'a copy of your data',
  rectification: 'a correction to your data',
  erasure: 'your data deleted',
  restriction: 'a pause on using your data',
  portability: 'your data to take elsewhere',
  objection: 'an objection to how your data is used',
  automated_decision: 'a person to look at an automatic decision',
  complaint: 'a complaint about your data',
};

/** What the person reads when staff change the kind of a request they sent. */
export const kindChangedMessage = (
  from: (typeof requestKinds)[number],
  to: (typeof requestKinds)[number],
): string =>
  `We have changed what this request is for. It was: ${kindsForPerson[from]}. It is now: ${kindsForPerson[to]}. What you wrote has not changed. Write to us here if this is not right.`;

/** The console also reads which member of staff wrote it; the person sees only that the funder did. */
export const staffRequestMessageSchema = requestMessageSchema.extend({
  membershipId: idSchema.nullable(),
});

export const staffRequestMessageListSchema = z.strictObject({
  /** Whether the person reads messages here: only one who sent the request from the portal does. */
  portal: z.boolean(),
  messages: z.array(staffRequestMessageSchema),
});

export type StaffRequestMessages = z.infer<typeof staffRequestMessageListSchema>;

export const portalSettingSchema = z.strictObject({
  takesRequests: z.boolean(),
  /** Whether staff check who the person is, beyond the sign-in they have just confirmed. */
  staffCheck: z.boolean(),
  /** The funder's own words at the top of the page; empty shows the shipped ones. */
  introduction: paragraphs(2000),
});

export type PortalSetting = z.infer<typeof portalSettingSchema>;

/** The same for staff, with when it last changed, which a save sends back (ADR 0089). Null while it is as shipped. */
export const savedPortalSettingSchema = portalSettingSchema.extend({
  updatedAt: timestampSchema.nullable(),
});

export type SavedPortalSetting = z.infer<typeof savedPortalSettingSchema>;

export const portalRequestInputSchema = z.strictObject({
  kind: choice(requestKinds, m.portalKind),
  summary: paragraphs(2000, m.requestSummary),
});

export type PortalRequestInput = z.infer<typeof portalRequestInputSchema>;

/** A change to the request's dates, without who made it. */
export const portalClockEventSchema = z.strictObject({
  kind: z.enum(['paused', 'resumed', 'extended', 'closed']),
  on: dateSchema,
  reason: z.string(),
  months: z.literal([1, 2]).optional(),
});

/** A request as the person who sent it reads it: no member of staff is named. */
export const portalRequestSchema = z.strictObject({
  id: idSchema,
  kind: z.enum(requestKinds),
  receivedOn: dateSchema,
  summary: z.string(),
  identityCheck: z.enum(identityChecks),
  clock: clockSchema,
  clockEvents: z.array(portalClockEventSchema),
  messages: z.array(requestMessageSchema),
  /** What the funder has handed over, for the person to download while it is there. */
  files: z.array(requestFileSchema),
});

export type PortalRequest = z.infer<typeof portalRequestSchema>;

export const portalRequestListSchema = z.strictObject({
  setting: portalSettingSchema,
  /** The person's own, newest first. */
  requests: z.array(
    portalRequestSchema.pick({ id: true, kind: true, receivedOn: true, clock: true }),
  ),
});

export type PortalRequestList = z.infer<typeof portalRequestListSchema>;

const own = {
  audience: 'portal',
  module: 'privacy',
  permission: 'privacy.requests.send',
  scope: 'own_person',
} as const;

const manage = {
  audience: 'console',
  module: 'privacy',
  permission: 'privacy.requests.manage',
  scope: 'tenant',
} as const;

const request = { params: requestParamsSchema } as const;

export const listPortalRequests = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/rights-requests',
  summary: 'Read whether you can ask about your own data here, and the requests you have sent',
  responses: { 200: portalRequestListSchema },
});

export const sendPortalRequest = defineRoute({
  ...own,
  method: 'POST',
  stepUp: true,
  idempotent: true,
  path: '/portal/rights-requests',
  summary: 'Send a request about your own data, after confirming it is you',
  body: portalRequestInputSchema,
  responses: { 201: portalRequestSchema },
});

export const getPortalRequest = defineRoute({
  ...own,
  ...request,
  method: 'GET',
  path: '/portal/rights-requests/:requestId',
  summary: 'Read a request you sent, with its dates and messages',
  responses: { 200: portalRequestSchema },
});

export const writePortalMessage = defineRoute({
  ...own,
  ...request,
  method: 'POST',
  idempotent: true,
  path: '/portal/rights-requests/:requestId/messages',
  summary: 'Write to the funder about a request you sent',
  body: requestMessageInputSchema,
  responses: { 201: portalRequestSchema },
});

export const withdrawPortalRequest = defineRoute({
  ...own,
  ...request,
  method: 'POST',
  idempotent: true,
  path: '/portal/rights-requests/:requestId/withdrawal',
  summary: 'Withdraw a request you sent',
  responses: { 200: portalRequestSchema },
});

export const listRequestMessages = defineRoute({
  ...manage,
  ...request,
  method: 'GET',
  path: '/console/rights-requests/:requestId/messages',
  summary: 'Read the messages between the person and the funder about a request',
  responses: { 200: staffRequestMessageListSchema },
});

export const writeRequestMessage = defineRoute({
  ...manage,
  ...request,
  method: 'POST',
  idempotent: true,
  path: '/console/rights-requests/:requestId/messages',
  summary: 'Write to the person who sent a request from the portal',
  body: requestMessageInputSchema,
  responses: { 201: staffRequestMessageListSchema },
});

export const getPortalSetting = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/rights-request-settings',
  summary: 'Read how the portal takes rights requests',
  responses: { 200: savedPortalSettingSchema },
});

export const updatePortalSetting = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/rights-request-settings',
  summary: 'Change whether the portal takes rights requests, who checks identity and what it says',
  body: portalSettingSchema,
  responses: { 200: savedPortalSettingSchema },
});

export const portalRequestRoutes = {
  listPortalRequests,
  sendPortalRequest,
  getPortalRequest,
  writePortalMessage,
  withdrawPortalRequest,
  listRequestMessages,
  writeRequestMessage,
  getPortalSetting,
  updatePortalSetting,
} as const;
