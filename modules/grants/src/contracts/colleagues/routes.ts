// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Colleagues on an application, and handing one over (#242, migration 0381).
//
// - The applicant invites a colleague at the organisation by email, and says
//   whether they may also submit. The invitation waits for whoever signs in to
//   the portal with that address, under Your applications, and they accept or
//   decline it. A colleague who accepts reads and changes the application as
//   the applicant does, and sends messages on it. Submitting, sending
//   changes, withdrawing, accepting the agreement, sending progress reports
//   and asking for a variation are for the applicant and the colleagues they
//   let submit. The applicant's equality monitoring answers stay theirs alone.
// - The applicant takes an invitation back, removes a colleague, or changes
//   whether one may submit. A colleague may leave.
// - The applicant may hand the application to a colleague. A colleague may
//   ask to take it over, for when the applicant is away or has left; staff
//   approve or decline the ask, and may move a submitted application to a
//   colleague themselves. The last applicant stays on as a colleague who may
//   submit.
// - Only an organisation's application has colleagues; an individual's is
//   theirs alone.
//
// Each change records a `grants.application.*` audit event with ids and
// states, never an address.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

/** The most colleagues and waiting invitations one application holds. */
export const MAX_COLLEAGUES = 20;

export const colleagueMessages = {
  email: 'Enter an email address in the correct format, like name@example.org.',
  individual: 'Only an organisation’s application can have colleagues on it.',
  tooMany: `An application can have up to ${String(MAX_COLLEAGUES)} colleagues. Remove one first.`,
  already: 'That person is already invited to, or working on, this application.',
  yourself: 'You are the applicant already.',
  gone: 'That colleague is no longer on this application. Reload the page.',
  notWorking: 'That colleague has not accepted their invitation yet.',
  invitationGone: 'That invitation is no longer waiting. Reload the page.',
  handoverWaiting: 'An ask to take this application over is already waiting.',
  noHandover: 'There is no ask to take this application over waiting.',
  withdrawn: 'This application has been withdrawn, so it can no longer change hands.',
  applicantErased:
    'The applicant’s personal data was erased, so this application can no longer change hands.',
} as const;

/** Why a colleague is refused what only the applicant, or one who speaks for the organisation, does. */
export const standingRefusals = {
  notToSubmit:
    'Only the applicant, or a colleague they let submit, can do this for the organisation. Ask the applicant to do it, or to let you submit.',
  notApplicant: 'Only the applicant can do this.',
} as const;

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, colleagueMessages.email)
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, colleagueMessages.email);

/** Where a colleague's place stands. */
export const colleagueStates = {
  invited: 'Invited',
  working: 'Working on it',
} as const;

export type ColleagueState = keyof typeof colleagueStates;

/** A colleague on the application, as the applicant and their colleagues see them. */
export const colleagueSchema = z.object({
  id: idSchema,
  state: z.enum(Object.keys(colleagueStates) as [ColleagueState, ...ColleagueState[]]),
  /** Their name once they accept; null while the invitation waits, or for a person with no name. */
  name: z.string().nullable(),
  /** The address the invitation went to, while it waits; null once accepted. */
  email: z.string().nullable(),
  maySubmit: z.boolean(),
  invitedAt: z.iso.datetime(),
  acceptedAt: z.iso.datetime().nullable(),
  /** Whether this is the caller. */
  you: z.boolean(),
  /** When their place on the application last changed (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});

export type Colleague = z.infer<typeof colleagueSchema>;

export const handoverStates = {
  waiting: 'Waiting for the funder',
  approved: 'Approved',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  moved: 'Moved by the funder',
} as const;

export type HandoverState = keyof typeof handoverStates;

const handoverStateSchema = z.enum(
  Object.keys(handoverStates) as [HandoverState, ...HandoverState[]],
);

/** Who works on an application, as the portal shows it to any of them. */
export const applicationColleaguesSchema = z.object({
  /** Whether colleagues can be invited at all: false for an individual's application. */
  open: z.boolean(),
  you: z.object({ part: z.enum(['applicant', 'colleague']), maySubmit: z.boolean() }),
  applicant: z.object({ name: z.string().nullable(), you: z.boolean() }),
  colleagues: z.array(colleagueSchema),
  /** The ask to take it over that is waiting, if any, and whether the caller made it. */
  handover: z
    .object({
      id: idSchema,
      by: z.string().nullable(),
      byYou: z.boolean(),
      requestedAt: z.iso.datetime(),
    })
    .nullable(),
});

export type ApplicationColleagues = z.infer<typeof applicationColleaguesSchema>;

export const inviteColleagueSchema = z.strictObject({
  email: emailSchema,
  maySubmit: z.boolean().default(false),
});

export type InviteColleague = z.input<typeof inviteColleagueSchema>;

export const changeColleagueSchema = z.strictObject({ maySubmit: z.boolean() });

export type ChangeColleague = z.infer<typeof changeColleagueSchema>;

export const handOverSchema = z.strictObject({ colleagueId: idSchema });

export type HandOver = z.infer<typeof handOverSchema>;

/** An invitation waiting for the caller, by the address they signed in with. */
export const colleagueInvitationSchema = z.object({
  id: idSchema,
  applicationId: idSchema,
  organisation: z.string(),
  round: z.string(),
  programme: z.string(),
  invitedBy: z.string().nullable(),
  invitedAt: z.iso.datetime(),
  maySubmit: z.boolean(),
});

export type ColleagueInvitation = z.infer<typeof colleagueInvitationSchema>;

export const colleagueInvitationListSchema = z.object({
  invitations: z.array(colleagueInvitationSchema),
});

export type ColleagueInvitationList = z.infer<typeof colleagueInvitationListSchema>;

export const answerInvitationSchema = z.strictObject({
  invitationId: idSchema,
  accept: z.boolean(),
});

export type AnswerInvitation = z.infer<typeof answerInvitationSchema>;

const person = z.object({ personId: idSchema.nullable(), name: z.string().nullable() });

/** A handover, as staff read it. */
export const staffHandoverSchema = z.object({
  id: idSchema,
  state: handoverStateSchema,
  to: person,
  requestedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  decidedBy: z.string().nullable(),
});

export type StaffHandover = z.infer<typeof staffHandoverSchema>;

/** Who works on a submitted application, as staff read it. */
export const submissionColleaguesSchema = z.object({
  open: z.boolean(),
  applicant: person,
  colleagues: z.array(
    colleagueSchema.omit({ you: true }).extend({ personId: idSchema.nullable() }),
  ),
  handovers: z.array(staffHandoverSchema),
});

export type SubmissionColleagues = z.infer<typeof submissionColleaguesSchema>;

/** An ask to take an application over that waits for staff, drafts included. */
export const handoverQueueItemSchema = z.object({
  id: idSchema,
  applicationId: idSchema,
  /** Whether the application is submitted, so its page opens in the console. */
  submitted: z.boolean(),
  organisation: z.string(),
  round: z.string(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  requestedAt: z.iso.datetime(),
});

export type HandoverQueueItem = z.infer<typeof handoverQueueItemSchema>;

export const handoverQueueSchema = z.object({ handovers: z.array(handoverQueueItemSchema) });

export type HandoverQueue = z.infer<typeof handoverQueueSchema>;

export const decideHandoverSchema = z.strictObject({ approve: z.boolean() });

export type DecideHandover = z.infer<typeof decideHandoverSchema>;

const apply = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
} as const;

const mine = z.strictObject({ applicationId: idSchema });
const oneColleague = z.strictObject({ applicationId: idSchema, colleagueId: idSchema });

const portal = { 200: applicationColleaguesSchema } as const;

export const getApplicationColleagues = defineRoute({
  ...apply,
  method: 'GET',
  path: '/portal/applications/:applicationId/colleagues',
  summary: 'List who works on an application: its applicant, colleagues and invitations',
  params: mine,
  responses: portal,
});

export const inviteColleague = defineRoute({
  ...apply,
  method: 'POST',
  path: '/portal/applications/:applicationId/colleagues',
  summary: 'Invite a colleague at the organisation to work on an application, by email',
  params: mine,
  body: inviteColleagueSchema,
  responses: portal,
});

export const changeColleague = defineRoute({
  ...apply,
  method: 'PUT',
  path: '/portal/applications/:applicationId/colleagues/:colleagueId',
  refusesStale: true,
  summary: 'Change whether a colleague may submit for the organisation',
  params: oneColleague,
  body: changeColleagueSchema,
  responses: portal,
});

export const removeColleague = defineRoute({
  ...apply,
  method: 'DELETE',
  path: '/portal/applications/:applicationId/colleagues/:colleagueId',
  summary: 'Take an invitation back or remove a colleague, or, as the colleague, leave',
  params: oneColleague,
  responses: portal,
});

export const handOverApplication = defineRoute({
  ...apply,
  method: 'POST',
  path: '/portal/applications/:applicationId/applicant',
  summary: 'Hand an application to a colleague, who becomes its applicant',
  params: mine,
  body: handOverSchema,
  responses: portal,
});

export const askToTakeOver = defineRoute({
  ...apply,
  method: 'POST',
  path: '/portal/applications/:applicationId/handover',
  summary: 'Ask the funder to make the caller the applicant',
  params: mine,
  responses: portal,
});

export const withdrawTakeOver = defineRoute({
  ...apply,
  method: 'DELETE',
  path: '/portal/applications/:applicationId/handover',
  summary: "Withdraw the caller's ask to take an application over",
  params: mine,
  responses: portal,
});

export const listColleagueInvitations = defineRoute({
  ...apply,
  method: 'GET',
  path: '/portal/colleague-invitations',
  summary: 'List the invitations to work on an application waiting for the caller',
  responses: { 200: colleagueInvitationListSchema },
});

export const answerColleagueInvitation = defineRoute({
  ...apply,
  method: 'POST',
  path: '/portal/colleague-invitations',
  summary: 'Accept or decline an invitation to work on an application',
  body: answerInvitationSchema,
  responses: { 200: colleagueInvitationListSchema },
});

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.applications.triage' } as const;

const submission = z.strictObject({ submissionId: idSchema });

export const getSubmissionColleagues = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/colleagues',
  summary: 'List who works on a submitted application, and its handovers',
  params: submission,
  responses: { 200: submissionColleaguesSchema },
});

export const moveApplication = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/applicant',
  summary: 'Make a colleague on a submitted application its applicant',
  params: submission,
  body: handOverSchema,
  responses: { 200: submissionColleaguesSchema },
});

export const listHandovers = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/application-handovers',
  summary: 'List the asks to take an application over that wait for staff, drafts included',
  responses: { 200: handoverQueueSchema },
});

export const decideHandover = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/application-handovers/:handoverId',
  summary: 'Approve or decline an ask to take an application over',
  params: z.strictObject({ handoverId: idSchema }),
  body: decideHandoverSchema,
  responses: { 200: handoverQueueSchema },
});

export const colleagueRoutes = {
  getApplicationColleagues,
  inviteColleague,
  changeColleague,
  removeColleague,
  handOverApplication,
  askToTakeOver,
  withdrawTakeOver,
  listColleagueInvitations,
  answerColleagueInvitation,
  getSubmissionColleagues,
  moveApplication,
  listHandovers,
  decideHandover,
};
