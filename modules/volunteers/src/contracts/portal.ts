// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A volunteer's own side, on the portal, under `volunteers.own.manage`. The
// person is always the session's, found from the account and never named in
// a request (rule 6). They see where they stand in the organisation's words,
// what they are asked for, their shifts, hours, claims and thank-yous.
//
// Never here: staff's working note, a note on a move between stages, who
// moved them, or that something was not accepted and by whom.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { claimFields, claimItemSchema, claimStatuses, receiptSchema } from './expenses.ts';
import { hoursFields, hoursStatuses } from './hours.ts';
import {
  amountMinorSchema,
  countSchema,
  daySchema,
  paragraphs,
  timestampSchema,
} from './schemas.ts';
import { requirementKinds, stageKinds } from './settings.ts';

const roleOf = z.object({ id: idSchema, title: z.string() });

export const myShiftSchema = z.object({
  id: idSchema,
  role: roleOf,
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  place: z.string(),
  note: z.string(),
  placesLeft: countSchema,
  mine: z.boolean(),
  /** Whether the organisation has cancelled it. Only one of the caller's own is shown then. */
  cancelled: z.boolean(),
  /** Whether it overlaps another shift they have a place on. */
  clash: z.boolean(),
  /** Whether there is still time to give the place up here. */
  canGiveUp: z.boolean(),
});

export type MyShift = z.infer<typeof myShiftSchema>;

export const myShiftListSchema = z.object({ timeZone: z.string(), shifts: z.array(myShiftSchema) });

export type MyShiftList = z.infer<typeof myShiftListSchema>;

export const myVolunteeringSchema = z.object({
  timeZone: z.string(),
  takesExpenses: z.boolean(),
  hoursNeedConfirming: z.boolean(),
  /** Every role they have asked to join or been in, those still open first. */
  roles: z.array(
    z.object({
      id: idSchema,
      role: roleOf,
      kind: z.enum(stageKinds),
      /** Where they stand, in the organisation's words. */
      standing: z.string(),
      appliedOn: daySchema,
      startedOn: daySchema.nullable(),
      endedOn: daySchema.nullable(),
    }),
  ),
  /** What their roles ask for, and where each stands. */
  asked: z.array(
    z.object({
      requirementId: idSchema,
      name: z.string(),
      kind: z.enum(requirementKinds),
      guidance: z.string(),
      needed: z.int(),
      good: z.int(),
      met: z.boolean(),
      lapsesOn: daySchema.nullable(),
    }),
  ),
  /** The shifts they have a place on, soonest first. */
  shifts: z.array(myShiftSchema),
  /** Shifts to come with a place they could take. */
  shiftsOpen: countSchema,
  minutes: countSchema,
  minutesLastYear: countSchema,
  minutesWaiting: countSchema,
  thanks: z.array(
    z.object({ id: idSchema, kind: z.string(), givenOn: daySchema, message: z.string() }),
  ),
});

export type MyVolunteering = z.infer<typeof myVolunteeringSchema>;

/** A role as the caller may apply for it. */
export const applyStateSchema = z.object({
  id: idSchema,
  title: z.string(),
  /** The form to answer first, or null for a role that asks for a message instead. */
  formId: idSchema.nullable(),
  /** Whether they have answered it and not yet used the answers to apply. */
  answered: z.boolean(),
  /** Whether they are in the role or waiting to hear. */
  already: z.boolean(),
});

export type ApplyState = z.infer<typeof applyStateSchema>;

export const applyInputSchema = z.strictObject({
  /** Why they would like to help. Kept only for a role with no form. */
  message: paragraphs(2000),
});

export type ApplyInput = z.infer<typeof applyInputSchema>;

export const takeShiftSchema = z.strictObject({ goAhead: z.boolean() });

export const myHoursInputSchema = z.strictObject(hoursFields);

export type MyHoursInput = z.infer<typeof myHoursInputSchema>;

export const myHoursEntrySchema = z.object({
  id: idSchema,
  role: roleOf,
  workedOn: daySchema,
  minutes: z.int(),
  note: z.string(),
  status: z.enum(hoursStatuses),
  /** What needs changing, when they were sent back. */
  returnNote: z.string(),
  fromShift: z.boolean(),
  /** When they last changed, for a save made from an older copy (ADR 0089). */
  updatedAt: timestampSchema,
});

export type MyHoursEntry = z.infer<typeof myHoursEntrySchema>;

export const myHoursSchema = z.object({
  /** The roles they may log hours in. */
  roles: z.array(roleOf),
  /** The latest 500 entries. */
  entries: z.array(myHoursEntrySchema),
  minutes: countSchema,
  minutesWaiting: countSchema,
});

export type MyHours = z.infer<typeof myHoursSchema>;

export const myClaimInputSchema = z.strictObject(claimFields);

export type MyClaimInput = z.infer<typeof myClaimInputSchema>;

export const myClaimSchema = z.object({
  id: idSchema,
  status: z.enum(claimStatuses),
  currency: z.string(),
  totalMinor: amountMinorSchema,
  claimedAt: timestampSchema,
  paidOn: daySchema.nullable(),
  note: z.string(),
  returnNote: z.string(),
  lines: z.array(claimItemSchema.omit({ receiptSeen: true })),
  receipts: z.array(receiptSchema),
  /** When it last changed, for a save made from an older copy (ADR 0089). */
  updatedAt: timestampSchema,
});

export type MyClaim = z.infer<typeof myClaimSchema>;

export const myClaimsSchema = z.object({
  takesExpenses: z.boolean(),
  currency: z.string(),
  kinds: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      unit: z.string(),
      rateMinor: amountMinorSchema.nullable(),
    }),
  ),
  /** The latest 200 claims. */
  claims: z.array(myClaimSchema),
});

export type MyClaims = z.infer<typeof myClaimsSchema>;

const own = {
  audience: 'portal',
  module: 'volunteers',
  permission: 'volunteers.own.manage',
  scope: 'own_person',
} as const;
const role = { params: z.strictObject({ roleId: idSchema }) } as const;
const shift = { params: z.strictObject({ shiftId: idSchema }) } as const;
const hours = { params: z.strictObject({ hoursId: idSchema }) } as const;
const claim = { params: z.strictObject({ claimId: idSchema }) } as const;
const receipt = { params: z.strictObject({ claimId: idSchema, fileId: idSchema }) } as const;

export const getMyVolunteering = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/volunteering',
  summary: "Read the caller's own volunteering: roles, what is asked for, shifts and thank-yous",
  responses: { 200: myVolunteeringSchema },
});

export const getApplyState = defineRoute({
  ...own,
  ...role,
  method: 'GET',
  path: '/portal/volunteering/roles/:roleId/application',
  summary: 'Read what an open role asks the caller for before they apply',
  responses: { 200: applyStateSchema },
});

export const applyToVolunteer = defineRoute({
  ...own,
  ...role,
  method: 'POST',
  path: '/portal/volunteering/roles/:roleId/application',
  summary: 'Apply for an open volunteering role, with the answers already sent to its form',
  body: applyInputSchema,
  responses: { 200: myVolunteeringSchema },
});

export const withdrawMyRole = defineRoute({
  ...own,
  params: z.strictObject({ involvementId: idSchema }),
  method: 'POST',
  path: '/portal/volunteering/involvements/:involvementId/withdraw',
  summary: 'Withdraw an application for a role, or stop volunteering in it',
  responses: { 200: myVolunteeringSchema },
});

export const listMyShifts = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/volunteering/shifts',
  summary: 'List the shifts to come in the roles the caller is active in',
  responses: { 200: myShiftListSchema },
});

export const takeShift = defineRoute({
  ...own,
  ...shift,
  method: 'POST',
  path: '/portal/volunteering/shifts/:shiftId/place',
  summary: 'Take a place on a shift',
  body: takeShiftSchema,
  responses: { 200: myShiftListSchema },
});

export const giveUpShift = defineRoute({
  ...own,
  ...shift,
  method: 'DELETE',
  path: '/portal/volunteering/shifts/:shiftId/place',
  summary: 'Give up a place on a shift, while there is still time to',
  responses: { 200: myShiftListSchema },
});

export const listMyHours = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/volunteering/hours',
  summary: "List the caller's own hours, newest first",
  responses: { 200: myHoursSchema },
});

export const logMyHours = defineRoute({
  ...own,
  method: 'POST',
  path: '/portal/volunteering/hours',
  summary: 'Log hours the caller gave',
  body: myHoursInputSchema,
  responses: { 200: myHoursSchema },
});

export const changeMyHours = defineRoute({
  ...own,
  ...hours,
  method: 'PUT',
  refusesStale: true,
  path: '/portal/volunteering/hours/:hoursId',
  summary: 'Change hours the caller logged that are not confirmed, and send them again',
  body: myHoursInputSchema,
  responses: { 200: myHoursSchema },
});

export const removeMyHours = defineRoute({
  ...own,
  ...hours,
  method: 'DELETE',
  path: '/portal/volunteering/hours/:hoursId',
  summary: 'Remove hours the caller logged that are not confirmed',
  responses: { 200: myHoursSchema },
});

export const listMyClaims = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/volunteering/claims',
  summary: "List the caller's own expense claims, newest first",
  responses: { 200: myClaimsSchema },
});

export const makeMyClaim = defineRoute({
  ...own,
  method: 'POST',
  path: '/portal/volunteering/claims',
  summary: 'Claim what volunteering cost the caller',
  body: myClaimInputSchema,
  responses: { 200: myClaimsSchema },
});

export const changeMyClaim = defineRoute({
  ...own,
  ...claim,
  method: 'PUT',
  refusesStale: true,
  path: '/portal/volunteering/claims/:claimId',
  summary: 'Change a claim that has not been checked or was sent back, and send it again',
  body: myClaimInputSchema,
  responses: { 200: myClaimsSchema },
});

export const withdrawMyClaim = defineRoute({
  ...own,
  ...claim,
  method: 'POST',
  path: '/portal/volunteering/claims/:claimId/withdraw',
  summary: 'Withdraw a claim that has not been checked',
  responses: { 200: myClaimsSchema },
});

export const addMyReceipt = defineRoute({
  ...own,
  ...claim,
  method: 'POST',
  idempotent: true,
  path: '/portal/volunteering/claims/:claimId/receipts',
  summary: 'Add a receipt to a claim of the caller’s own, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: receiptSchema },
});

export const getMyReceipt = defineRoute({
  ...own,
  ...receipt,
  method: 'GET',
  path: '/portal/volunteering/claims/:claimId/receipts/:fileId',
  summary: 'Download a receipt from a claim of the caller’s own',
  responses: { 200: { raw: fileTypes } },
});

export const removeMyReceipt = defineRoute({
  ...own,
  ...receipt,
  method: 'DELETE',
  path: '/portal/volunteering/claims/:claimId/receipts/:fileId',
  summary: 'Remove a receipt from a claim that has not been checked',
  responses: { 204: null },
});

export const portalVolunteerRoutes = {
  getMyVolunteering,
  getApplyState,
  applyToVolunteer,
  withdrawMyRole,
  listMyShifts,
  takeShift,
  giveUpShift,
  listMyHours,
  logMyHours,
  changeMyHours,
  removeMyHours,
  listMyClaims,
  makeMyClaim,
  changeMyClaim,
  withdrawMyClaim,
  addMyReceipt,
  getMyReceipt,
  removeMyReceipt,
} as const;
