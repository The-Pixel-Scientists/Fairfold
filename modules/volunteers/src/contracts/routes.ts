// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers module's staff routes (ADR 0004): console only, over the
// whole tenant, each under one of the module's permissions. The acting
// member always comes from the session.
//
// - Members who view volunteers read everything here but the settings a role
//   chooses from.
// - Members who work with volunteers add them, move them between stages,
//   record what was seen, run shifts and confirm hours. That permission is in
//   the rule-9 set, because a move can take someone on or turn them away.
// - Members who set roles up make, open and close them.
// - Members who check expenses make a claim for a volunteer, send one back,
//   ask for its approval and record it as paid. Approving is a permission of
//   its own with a recent sign-in, and nobody approves what they checked.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  checkClaimSchema,
  claimChangeSchema,
  claimInputSchema,
  claimPageSchema,
  claimQuerySchema,
  claimSchema,
  decideClaimSchema,
  payClaimSchema,
  receiptSchema,
  returnClaimSchema,
} from './expenses.ts';
import {
  hoursEntrySchema,
  hoursInputSchema,
  hoursPageSchema,
  hoursQuerySchema,
  settleHoursSchema,
  settledHoursSchema,
} from './hours.ts';
import {
  volunteerImportCheckedSchema,
  volunteerImportCheckSchema,
  volunteerImportSchema,
  volunteersImportedSchema,
} from './imports.ts';
import { figuresQuerySchema, figuresSchema, overviewSchema } from './overview.ts';
import {
  applicationPageSchema,
  applicationQuerySchema,
  evidenceInputSchema,
  evidencePageSchema,
  evidenceQuerySchema,
  involvementInputSchema,
  leaveInputSchema,
  moveInputSchema,
  personQuerySchema,
  personVolunteeringSchema,
  thanksInputSchema,
  volunteerChangeSchema,
  volunteerInputSchema,
  volunteerPageSchema,
  volunteerQuerySchema,
  volunteerSchema,
} from './people.ts';
import {
  roleChoicesSchema,
  roleInputSchema,
  roleListSchema,
  roleSchema,
  roleStatusInputSchema,
} from './roles.ts';
import {
  keepingQuerySchema,
  keepingSchema,
  settingsInputSchema,
  settingsSchema,
} from './settings.ts';
import {
  attendanceInputSchema,
  bookingInputSchema,
  cancelShiftSchema,
  shiftChangeSchema,
  shiftInputSchema,
  shiftPageSchema,
  shiftQuerySchema,
  shiftSchema,
  shiftsMadeSchema,
} from './shifts.ts';

const base = { audience: 'console', module: 'volunteers', scope: 'tenant' } as const;
const read = { ...base, permission: 'volunteers.records.read' } as const;
const manage = { ...base, permission: 'volunteers.records.manage' } as const;
const roles = { ...base, permission: 'volunteers.roles.manage' } as const;
const check = { ...base, permission: 'volunteers.expenses.check' } as const;
const approve = { ...base, permission: 'volunteers.expenses.approve', stepUp: true } as const;
const configure = { ...base, permission: 'volunteers.settings.manage' } as const;

const role = { params: z.strictObject({ roleId: idSchema }) } as const;
const volunteer = { params: z.strictObject({ volunteerId: idSchema }) } as const;
const involvement = { params: z.strictObject({ involvementId: idSchema }) } as const;
const evidence = {
  params: z.strictObject({ volunteerId: idSchema, evidenceId: idSchema }),
} as const;
const thanks = { params: z.strictObject({ volunteerId: idSchema, thanksId: idSchema }) } as const;
const shift = { params: z.strictObject({ shiftId: idSchema }) } as const;
const hours = { params: z.strictObject({ hoursId: idSchema }) } as const;
const claim = { params: z.strictObject({ claimId: idSchema }) } as const;
const receipt = { params: z.strictObject({ claimId: idSchema, fileId: idSchema }) } as const;

export const getVolunteerOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/overview',
  summary: 'Read what needs doing across volunteering, and how it stands now',
  responses: { 200: overviewSchema },
});

export const getVolunteerFigures = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/figures',
  summary: 'Read twelve months of hours, people, shifts and retention',
  query: figuresQuerySchema,
  responses: { 200: figuresSchema },
});

export const getVolunteerSettings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/settings',
  summary: 'Read how volunteering is set up, or what Fairfold suggests before it is',
  responses: { 200: settingsSchema },
});

export const setUpVolunteering = defineRoute({
  ...configure,
  method: 'POST',
  path: '/console/volunteering/settings',
  summary: 'Set volunteering up from the suggested stages, checks and lists',
  responses: { 200: settingsSchema },
});

export const saveVolunteerSettings = defineRoute({
  ...configure,
  method: 'PUT',
  refusesStale: true,
  path: '/console/volunteering/settings',
  summary: 'Change how volunteering is set up',
  body: settingsInputSchema,
  responses: { 200: settingsSchema },
});

export const countVolunteersToClear = defineRoute({
  ...configure,
  method: 'GET',
  path: '/console/volunteering/settings/keeping',
  summary: 'Count whose records would be cleared if they were kept for so many years',
  query: keepingQuerySchema,
  responses: { 200: keepingSchema },
});

export const listVolunteerRoles = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/roles',
  summary: 'List volunteering roles with how many people are in each',
  responses: { 200: roleListSchema },
});

export const getVolunteerRoleChoices = defineRoute({
  ...roles,
  method: 'GET',
  path: '/console/volunteering/role-choices',
  summary: 'List the forms, members and requirements a role can use',
  responses: { 200: roleChoicesSchema },
});

export const createVolunteerRole = defineRoute({
  ...roles,
  method: 'POST',
  idempotent: true,
  path: '/console/volunteering/roles',
  summary: 'Make a volunteering role, as a draft',
  body: roleInputSchema,
  responses: { 201: roleSchema },
});

export const getVolunteerRole = defineRoute({
  ...read,
  ...role,
  method: 'GET',
  path: '/console/volunteering/roles/:roleId',
  summary: 'Read a volunteering role',
  responses: { 200: roleSchema },
});

export const updateVolunteerRole = defineRoute({
  ...roles,
  ...role,
  method: 'PUT',
  refusesStale: true,
  path: '/console/volunteering/roles/:roleId',
  summary: 'Change a volunteering role',
  body: roleInputSchema,
  responses: { 200: roleSchema },
});

export const setVolunteerRoleStatus = defineRoute({
  ...roles,
  ...role,
  method: 'POST',
  path: '/console/volunteering/roles/:roleId/status',
  summary: 'Open a role to volunteers on the portal, or close it',
  body: roleStatusInputSchema,
  responses: { 200: roleSchema },
});

export const removeVolunteerRole = defineRoute({
  ...roles,
  ...role,
  method: 'DELETE',
  path: '/console/volunteering/roles/:roleId',
  summary: 'Remove a role nobody has ever been in',
  responses: { 204: null },
});

/** A POST so a name searched for stays out of URLs; it changes nothing, so it is not idempotent. */
export const listVolunteers = defineRoute({
  ...read,
  method: 'POST',
  path: '/console/volunteering/volunteers/search',
  summary: 'List volunteers, newest first, with their roles and hours, the search in the body',
  body: volunteerQuerySchema,
  responses: { 200: volunteerPageSchema },
});

export const addVolunteer = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/volunteering/volunteers',
  summary: 'Add someone from the shared record to a role',
  body: volunteerInputSchema,
  responses: { 201: volunteerSchema },
});

/** Reads what a file has against what is here, and changes nothing. */
export const checkVolunteerImport = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/volunteering/volunteer-imports/check',
  summary: 'Say who each volunteer in a file is on the shared record, and which roles they are in',
  body: volunteerImportCheckSchema,
  responses: { 200: volunteerImportCheckedSchema },
});

export const importVolunteers = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/volunteering/volunteer-imports',
  summary: 'Add the people in a file who volunteer already, each to a role, and send nothing',
  body: volunteerImportSchema,
  responses: { 201: volunteersImportedSchema },
});

export const getVolunteer = defineRoute({
  ...read,
  ...volunteer,
  method: 'GET',
  path: '/console/volunteering/volunteers/:volunteerId',
  summary: 'Read a volunteer: their roles, checks, hours and thank-yous',
  responses: { 200: volunteerSchema },
});

export const updateVolunteer = defineRoute({
  ...manage,
  ...volunteer,
  method: 'PUT',
  refusesStale: true,
  path: '/console/volunteering/volunteers/:volunteerId',
  summary: "Change a volunteer's note and the day they started",
  body: volunteerChangeSchema,
  responses: { 200: volunteerSchema },
});

export const recordVolunteerLeft = defineRoute({
  ...manage,
  ...volunteer,
  method: 'POST',
  path: '/console/volunteering/volunteers/:volunteerId/leave',
  summary: 'Record that a volunteer has left, and why',
  body: leaveInputSchema,
  responses: { 200: volunteerSchema },
});

export const recordVolunteerBack = defineRoute({
  ...manage,
  ...volunteer,
  method: 'POST',
  path: '/console/volunteering/volunteers/:volunteerId/return',
  summary: 'Record that a volunteer who left is back',
  responses: { 200: volunteerSchema },
});

export const addVolunteerToRole = defineRoute({
  ...manage,
  ...volunteer,
  method: 'POST',
  path: '/console/volunteering/volunteers/:volunteerId/roles',
  summary: 'Add a volunteer to another role',
  body: involvementInputSchema,
  responses: { 200: volunteerSchema },
});

export const readPersonVolunteering = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/person',
  summary: 'Read one person’s volunteering, for their shared record',
  query: personQuerySchema,
  responses: { 200: personVolunteeringSchema },
});

export const listVolunteerApplications = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/applications',
  summary:
    'List people applying to volunteer, longest waiting first, with how many are at each stage',
  query: applicationQuerySchema,
  responses: { 200: applicationPageSchema },
});

export const moveVolunteer = defineRoute({
  ...manage,
  ...involvement,
  method: 'POST',
  path: '/console/volunteering/involvements/:involvementId/move',
  summary: 'Move someone to another stage in a role',
  body: moveInputSchema,
  responses: { 200: volunteerSchema },
});

export const listVolunteerEvidence = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/evidence',
  summary: 'List references, checks and training, with what lapses first',
  query: evidenceQuerySchema,
  responses: { 200: evidencePageSchema },
});

export const recordEvidence = defineRoute({
  ...manage,
  ...volunteer,
  method: 'POST',
  path: '/console/volunteering/volunteers/:volunteerId/evidence',
  summary: 'Record a reference, check, training or agreement as asked for or seen',
  body: evidenceInputSchema,
  responses: { 200: volunteerSchema },
});

export const changeEvidence = defineRoute({
  ...manage,
  ...evidence,
  method: 'PUT',
  refusesStale: true,
  path: '/console/volunteering/volunteers/:volunteerId/evidence/:evidenceId',
  summary: 'Correct what was recorded about a reference, check, training or agreement',
  body: evidenceInputSchema,
  responses: { 200: volunteerSchema },
});

export const removeEvidence = defineRoute({
  ...manage,
  ...evidence,
  method: 'DELETE',
  path: '/console/volunteering/volunteers/:volunteerId/evidence/:evidenceId',
  summary: 'Remove something recorded by mistake',
  responses: { 200: volunteerSchema },
});

export const giveThanks = defineRoute({
  ...manage,
  ...volunteer,
  method: 'POST',
  path: '/console/volunteering/volunteers/:volunteerId/thanks',
  summary: 'Thank a volunteer, and record how',
  body: thanksInputSchema,
  responses: { 200: volunteerSchema },
});

export const removeThanks = defineRoute({
  ...manage,
  ...thanks,
  method: 'DELETE',
  path: '/console/volunteering/volunteers/:volunteerId/thanks/:thanksId',
  summary: 'Remove a thank-you recorded by mistake',
  responses: { 200: volunteerSchema },
});

export const listVolunteerShifts = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/shifts',
  summary: 'List shifts between two days, with places taken',
  query: shiftQuerySchema,
  responses: { 200: shiftPageSchema },
});

export const createVolunteerShifts = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/volunteering/shifts',
  summary: 'Make a shift, or the same one each week',
  body: shiftInputSchema,
  responses: { 201: shiftsMadeSchema },
});

export const getVolunteerShift = defineRoute({
  ...read,
  ...shift,
  method: 'GET',
  path: '/console/volunteering/shifts/:shiftId',
  summary: 'Read a shift with who has a place and who could',
  responses: { 200: shiftSchema },
});

export const updateVolunteerShift = defineRoute({
  ...manage,
  ...shift,
  method: 'PUT',
  refusesStale: true,
  path: '/console/volunteering/shifts/:shiftId',
  summary: 'Change a shift',
  body: shiftChangeSchema,
  responses: { 200: shiftSchema },
});

export const cancelVolunteerShift = defineRoute({
  ...manage,
  ...shift,
  method: 'POST',
  path: '/console/volunteering/shifts/:shiftId/cancel',
  summary: 'Cancel a shift, or every one to come that was made with it',
  body: cancelShiftSchema,
  responses: { 200: shiftSchema },
});

export const bookVolunteer = defineRoute({
  ...manage,
  ...shift,
  method: 'POST',
  path: '/console/volunteering/shifts/:shiftId/bookings',
  summary: 'Give a volunteer a place on a shift',
  body: bookingInputSchema,
  responses: { 200: shiftSchema },
});

export const recordAttendance = defineRoute({
  ...manage,
  ...shift,
  method: 'POST',
  refusesStale: true,
  path: '/console/volunteering/shifts/:shiftId/attendance',
  summary: 'Record who came to a shift and the hours they gave, or change a place',
  body: attendanceInputSchema,
  responses: { 200: shiftSchema },
});

export const listVolunteerHours = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/hours',
  summary: 'List hours given, newest first',
  query: hoursQuerySchema,
  responses: { 200: hoursPageSchema },
});

export const logVolunteerHours = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/volunteering/hours',
  summary: 'Log hours for a volunteer',
  body: hoursInputSchema,
  responses: { 201: hoursEntrySchema },
});

export const changeVolunteerHours = defineRoute({
  ...manage,
  ...hours,
  method: 'PUT',
  refusesStale: true,
  path: '/console/volunteering/hours/:hoursId',
  summary: 'Change hours that are not confirmed',
  body: hoursInputSchema,
  responses: { 200: hoursEntrySchema },
});

export const removeVolunteerHours = defineRoute({
  ...manage,
  ...hours,
  method: 'DELETE',
  path: '/console/volunteering/hours/:hoursId',
  summary: 'Remove hours that are not confirmed',
  responses: { 204: null },
});

export const settleVolunteerHours = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/volunteering/hours/settle',
  summary: 'Confirm hours, or send them back with what needs changing',
  body: settleHoursSchema,
  responses: { 200: settledHoursSchema },
});

export const listExpenseClaims = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/volunteering/claims',
  summary: 'List expense claims, newest first',
  query: claimQuerySchema,
  responses: { 200: claimPageSchema },
});

export const makeExpenseClaim = defineRoute({
  ...check,
  method: 'POST',
  idempotent: true,
  path: '/console/volunteering/claims',
  summary: 'Make an expense claim for a volunteer',
  body: claimInputSchema,
  responses: { 201: claimSchema },
});

export const getExpenseClaim = defineRoute({
  ...read,
  ...claim,
  method: 'GET',
  path: '/console/volunteering/claims/:claimId',
  summary: 'Read an expense claim, its lines and its approval',
  responses: { 200: claimSchema },
});

export const changeExpenseClaim = defineRoute({
  ...check,
  ...claim,
  method: 'PUT',
  refusesStale: true,
  path: '/console/volunteering/claims/:claimId',
  summary: 'Change a claim before approval is asked for',
  body: claimChangeSchema,
  responses: { 200: claimSchema },
});

export const addClaimReceipt = defineRoute({
  ...check,
  ...claim,
  method: 'POST',
  idempotent: true,
  path: '/console/volunteering/claims/:claimId/receipts',
  summary: 'Add a receipt a volunteer handed over to their claim, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: receiptSchema },
});

export const downloadClaimReceipt = defineRoute({
  ...read,
  ...receipt,
  method: 'GET',
  path: '/console/volunteering/claims/:claimId/receipts/:fileId',
  summary: 'Download a receipt from a claim, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const removeClaimReceipt = defineRoute({
  ...check,
  ...receipt,
  method: 'DELETE',
  path: '/console/volunteering/claims/:claimId/receipts/:fileId',
  summary: 'Remove a receipt from a claim before approval is asked for',
  responses: { 204: null },
});

export const returnExpenseClaim = defineRoute({
  ...check,
  ...claim,
  method: 'POST',
  path: '/console/volunteering/claims/:claimId/return',
  summary: 'Send a claim back with what needs changing',
  body: returnClaimSchema,
  responses: { 200: claimSchema },
});

export const checkExpenseClaim = defineRoute({
  ...check,
  ...claim,
  method: 'POST',
  path: '/console/volunteering/claims/:claimId/check',
  summary: 'Record that a claim was checked, and ask for its approval',
  body: checkClaimSchema,
  responses: { 200: claimSchema },
});

export const decideExpenseClaim = defineRoute({
  ...approve,
  ...claim,
  method: 'POST',
  path: '/console/volunteering/claims/:claimId/decide',
  summary: 'Approve or refuse a claim that waits for approval',
  body: decideClaimSchema,
  responses: { 200: claimSchema },
});

export const takeBackExpenseClaim = defineRoute({
  ...check,
  ...claim,
  method: 'POST',
  path: '/console/volunteering/claims/:claimId/take-back',
  summary: 'Take back a request for approval you made',
  responses: { 200: claimSchema },
});

export const payExpenseClaim = defineRoute({
  ...check,
  ...claim,
  method: 'POST',
  path: '/console/volunteering/claims/:claimId/pay',
  summary: 'Record the day an approved claim was paid',
  body: payClaimSchema,
  responses: { 200: claimSchema },
});

export const getVolunteerRoleHistory = defineRoute({
  ...read,
  ...role,
  method: 'GET',
  path: '/console/volunteering/roles/:roleId/history',
  summary: 'Read the changes to a volunteering role, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const getVolunteerHistory = defineRoute({
  ...read,
  ...volunteer,
  method: 'GET',
  path: '/console/volunteering/volunteers/:volunteerId/history',
  summary: 'Read the changes to a volunteer, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const getVolunteerShiftHistory = defineRoute({
  ...read,
  ...shift,
  method: 'GET',
  path: '/console/volunteering/shifts/:shiftId/history',
  summary: 'Read the changes to a shift, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const getExpenseClaimHistory = defineRoute({
  ...read,
  ...claim,
  method: 'GET',
  path: '/console/volunteering/claims/:claimId/history',
  summary: 'Read the changes to an expense claim, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

/** Every staff route, for the API to register and the checks to walk. */
export const volunteersRoutes = {
  getVolunteerOverview,
  getVolunteerFigures,
  getVolunteerSettings,
  setUpVolunteering,
  saveVolunteerSettings,
  countVolunteersToClear,
  listVolunteerRoles,
  getVolunteerRoleChoices,
  createVolunteerRole,
  getVolunteerRole,
  updateVolunteerRole,
  setVolunteerRoleStatus,
  removeVolunteerRole,
  listVolunteers,
  addVolunteer,
  checkVolunteerImport,
  importVolunteers,
  getVolunteer,
  updateVolunteer,
  recordVolunteerLeft,
  recordVolunteerBack,
  addVolunteerToRole,
  readPersonVolunteering,
  listVolunteerApplications,
  moveVolunteer,
  listVolunteerEvidence,
  recordEvidence,
  changeEvidence,
  removeEvidence,
  giveThanks,
  removeThanks,
  listVolunteerShifts,
  createVolunteerShifts,
  getVolunteerShift,
  updateVolunteerShift,
  cancelVolunteerShift,
  bookVolunteer,
  recordAttendance,
  listVolunteerHours,
  logVolunteerHours,
  changeVolunteerHours,
  removeVolunteerHours,
  settleVolunteerHours,
  listExpenseClaims,
  makeExpenseClaim,
  getExpenseClaim,
  changeExpenseClaim,
  addClaimReceipt,
  downloadClaimReceipt,
  removeClaimReceipt,
  returnExpenseClaim,
  checkExpenseClaim,
  decideExpenseClaim,
  takeBackExpenseClaim,
  payExpenseClaim,
  getVolunteerRoleHistory,
  getVolunteerHistory,
  getVolunteerShiftHistory,
  getExpenseClaimHistory,
} as const;
